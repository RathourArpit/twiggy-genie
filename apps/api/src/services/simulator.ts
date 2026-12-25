import { EventEmitter } from "node:events";
import { env } from "../config.js";
import { query } from "../db/client.js";
import { ACTIVE_ORDER_TRANSITIONS, type OrderStatus } from "../types.js";

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: "Order placed and sent to restaurant.",
  ACCEPTED: "Restaurant accepted your order.",
  PREPARING: "Chef is preparing your dishes fresh.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order and is on the way.",
  DELIVERED: "Order delivered. Enjoy your meal!",
  CANCELLED: "Order cancelled by customer.",
};

export interface OrderUpdateEvent {
  order_id: string;
  user_id: string;
  status: OrderStatus;
  note: string;
  created_at: string;
}

class OrderSimulator extends EventEmitter {
  private timers = new Map<string, NodeJS.Timeout[]>();

  emitUpdate(event: OrderUpdateEvent): void {
    this.emit(`order:${event.order_id}`, event);
    this.emit(`user:${event.user_id}`, event);
  }

  scheduleLifecycle(orderId: string, userId: string): void {
    this.stop(orderId);
    const stepMs = env.ORDER_SIM_STEP_MS;
    const handles: NodeJS.Timeout[] = [];

    // Schedule ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    for (let idx = 1; idx < ACTIVE_ORDER_TRANSITIONS.length; idx++) {
      const nextStatus = ACTIVE_ORDER_TRANSITIONS[idx];
      const expectedPrev = ACTIVE_ORDER_TRANSITIONS[idx - 1];
      const handle = setTimeout(() => {
        void this.advanceOrder(orderId, userId, expectedPrev, nextStatus);
      }, stepMs * idx);
      handle.unref();
      handles.push(handle);
    }

    this.timers.set(orderId, handles);
  }

  stop(orderId: string): void {
    const handles = this.timers.get(orderId);
    if (handles) {
      for (const h of handles) clearTimeout(h);
      this.timers.delete(orderId);
    }
  }

  private async advanceOrder(
    orderId: string,
    userId: string,
    expectedPrev: OrderStatus,
    nextStatus: OrderStatus
  ): Promise<void> {
    try {
      const upd = await query(
        `UPDATE orders
         SET status = $3, updated_at = NOW()
         WHERE id = $1 AND status = $2
         RETURNING updated_at`,
        [orderId, expectedPrev, nextStatus]
      );
      if (upd.rowCount === 0) return;

      const note = STATUS_NOTES[nextStatus];
      const evt = await query<{ created_at: Date }>(
        `INSERT INTO order_events (order_id, status, note) VALUES ($1, $2, $3) RETURNING created_at`,
        [orderId, nextStatus, note]
      );

      this.emitUpdate({
        order_id: orderId,
        user_id: userId,
        status: nextStatus,
        note,
        created_at: evt.rows[0]?.created_at
          ? evt.rows[0].created_at.toISOString()
          : new Date().toISOString(),
      });

      if (nextStatus === "DELIVERED") {
        this.stop(orderId);
      }
    } catch (err) {
      console.error(`[simulator] failed advancing order ${orderId}:`, err);
    }
  }
}

export const orderSimulator = new OrderSimulator();
orderSimulator.setMaxListeners(100);
