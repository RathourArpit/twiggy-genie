import crypto from "node:crypto";
import { BUSINESS_RULES } from "../config.js";
import { query, withTransaction } from "../db/client.js";
import {
  checkDishSafety,
  checkRestaurantOpen,
  DomainGuardrailError,
} from "../security/guardrails.js";
import {
  CANCELLABLE_STATUSES,
  type DishRow,
  type OrderEventView,
  type OrderItemView,
  type OrderStatus,
  type OrderView,
  type RestaurantRow,
  type UserProfile,
} from "../types.js";
import { computeCartHash, getCart } from "./cart.js";
import { orderSimulator } from "./simulator.js";

export interface PreviewOrderResult {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  eta_minutes: number;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  subtotal: number;
  gst_amount: number;
  delivery_fee: number;
  grand_total: number;
  exceeds_profile_budget: boolean;
  profile_budget: number;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  instructions: string;
}

/**
 * Generates a single-use, expiring, cart-hash-bound confirmation_id.
 * Delivery address is strictly locked to the authenticated user's saved profile
 * address so prompt injections in restaurant data cannot redirect orders.
 */
export async function previewOrder(user: UserProfile): Promise<PreviewOrderResult> {
  const cart = await getCart(user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new DomainGuardrailError(
      { code: "CART_EMPTY", message: "Your cart is empty. Add at least one dish before previewing an order." },
      400
    );
  }

  const restRes = await query<RestaurantRow>(
    `SELECT * FROM restaurants WHERE id = $1`,
    [cart.restaurant_id]
  );
  const restaurant = restRes.rows[0];
  if (!restaurant) {
    throw new DomainGuardrailError({ code: "NOT_FOUND", message: "Restaurant not found." }, 404);
  }

  const closedErr = checkRestaurantOpen(restaurant);
  if (closedErr) throw new DomainGuardrailError(closedErr, 409);

  // Re-verify every dish against current user profile (defense-in-depth if profile changed after adding)
  const dishIds = cart.items.map((i) => i.dish_id);
  const dishesRes = await query<DishRow>(
    `SELECT * FROM dishes WHERE id = ANY($1::text[])`,
    [dishIds]
  );
  for (const d of dishesRes.rows) {
    const safetyErr = checkDishSafety(d, user);
    if (safetyErr) throw new DomainGuardrailError(safetyErr, 422);
  }

  const confirmationId = `cfm_${crypto.randomBytes(12).toString("hex")}`;
  const ttlSeconds = BUSINESS_RULES.CONFIRMATION_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  const etaMinutes = cart.estimated_eta_minutes ?? 25;

  await query(
    `INSERT INTO order_confirmations
      (confirmation_id, user_id, restaurant_id, cart_hash, subtotal, gst_amount, delivery_fee, grand_total, eta_minutes, delivery_address, requires_high_value_confirm, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      confirmationId,
      user.id,
      restaurant.id,
      cart.cart_hash,
      cart.subtotal,
      cart.gst_amount,
      cart.delivery_fee,
      cart.grand_total,
      etaMinutes,
      user.address,
      cart.requires_high_value_confirm,
      expiresAt.toISOString(),
    ]
  );

  const highValNote = cart.requires_high_value_confirm
    ? `HIGH-VALUE ORDER (₹${cart.grand_total} exceeds ₹${BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR}): Ask the user to explicitly confirm this high-value total BEFORE calling place_order with confirm_high_value=true.`
    : `Show this exact summary to the user and ask for explicit confirmation ("yes") BEFORE calling place_order.`;

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    ttl_seconds: ttlSeconds,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    delivery_address: user.address,
    eta_minutes: etaMinutes,
    items: cart.items.map((i) => ({
      dish_id: i.dish_id,
      dish_name: i.dish_name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      line_total: i.line_total,
    })),
    subtotal: cart.subtotal,
    gst_amount: cart.gst_amount,
    delivery_fee: cart.delivery_fee,
    grand_total: cart.grand_total,
    exceeds_profile_budget: cart.exceeds_profile_budget,
    profile_budget: user.default_budget,
    requires_high_value_confirm: cart.requires_high_value_confirm,
    high_value_threshold: BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR,
    instructions: highValNote,
  };
}

/**
 * Places an order atomically inside a single SQL transaction (lock order:
 * order_confirmations FOR UPDATE -> carts FOR UPDATE) ONLY if:
 *  - confirmation_id exists AND belongs to this exact user
 *  - confirmation_id has NOT expired and has NOT been used
 *  - locked cart matches the exact SHA-256 cart_hash from preview_order
 *  - restaurant is open and all dishes still pass diet & allergen guardrails
 *  - if grand_total > ₹2,000, confirm_high_value === true is explicitly set
 */
export async function placeOrder(
  user: UserProfile,
  params: { confirmation_id: string; confirm_high_value?: boolean }
): Promise<OrderView> {
  const confirmationId = (params.confirmation_id ?? "").trim();
  if (!confirmationId) {
    throw new DomainGuardrailError(
      {
        code: "INVALID_CONFIRMATION",
        message: "place_order requires a valid confirmation_id obtained from preview_order.",
      },
      400
    );
  }

  const createdOrder = await withTransaction(async (client) => {
    const cfmRes = await client.query<{
      confirmation_id: string;
      user_id: string;
      restaurant_id: string;
      cart_hash: string;
      subtotal: number;
      gst_amount: number;
      delivery_fee: number;
      grand_total: number;
      eta_minutes: number;
      delivery_address: string;
      requires_high_value_confirm: boolean;
      expires_at: Date;
      used_at: Date | null;
    }>(
      `SELECT * FROM order_confirmations WHERE confirmation_id = $1 FOR UPDATE`,
      [confirmationId]
    );

    const cfm = cfmRes.rows[0];
    if (!cfm || cfm.user_id !== user.id) {
      throw new DomainGuardrailError(
        {
          code: "INVALID_CONFIRMATION",
          message: "Invalid confirmation_id. Call preview_order first to get a valid confirmation_id for your account.",
        },
        403
      );
    }

    if (cfm.used_at !== null) {
      throw new DomainGuardrailError(
        {
          code: "CONFIRMATION_ALREADY_USED",
          message: "This confirmation_id has already been used. Call preview_order again to place a new order.",
        },
        409
      );
    }

    if (new Date(cfm.expires_at).getTime() < Date.now()) {
      throw new DomainGuardrailError(
        {
          code: "CONFIRMATION_EXPIRED",
          message: "This confirmation_id has expired. Call preview_order again to review the latest total.",
        },
        409
      );
    }

    // Lock the user's cart row inside the transaction to prevent TOCTOU races
    const cartRowRes = await client.query<{ restaurant_id: string | null }>(
      `SELECT restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE`,
      [user.id]
    );
    const cartItemsRes = await client.query<{
      dish_id: string;
      quantity: number;
      dish_name: string;
      veg_type: DishRow["veg_type"];
      jain_friendly: boolean;
      allergens: string[];
      unit_price: number;
    }>(
      `SELECT ci.dish_id, ci.quantity,
              d.name AS dish_name, d.veg_type, d.jain_friendly,
              d.allergens, d.price AS unit_price
       FROM cart_items ci
       JOIN dishes d ON d.id = ci.dish_id
       WHERE ci.user_id = $1
       ORDER BY ci.added_at ASC`,
      [user.id]
    );

    if (cartItemsRes.rows.length === 0) {
      throw new DomainGuardrailError(
        { code: "CART_EMPTY", message: "Cart is empty. Cannot place order." },
        400
      );
    }

    const lockedRestaurantId = cartRowRes.rows[0]?.restaurant_id ?? null;
    const lockedItems = cartItemsRes.rows.map((r) => ({
      dish_id: r.dish_id,
      dish_name: r.dish_name,
      veg_type: r.veg_type,
      jain_friendly: r.jain_friendly,
      allergens: Array.isArray(r.allergens) ? r.allergens : [],
      unit_price: r.unit_price,
      quantity: r.quantity,
      line_total: r.unit_price * r.quantity,
    }));

    const lockedHash = computeCartHash(user.id, lockedRestaurantId, lockedItems);
    if (lockedHash !== cfm.cart_hash) {
      throw new DomainGuardrailError(
        {
          code: "CART_MODIFIED",
          message: "Your cart changed after preview_order was called. Call preview_order again to generate a fresh confirmation_id.",
        },
        409
      );
    }

    if (cfm.requires_high_value_confirm && params.confirm_high_value !== true) {
      throw new DomainGuardrailError(
        {
          code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
          message: `Order total is ₹${cfm.grand_total}, which exceeds ₹${BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR}. Ask the user to explicitly confirm this high-value order, then call place_order with confirm_high_value=true.`,
          details: {
            grand_total: cfm.grand_total,
            threshold: BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR,
          },
        },
        409
      );
    }

    const restRes = await client.query<RestaurantRow>(
      `SELECT * FROM restaurants WHERE id = $1`,
      [cfm.restaurant_id]
    );
    const restaurant = restRes.rows[0];
    if (!restaurant) {
      throw new DomainGuardrailError({ code: "NOT_FOUND", message: "Restaurant not found." }, 404);
    }
    const closedErr = checkRestaurantOpen(restaurant);
    if (closedErr) throw new DomainGuardrailError(closedErr, 409);

    for (const item of lockedItems) {
      const safetyErr = checkDishSafety(
        {
          id: item.dish_id,
          name: item.dish_name,
          veg_type: item.veg_type,
          jain_friendly: item.jain_friendly,
          allergens: item.allergens,
        },
        user
      );
      if (safetyErr) throw new DomainGuardrailError(safetyErr, 422);
    }

    const orderId = `ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

    await client.query(
      `UPDATE order_confirmations SET used_at = NOW() WHERE confirmation_id = $1`,
      [confirmationId]
    );

    await client.query(
      `INSERT INTO orders
        (id, user_id, restaurant_id, restaurant_name, confirmation_id, status, subtotal, gst_amount, delivery_fee, grand_total, eta_minutes, delivery_address)
       VALUES ($1,$2,$3,$4,$5,'PLACED',$6,$7,$8,$9,$10,$11)`,
      [
        orderId,
        user.id,
        restaurant.id,
        restaurant.name,
        confirmationId,
        cfm.subtotal,
        cfm.gst_amount,
        cfm.delivery_fee,
        cfm.grand_total,
        cfm.eta_minutes,
        cfm.delivery_address,
      ]
    );

    for (const item of lockedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, dish_id, dish_name, veg_type, unit_price, quantity, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          orderId,
          item.dish_id,
          item.dish_name,
          item.veg_type,
          item.unit_price,
          item.quantity,
          item.line_total,
        ]
      );
    }

    await client.query(
      `INSERT INTO order_events (order_id, status, note) VALUES ($1, 'PLACED', $2)`,
      [orderId, "Order placed and sent to restaurant."]
    );

    await client.query(`DELETE FROM cart_items WHERE user_id = $1`, [user.id]);
    await client.query(`UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = $1`, [
      user.id,
    ]);

    return orderId;
  });

  // Trigger simulated lifecycle progression PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
  orderSimulator.scheduleLifecycle(createdOrder, user.id);

  const view = await getOrderById(user, createdOrder);
  orderSimulator.emitUpdate({
    order_id: view.id,
    user_id: user.id,
    status: "PLACED",
    note: "Order placed and sent to restaurant.",
    created_at: view.created_at,
  });
  return view;
}

