import crypto from "node:crypto";
import { BUSINESS_RULES } from "../config.js";
import { query, withTransaction } from "../db/client.js";
import {
  calculateBill,
  checkDishSafety,
  checkRestaurantOpen,
  DomainGuardrailError,
} from "../security/guardrails.js";
import type {
  CartItemView,
  CartSummary,
  DishRow,
  RestaurantRow,
  UserProfile,
} from "../types.js";
import { computeDeliveryEta } from "./eta.js";

export function computeCartHash(
  userId: string,
  restaurantId: string | null,
  items: Array<{ dish_id: string; quantity: number; unit_price: number }>
): string {
  const canonical = {
    user_id: userId,
    restaurant_id: restaurantId,
    items: [...items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map((i) => ({
        dish_id: i.dish_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
      })),
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export async function getCart(user: UserProfile): Promise<CartSummary> {
  const cartRes = await query<{
    user_id: string;
    restaurant_id: string | null;
    updated_at: Date;
    restaurant_name: string | null;
    restaurant_city: string | null;
    restaurant_is_open: boolean | null;
    rest_lat: number | null;
    rest_lng: number | null;
  }>(
    `SELECT c.user_id, c.restaurant_id, c.updated_at,
            r.name AS restaurant_name, r.city AS restaurant_city,
            r.is_open AS restaurant_is_open, r.lat AS rest_lat, r.lng AS rest_lng
     FROM carts c
     LEFT JOIN restaurants r ON r.id = c.restaurant_id
     WHERE c.user_id = $1`,
    [user.id]
  );

  const itemsRes = await query<{
    dish_id: string;
    quantity: number;
    dish_name: string;
    veg_type: DishRow["veg_type"];
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    prep_minutes: number;
    unit_price: number;
  }>(
    `SELECT ci.dish_id, ci.quantity,
            d.name AS dish_name, d.veg_type, d.jain_friendly, d.spice_level,
            d.allergens, d.prep_minutes, d.price AS unit_price
     FROM cart_items ci
     JOIN dishes d ON d.id = ci.dish_id
     WHERE ci.user_id = $1
     ORDER BY ci.added_at ASC`,
    [user.id]
  );

  const cartRow = cartRes.rows[0];
  const items: CartItemView[] = itemsRes.rows.map((row) => ({
    dish_id: row.dish_id,
    dish_name: row.dish_name,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly,
    spice_level: row.spice_level,
    allergens: Array.isArray(row.allergens) ? row.allergens : [],
    prep_minutes: row.prep_minutes,
    unit_price: row.unit_price,
    quantity: row.quantity,
    line_total: row.unit_price * row.quantity,
  }));

  const rawSubtotal = items.reduce((acc, i) => acc + i.line_total, 0);
  const itemCount = items.reduce((acc, i) => acc + i.quantity, 0);
  const bill = calculateBill(rawSubtotal);

  const restaurantId = items.length > 0 ? cartRow?.restaurant_id ?? null : null;
  let estimatedEta: number | null = null;
  let distanceKm: number | null = null;
  let travelMinutes: number | null = null;

  if (
    restaurantId &&
    cartRow?.rest_lat != null &&
    cartRow?.rest_lng != null &&
    items.length > 0
  ) {
    const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
    const eta = computeDeliveryEta(
      maxPrep,
      user.lat,
      user.lng,
      cartRow.rest_lat,
      cartRow.rest_lng
    );
    estimatedEta = eta.eta_minutes;
    distanceKm = eta.distance_km;
    travelMinutes = eta.travel_minutes;
  }

  return {
    user_id: user.id,
    restaurant_id: restaurantId,
    restaurant_name: restaurantId ? cartRow?.restaurant_name ?? null : null,
    restaurant_city: restaurantId ? cartRow?.restaurant_city ?? null : null,
    restaurant_is_open: restaurantId ? cartRow?.restaurant_is_open ?? null : null,
    items,
    item_count: itemCount,
    subtotal: bill.subtotal,
    gst_amount: bill.gst_amount,
    delivery_fee: bill.delivery_fee,
    grand_total: bill.grand_total,
    estimated_eta_minutes: estimatedEta,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    exceeds_profile_budget:
      user.default_budget > 0 && bill.grand_total > user.default_budget,
    requires_high_value_confirm: bill.requires_high_value_confirm,
    high_value_threshold: BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR,
    cart_hash: computeCartHash(user.id, restaurantId, items),
    updated_at: cartRow?.updated_at
      ? cartRow.updated_at.toISOString()
      : new Date().toISOString(),
  };
}

export async function addToCart(
  user: UserProfile,
  params: {
    dish_id: string;
    quantity?: number;
    replace_cart?: boolean;
    mode?: "add" | "set";
  }
): Promise<CartSummary> {
  const qty = params.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > BUSINESS_RULES.MAX_ITEM_QUANTITY) {
    throw new DomainGuardrailError(
      {
        code: "INVALID_INPUT",
        message: `Quantity must be an integer between 1 and ${BUSINESS_RULES.MAX_ITEM_QUANTITY}.`,
      },
      400
    );
  }

  const dishId = params.dish_id.trim().toUpperCase();
  const mode = params.mode ?? "add";

  await withTransaction(async (client) => {
    const dishRes = await client.query<DishRow>(
      `SELECT * FROM dishes WHERE UPPER(id) = $1`,
      [dishId]
    );
    const dish = dishRes.rows[0];
    if (!dish) {
      throw new DomainGuardrailError(
        {
          code: "NOT_FOUND",
          message: `Dish "${dishId}" not found.`,
          details: { dish_id: dishId },
        },
        404
      );
    }

    const restRes = await client.query<RestaurantRow>(
      `SELECT * FROM restaurants WHERE id = $1`,
      [dish.restaurant_id]
    );
    const restaurant = restRes.rows[0];
    if (!restaurant) {
      throw new DomainGuardrailError(
        {
          code: "NOT_FOUND",
          message: `Restaurant "${dish.restaurant_id}" not found.`,
        },
        404
      );
    }

    // DETERMINISTIC GUARDRAIL 1: Closed restaurants cannot take orders
    const closedErr = checkRestaurantOpen(restaurant);
    if (closedErr) {
      throw new DomainGuardrailError(closedErr, 409);
    }

    // DETERMINISTIC GUARDRAIL 2: Diet & Allergen safety enforced in code
    const safetyErr = checkDishSafety(dish, user);
    if (safetyErr) {
      throw new DomainGuardrailError(safetyErr, 422);
    }

    // Ensure cart row exists
    await client.query(
      `INSERT INTO carts (user_id, restaurant_id, updated_at)
       VALUES ($1, NULL, NOW())
       ON CONFLICT (user_id) DO NOTHING`,
      [user.id]
    );

    const existingCart = await client.query<{ restaurant_id: string | null }>(
      `SELECT restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE`,
      [user.id]
    );
    const existingItems = await client.query<{ dish_id: string; quantity: number }>(
      `SELECT dish_id, quantity FROM cart_items WHERE user_id = $1`,
      [user.id]
    );

    const currentRestId = existingItems.rows.length > 0 ? existingCart.rows[0]?.restaurant_id : null;
    let clearedCart = false;
    if (currentRestId && currentRestId !== restaurant.id && !params.replace_cart) {
      const oldRestRes = await client.query<{ name: string }>(
        `SELECT name FROM restaurants WHERE id = $1`,
        [currentRestId]
      );
      throw new DomainGuardrailError(
        {
          code: "DIFFERENT_RESTAURANT",
          message: `Your cart already contains items from ${oldRestRes.rows[0]?.name ?? currentRestId} (${currentRestId}). Pass replace_cart=true to switch to ${restaurant.name} (${restaurant.id}).`,
          details: {
            current_restaurant_id: currentRestId,
            new_restaurant_id: restaurant.id,
          },
        },
        409
      );
    }
    if (params.replace_cart && existingItems.rows.length > 0) {
      await client.query(`DELETE FROM cart_items WHERE user_id = $1`, [user.id]);
      clearedCart = true;
    }

    await client.query(
      `UPDATE carts SET restaurant_id = $2, updated_at = NOW() WHERE user_id = $1`,
      [user.id, restaurant.id]
    );

    if (mode === "set") {
      await client.query(
        `INSERT INTO cart_items (user_id, dish_id, quantity, added_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [user.id, dish.id, qty]
      );
    } else {
      const existingDish = clearedCart ? undefined : existingItems.rows.find((r) => r.dish_id === dish.id);
      const nextQty = (existingDish?.quantity ?? 0) + qty;
      if (nextQty > BUSINESS_RULES.MAX_ITEM_QUANTITY) {
        throw new DomainGuardrailError(
          {
            code: "INVALID_INPUT",
            message: `Total quantity for "${dish.name}" cannot exceed ${BUSINESS_RULES.MAX_ITEM_QUANTITY}.`,
          },
          400
        );
      }
      await client.query(
        `INSERT INTO cart_items (user_id, dish_id, quantity, added_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [user.id, dish.id, nextQty]
      );
    }
  });

  return getCart(user);
}

export async function updateCartItemQty(
  user: UserProfile,
  dishIdInput: string,
  quantity: number
): Promise<CartSummary> {
  const dishId = dishIdInput.trim().toUpperCase();
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > BUSINESS_RULES.MAX_ITEM_QUANTITY) {
    throw new DomainGuardrailError(
      {
        code: "INVALID_INPUT",
        message: `Quantity must be an integer between 0 and ${BUSINESS_RULES.MAX_ITEM_QUANTITY}.`,
      },
      400
    );
  }

  await withTransaction(async (client) => {
    if (quantity === 0) {
      await client.query(`DELETE FROM cart_items WHERE user_id = $1 AND UPPER(dish_id) = $2`, [
        user.id,
        dishId,
      ]);
    } else {
      const updated = await client.query(
        `UPDATE cart_items SET quantity = $3 WHERE user_id = $1 AND UPPER(dish_id) = $2`,
        [user.id, dishId, quantity]
      );
      if (updated.rowCount === 0) {
        throw new DomainGuardrailError(
          { code: "NOT_FOUND", message: `Dish "${dishId}" is not in your cart.` },
          404
        );
      }
    }

    const rem = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM cart_items WHERE user_id = $1`,
      [user.id]
    );
    await client.query(
      `UPDATE carts SET restaurant_id = CASE WHEN $2 = 0 THEN NULL ELSE restaurant_id END, updated_at = NOW() WHERE user_id = $1`,
      [user.id, Number(rem.rows[0]?.count ?? 0)]
    );
  });

  return getCart(user);
}

export async function clearCart(user: UserProfile): Promise<CartSummary> {
  await withTransaction(async (client) => {
    await client.query(`DELETE FROM cart_items WHERE user_id = $1`, [user.id]);
    await client.query(
      `UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = $1`,
      [user.id]
    );
  });
  return getCart(user);
}
