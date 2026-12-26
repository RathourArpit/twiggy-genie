import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { BUSINESS_RULES } from "../config.js";
import { pool } from "../db/client.js";
import { requireAuth, type AuthedRequest } from "../security/auth.js";

export const groupOrdersRouter = Router();

function generateGroupCode(): string {
  return `GRP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function normalizeList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
}

function isDishSafeForHost(
  hostDiet: string,
  hostAllergens: string[],
  dish: { veg_type: string; jain_friendly: boolean; allergens: unknown }
): { ok: boolean; reason?: string } {
  if (hostDiet === "jain" && (dish.veg_type !== "veg" || !dish.jain_friendly)) {
    return { ok: false, reason: "Blocked by host's Jain diet guardrail." };
  }
  if (hostDiet === "veg" && dish.veg_type !== "veg") {
    return { ok: false, reason: "Blocked by host's Veg diet guardrail." };
  }
  if (hostDiet === "eggetarian" && dish.veg_type === "nonveg") {
    return { ok: false, reason: "Blocked by host's Eggetarian diet guardrail." };
  }

  const dishAllergens = normalizeList(dish.allergens);
  const blocked = new Set(hostAllergens.map((a) => a.toLowerCase()));
  const conflicts = dishAllergens.filter((a) => blocked.has(a));
  if (conflicts.length > 0) {
    return {
      ok: false,
      reason: `Blocked by host's allergen guardrail (${conflicts.join(", ")}).`,
    };
  }
  return { ok: true };
}

async function buildGroupView(code: string) {
  const groupRes = await pool.query(
    `SELECT g.code, g.host_user_id, g.host_name, g.host_diet, g.host_allergens,
            g.restaurant_id, g.restaurant_name, g.restaurant_city, g.status, g.created_at,
            r.is_open AS restaurant_is_open, r.cuisine AS restaurant_cuisine, r.rating AS restaurant_rating
     FROM group_orders g
     JOIN restaurants r ON r.id = g.restaurant_id
     WHERE g.code = $1`,
    [code]
  );
  if (groupRes.rows.length === 0) return null;

  const g = groupRes.rows[0];
  const hostAllergens = normalizeList(g.host_allergens);

  const [itemsRes, dishesRes] = await Promise.all([
    pool.query(
      `SELECT id, participant_name, dish_id, dish_name, veg_type, unit_price, quantity, added_at
       FROM group_order_items
       WHERE group_code = $1
       ORDER BY participant_name ASC, added_at ASC`,
      [code]
    ),
    pool.query(
      `SELECT id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id = $1
       ORDER BY rating DESC, price ASC`,
      [g.restaurant_id]
    ),
  ]);

  const items = itemsRes.rows.map((row) => ({
    id: Number(row.id),
    participant_name: String(row.participant_name),
    dish_id: String(row.dish_id),
    dish_name: String(row.dish_name),
    veg_type: String(row.veg_type),
    unit_price: Number(row.unit_price),
    quantity: Number(row.quantity),
    line_total: Number(row.unit_price) * Number(row.quantity),
  }));

  const participantMap = new Map<string, { name: string; item_count: number; subtotal: number }>();
  for (const item of items) {
    const existing = participantMap.get(item.participant_name) ?? {
      name: item.participant_name,
      item_count: 0,
      subtotal: 0,
    };
    existing.item_count += item.quantity;
    existing.subtotal += item.line_total;
    participantMap.set(item.participant_name, existing);
  }

  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const gst_amount = Math.round(subtotal * 0.05);
  const delivery_fee = subtotal === 0 ? 0 : subtotal >= 499 ? 0 : 20;
  const grand_total = subtotal + gst_amount + delivery_fee;

  const menu = dishesRes.rows
    .filter((d) => isDishSafeForHost(g.host_diet, hostAllergens, d).ok)
    .map((d) => ({
      id: String(d.id),
      name: String(d.name),
      veg_type: String(d.veg_type),
      jain_friendly: Boolean(d.jain_friendly),
      spice_level: Number(d.spice_level),
      allergens: normalizeList(d.allergens),
      price: Number(d.price),
      prep_minutes: Number(d.prep_minutes),
      rating: Number(d.rating),
    }));

  return {
    code: String(g.code),
    host_user_id: String(g.host_user_id),
    host_name: String(g.host_name),
    host_diet: String(g.host_diet),
    host_allergens: hostAllergens,
    restaurant_id: String(g.restaurant_id),
    restaurant_name: String(g.restaurant_name),
    restaurant_city: String(g.restaurant_city),
    restaurant_cuisine: String(g.restaurant_cuisine),
    restaurant_rating: Number(g.restaurant_rating),
    restaurant_is_open: Boolean(g.restaurant_is_open),
    status: String(g.status) as "OPEN" | "LOCKED" | "ORDERED",
    created_at: g.created_at,
    items,
    participants: Array.from(participantMap.values()),
    subtotal,
    gst_amount,
    delivery_fee,
    grand_total,
    requires_high_value_confirm: grand_total > BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR,
    high_value_threshold: BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR,
    menu,
  };
}