async function hydrateOrder(orderRow: {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  gst_amount: number;
  delivery_fee: number;
  grand_total: number;
  eta_minutes: number;
  delivery_address: string;
  created_at: Date;
  updated_at: Date;
}): Promise<OrderView> {
  const [itemsRes, eventsRes] = await Promise.all([
    query<OrderItemView>(
      `SELECT dish_id, dish_name, veg_type, unit_price, quantity, line_total
       FROM order_items WHERE order_id = $1 ORDER BY id ASC`,
      [orderRow.id]
    ),
    query<{ status: OrderStatus; note: string; created_at: Date }>(
      `SELECT status, note, created_at FROM order_events WHERE order_id = $1 ORDER BY created_at ASC, id ASC`,
      [orderRow.id]
    ),
  ]);

  const events: OrderEventView[] = eventsRes.rows.map((e) => ({
    status: e.status,
    note: e.note,
    created_at: e.created_at instanceof Date ? e.created_at.toISOString() : String(e.created_at),
  }));

  return {
    id: orderRow.id,
    user_id: orderRow.user_id,
    restaurant_id: orderRow.restaurant_id,
    restaurant_name: orderRow.restaurant_name,
    status: orderRow.status,
    subtotal: orderRow.subtotal,
    gst_amount: orderRow.gst_amount,
    delivery_fee: orderRow.delivery_fee,
    grand_total: orderRow.grand_total,
    eta_minutes: orderRow.eta_minutes,
    delivery_address: orderRow.delivery_address,
    items: itemsRes.rows,
    events,
    created_at:
      orderRow.created_at instanceof Date
        ? orderRow.created_at.toISOString()
        : String(orderRow.created_at),
    updated_at:
      orderRow.updated_at instanceof Date
        ? orderRow.updated_at.toISOString()
        : String(orderRow.updated_at),
  };
}

