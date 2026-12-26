import { Router, type Response } from "express";
import { z } from "zod";
import { getContextualSuggestions } from "../agent/suggestions.js";
import { requireAuth, requireStreamAuth, type AuthedRequest } from "../security/auth.js";
import { DomainGuardrailError } from "../security/guardrails.js";
import { addToCart, clearCart, getCart, updateCartItemQty } from "../services/cart.js";
import { getRestaurantMenu, searchRestaurants } from "../services/catalog.js";
import {
  cancelOrder,
  getOrderById,
  getUserUsualPreferences,
  listOrders,
  placeOrder,
  previewOrder,
} from "../services/orders.js";
import { orderSimulator, type OrderUpdateEvent } from "../services/simulator.js";

function parseNum(val: unknown): number | undefined {
  if (typeof val !== "string" || val.trim() === "") return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function handleError(res: Response, err: unknown) {
  if (err instanceof DomainGuardrailError) {
    res.status(err.httpStatus).json({ error: err.guardrail.code, message: err.guardrail.message, details: err.guardrail.details });
    return;
  }
  console.error("[commerce] error:", err);
  res.status(500).json({ error: "INTERNAL_ERROR", message: err instanceof Error ? err.message : "Unexpected error" });
}

export const commerceRouter = Router();

commerceRouter.get("/suggestions", async (req, res) => {
  const city =
    typeof req.query.city === "string" && req.query.city.trim()
      ? req.query.city.trim()
      : "Bengaluru";
  const data = await getContextualSuggestions(city);
  res.json(data);
});

commerceRouter.get("/restaurants", requireAuth, async (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const results = await searchRestaurants(req.user!, {
      query: typeof q.query === "string" ? q.query : undefined,
      city: typeof q.city === "string" ? q.city : undefined,
      cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
      veg_only: q.veg_only === "true",
      jain_only: q.jain_only === "true",
      open_only: q.open_only === "true",
      max_price: parseNum(q.max_price),
      min_rating: parseNum(q.min_rating),
      max_eta_minutes: parseNum(q.max_eta_minutes),
      min_spice_level: parseNum(q.min_spice_level),
      max_spice_level: parseNum(q.max_spice_level),
      limit: parseNum(q.limit) ?? 20,
    });
    res.json({ restaurants: results });
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/restaurants/:id/menu", requireAuth, async (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const menu = await getRestaurantMenu(req.user!, {
      restaurant_id: String(req.params.id),
      query: typeof q.query === "string" ? q.query : undefined,
      veg_only: q.veg_only === "true",
      jain_only: q.jain_only === "true",
      max_price: parseNum(q.max_price),
      min_spice_level: parseNum(q.min_spice_level),
      max_spice_level: parseNum(q.max_spice_level),
      max_eta_minutes: parseNum(q.max_eta_minutes),
      include_unsafe: q.include_unsafe === "true",
    });
    if (!menu) {
      res.status(404).json({ error: "NOT_FOUND", message: "Restaurant not found." });
      return;
    }
    res.json(menu);
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/cart", requireAuth, async (req: AuthedRequest, res) => {
  try {
    res.json(await getCart(req.user!));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/cart/items", requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    dish_id: z.string().min(1),
    quantity: z.coerce.number().int().min(1).max(50).default(1),
    mode: z.enum(["add", "set"]).optional(),
    replace_cart: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INPUT", message: "Invalid cart item payload." });
    return;
  }
  try {
    res.json(await addToCart(req.user!, parsed.data));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.patch("/cart/items/:dishId", requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({ quantity: z.coerce.number().int().min(0).max(50) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INPUT", message: "Quantity must be 0..50." });
    return;
  }
  try {
    res.json(await updateCartItemQty(req.user!, String(req.params.dishId), parsed.data.quantity));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.delete("/cart", requireAuth, async (req: AuthedRequest, res) => {
  try {
    res.json(await clearCart(req.user!));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/orders/preview", requireAuth, async (req: AuthedRequest, res) => {
  try {
    res.json(await previewOrder(req.user!));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/orders", requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    confirmation_id: z.string().min(1),
    confirm_high_value: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INPUT", message: "confirmation_id is required." });
    return;
  }
  try {
    res.status(201).json(await placeOrder(req.user!, parsed.data));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/orders", requireAuth, async (req: AuthedRequest, res) => {
  try {
    const [orders, usuals] = await Promise.all([
      listOrders(req.user!),
      getUserUsualPreferences(req.user!),
    ]);
    res.json({ orders, usuals });
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/orders/:id", requireAuth, async (req: AuthedRequest, res) => {
  try {
    res.json(await getOrderById(req.user!, String(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/orders/:id/cancel", requireAuth, async (req: AuthedRequest, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason : undefined;
  try {
    res.json(await cancelOrder(req.user!, String(req.params.id), reason));
  } catch (err) {
    handleError(res, err);
  }
});

/**
 * G3: Live order tracking pushed over Server-Sent Events (SSE).
 * Accepts Authorization: Bearer <token> OR ?token=<token> (for browser EventSource).
 */
commerceRouter.get("/orders/:id/stream", requireStreamAuth, async (req: AuthedRequest, res) => {
  const orderId = String(req.params.id);
  try {
    const initial = await getOrderById(req.user!, orderId);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const sendEvent = (eventName: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    let closed = false;
    let closeTimer: NodeJS.Timeout | undefined;
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, 15_000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      if (closeTimer) clearTimeout(closeTimer);
      orderSimulator.off(`order:${initial.id}`, listener);
    };

    const listener = (evt: OrderUpdateEvent) => {
      sendEvent("status", evt);
      if (evt.status === "DELIVERED" || evt.status === "CANCELLED") {
        closeTimer = setTimeout(() => {
          cleanup();
          if (!res.writableEnded) res.end();
        }, 500);
      }
    };

    sendEvent("snapshot", initial);
    if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
      cleanup();
      if (!res.writableEnded) res.end();
      return;
    }
    orderSimulator.on(`order:${initial.id}`, listener);
    req.on("close", cleanup);
  } catch (err) {
    handleError(res, err);
  }
});