// Host creates a shareable group order from their active cart
groupOrdersRouter.post("/group-orders", requireAuth, async (req: AuthedRequest, res) => {
  const client = await pool.connect();
  try {
    const user = req.user!;
    const cartRes = await client.query(
      `SELECT c.restaurant_id, r.name AS restaurant_name, r.city AS restaurant_city, r.is_open
       FROM carts c
       JOIN restaurants r ON r.id = c.restaurant_id
       WHERE c.user_id = $1`,
      [user.id]
    );

    if (cartRes.rows.length === 0 || !cartRes.rows[0].restaurant_id) {
      res.status(400).json({
        error: "EMPTY_CART",
        message: "Add at least one dish to your cart first to start a group order from that restaurant.",
      });
      return;
    }

    const rest = cartRes.rows[0];
    if (!rest.is_open) {
      res.status(400).json({
        error: "RESTAURANT_CLOSED",
        message: `${rest.restaurant_name} is currently closed and cannot accept group orders.`,
      });
      return;
    }

    const cartItemsRes = await client.query(
      `SELECT ci.dish_id, ci.quantity, d.name AS dish_name, d.veg_type, d.price
       FROM cart_items ci
       JOIN dishes d ON d.id = ci.dish_id
       WHERE ci.user_id = $1`,
      [user.id]
    );

    const code = generateGroupCode();
    await client.query("BEGIN");

    await client.query(
      `INSERT INTO group_orders
         (code, host_user_id, host_name, host_diet, host_allergens, restaurant_id, restaurant_name, restaurant_city, status)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 'OPEN')`,
      [
        code,
        user.id,
        user.name,
        user.diet,
        JSON.stringify(user.allergens ?? []),
        rest.restaurant_id,
        rest.restaurant_name,
        rest.restaurant_city,
      ]
    );

    for (const item of cartItemsRes.rows) {
      await client.query(
        `INSERT INTO group_order_items
           (group_code, participant_name, dish_id, dish_name, veg_type, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          code,
          `${user.name} (Host)`,
          item.dish_id,
          item.dish_name,
          item.veg_type,
          item.price,
          item.quantity,
        ]
      );
    }

    await client.query("COMMIT");
    const group = await buildGroupView(code);
    res.status(201).json({ code, share_path: `/group/${code}`, group });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[group-orders] create error:", err);
    res.status(500).json({ error: "INTERNAL_ERROR", message: "Could not create group order." });
  } finally {
    client.release();
  }
});

// Public: anyone with the link can inspect the group room & safe menu
groupOrdersRouter.get("/group-orders/:code", async (req, res) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    const group = await buildGroupView(code);
    if (!group) {
      res.status(404).json({ error: "NOT_FOUND", message: "Group order link not found." });
      return;
    }
    res.json(group);
  } catch (err) {
    console.error("[group-orders] get error:", err);
    res.status(500).json({ error: "INTERNAL_ERROR", message: "Could not load group order." });
  }
});

const upsertItemSchema = z.object({
  participant_name: z.string().trim().min(1, "Enter your name").max(40),
  dish_id: z.string().trim().min(1),
  quantity: z.number().int().min(0).max(50),
});

// Public: any friend with the link can add/update/remove dishes under their name
groupOrdersRouter.post("/group-orders/:code/items", async (req, res) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    const parsed = upsertItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "INVALID_INPUT",
        message: parsed.error.issues[0]?.message ?? "Invalid item payload.",
      });
      return;
    }

    const { participant_name, dish_id, quantity } = parsed.data;
    const groupRes = await pool.query(
      `SELECT g.code, g.status, g.host_diet, g.host_allergens, g.restaurant_id, r.is_open
       FROM group_orders g
       JOIN restaurants r ON r.id = g.restaurant_id
       WHERE g.code = $1`,
      [code]
    );
    if (groupRes.rows.length === 0) {
      res.status(404).json({ error: "NOT_FOUND", message: "Group order not found." });
      return;
    }

    const g = groupRes.rows[0];
    if (g.status !== "OPEN") {
      res.status(400).json({
        error: "GROUP_LOCKED",
        message: "This group order has already been locked by the host for checkout.",
      });
      return;
    }
    if (!g.is_open) {
      res.status(400).json({
        error: "RESTAURANT_CLOSED",
        message: "This restaurant is currently closed.",
      });
      return;
    }

    if (quantity === 0) {
      await pool.query(
        `DELETE FROM group_order_items
         WHERE group_code = $1 AND participant_name = $2 AND dish_id = $3`,
        [code, participant_name, dish_id]
      );
      const updated = await buildGroupView(code);
      res.json(updated);
      return;
    }

    const dishRes = await pool.query(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly, allergens, price
       FROM dishes
       WHERE id = $1 AND restaurant_id = $2`,
      [dish_id, g.restaurant_id]
    );
    if (dishRes.rows.length === 0) {
      res.status(404).json({
        error: "DISH_NOT_FOUND",
        message: "Dish not found on this restaurant's menu.",
      });
      return;
    }

    const dish = dishRes.rows[0];
    const safety = isDishSafeForHost(g.host_diet, normalizeList(g.host_allergens), dish);
    if (!safety.ok) {
      res.status(400).json({ error: "SAFETY_GUARDRAIL", message: safety.reason });
      return;
    }

    await pool.query(
      `INSERT INTO group_order_items
         (group_code, participant_name, dish_id, dish_name, veg_type, unit_price, quantity)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (group_code, participant_name, dish_id)
       DO UPDATE SET quantity = EXCLUDED.quantity, added_at = NOW()`,
      [code, participant_name, dish.id, dish.name, dish.veg_type, dish.price, quantity]
    );

    await pool.query(`UPDATE group_orders SET updated_at = NOW() WHERE code = $1`, [code]);
    const updated = await buildGroupView(code);
    res.json(updated);
  } catch (err) {
    console.error("[group-orders] item upsert error:", err);
    res.status(500).json({ error: "INTERNAL_ERROR", message: "Could not update group item." });
  }
});

// Host imports combined group items into their Twiggy cart for official preview & checkout
groupOrdersRouter.post("/group-orders/:code/import", requireAuth, async (req: AuthedRequest, res) => {
  const client = await pool.connect();
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    const user = req.user!;

    const groupRes = await client.query(
      `SELECT g.code, g.host_user_id, g.restaurant_id, g.restaurant_name, r.is_open
       FROM group_orders g
       JOIN restaurants r ON r.id = g.restaurant_id
       WHERE g.code = $1`,
      [code]
    );
    if (groupRes.rows.length === 0) {
      res.status(404).json({ error: "NOT_FOUND", message: "Group order not found." });
      return;
    }

    const g = groupRes.rows[0];
    if (g.host_user_id !== user.id) {
      res.status(403).json({
        error: "FORBIDDEN",
        message: "Only the group host can import the combined cart for checkout.",
      });
      return;
    }
    if (!g.is_open) {
      res.status(400).json({
        error: "RESTAURANT_CLOSED",
        message: `${g.restaurant_name} is currently closed.`,
      });
      return;
    }

    const aggRes = await client.query(
      `SELECT dish_id, LEAST(SUM(quantity), 50)::int AS total_qty
       FROM group_order_items
       WHERE group_code = $1
       GROUP BY dish_id`,
      [code]
    );
    if (aggRes.rows.length === 0) {
      res.status(400).json({ error: "EMPTY_GROUP", message: "No items in this group order yet." });
      return;
    }

    await client.query("BEGIN");
    await client.query(
      `INSERT INTO carts (user_id, restaurant_id, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id)
       DO UPDATE SET restaurant_id = EXCLUDED.restaurant_id, updated_at = NOW()`,
      [user.id, g.restaurant_id]
    );
    await client.query(`DELETE FROM cart_items WHERE user_id = $1`, [user.id]);

    for (const row of aggRes.rows) {
      await client.query(
        `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)`,
        [user.id, row.dish_id, Number(row.total_qty)]
      );
    }

    await client.query(
      `UPDATE group_orders SET status = 'LOCKED', updated_at = NOW() WHERE code = $1`,
      [code]
    );
    await client.query("COMMIT");

    res.json({
      ok: true,
      code,
      imported_dishes: aggRes.rows.length,
      message: `Imported ${aggRes.rows.length} combined dish line(s) from group ${code} into your cart.`,
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[group-orders] import error:", err);
    res.status(500).json({ error: "INTERNAL_ERROR", message: "Could not import group cart." });
  } finally {
    client.release();
  }
});