export async function getOrderById(user: UserProfile, orderId: string): Promise<OrderView> {
  const res = await query<{
    id: string;
    user_id: string;
    restaurant_id: string;
    restaurant_name: string;
    status: OrderStatus;
    subtotal: number;
    gst_amount: number;
    delivery_fee: number;
    grand_total: number;
    eta_minutes: number;
    delivery_address: string;
    created_at: Date;
    updated_at: Date;
  }>(`SELECT * FROM orders WHERE UPPER(id) = UPPER($1) AND user_id = $2`, [
    orderId.trim(),
    user.id,
  ]);
  const row = res.rows[0];
  if (!row) {
    throw new DomainGuardrailError(
      { code: "NOT_FOUND", message: `Order "${orderId}" not found for your account.` },
      404
    );
  }
  return hydrateOrder(row);
}

export async function listOrders(user: UserProfile, limit = 20): Promise<OrderView[]> {
  const res = await query<{
    id: string;
    user_id: string;
    restaurant_id: string;
    restaurant_name: string;
    status: OrderStatus;
    subtotal: number;
    gst_amount: number;
    delivery_fee: number;
    grand_total: number;
    eta_minutes: number;
    delivery_address: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [user.id, Math.min(Math.max(limit, 1), 50)]
  );
  return Promise.all(res.rows.map(hydrateOrder));
}

export async function cancelOrder(user: UserProfile, orderId: string, reason?: string): Promise<OrderView> {
  const order = await withTransaction(async (client) => {
    const res = await client.query<{ id: string; status: OrderStatus }>(
      `SELECT id, status FROM orders WHERE UPPER(id) = UPPER($1) AND user_id = $2 FOR UPDATE`,
      [orderId.trim(), user.id]
    );
    const row = res.rows[0];
    if (!row) {
      throw new DomainGuardrailError(
        { code: "NOT_FOUND", message: `Order "${orderId}" not found for your account.` },
        404
      );
    }

    if (!CANCELLABLE_STATUSES.has(row.status)) {
      throw new DomainGuardrailError(
        {
          code: "CANNOT_CANCEL",
          message: `Order ${row.id} cannot be cancelled because its status is ${row.status}. Cancellation is only allowed during PLACED or ACCEPTED.`,
          details: { order_id: row.id, status: row.status },
        },
        409
      );
    }

    const note = reason?.trim()
      ? `Order cancelled by customer: ${reason.trim().slice(0, 140)}`
      : "Order cancelled by customer.";

    await client.query(
      `UPDATE orders SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`,
      [row.id]
    );
    await client.query(
      `INSERT INTO order_events (order_id, status, note) VALUES ($1, 'CANCELLED', $2)`,
      [row.id, note]
    );

    return { id: row.id, note };
  });

  orderSimulator.stop(order.id);
  const updated = await getOrderById(user, order.id);
  orderSimulator.emitUpdate({
    order_id: updated.id,
    user_id: user.id,
    status: "CANCELLED",
    note: order.note,
    created_at: updated.updated_at,
  });
  return updated;
}

/**
 * G2: Preference memory derived from past non-cancelled orders.
 */
export async function getUserUsualPreferences(user: UserProfile) {
  const res = await query<{
    restaurant_id: string;
    restaurant_name: string;
    dish_id: string;
    dish_name: string;
    order_count: string;
    last_ordered_at: Date;
  }>(
    `SELECT o.restaurant_id, o.restaurant_name, oi.dish_id, oi.dish_name,
            COUNT(*)::text AS order_count, MAX(o.created_at) AS last_ordered_at
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.user_id = $1 AND o.status <> 'CANCELLED'
     GROUP BY o.restaurant_id, o.restaurant_name, oi.dish_id, oi.dish_name
     ORDER BY COUNT(*) DESC, MAX(o.created_at) DESC
     LIMIT 5`,
    [user.id]
  );

  return res.rows.map((r) => ({
    restaurant_id: r.restaurant_id,
    restaurant_name: r.restaurant_name,
    dish_id: r.dish_id,
    dish_name: r.dish_name,
    order_count: Number(r.order_count),
    last_ordered_at: r.last_ordered_at.toISOString(),
  }));
}
