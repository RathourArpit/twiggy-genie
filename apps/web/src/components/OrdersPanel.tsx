"use client";

import { useState } from "react";
import { Clock, RotateCcw, XCircle } from "lucide-react";
import { ORDER_STEPS, type OrderView, type UsualPreference } from "@/lib/types";

export function OrdersPanel({
  orders,
  usuals,
  onCancel,
  onReorder,
}: {
  orders: OrderView[];
  usuals: UsualPreference[];
  onCancel: (orderId: string) => void | Promise<void>;
  onReorder: (dishId: string, dishName: string) => void | Promise<void>;
}) {
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const handleCancelClick = async (orderId: string) => {
    if (cancellingId === orderId) return;
    setCancellingId(orderId);
    try {
      await Promise.resolve(onCancel(orderId));
    } finally {
      setCancellingId((cur) => (cur === orderId ? null : cur));
    }
  };

  return (
    <div className="space-y-4">
      {usuals.length > 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500 mb-2">
            Your Usuals
          </h3>
          <div className="space-y-2">
            {usuals.map((u) => (
              <div key={`${u.restaurant_id}-${u.dish_id}`} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-stone-800 truncate">{u.dish_name}</div>
                  <div className="text-stone-500 truncate">
                    {u.restaurant_name} · ordered {u.order_count}x
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onReorder(u.dish_id, u.dish_name)}
                  className="shrink-0 flex items-center gap-1 rounded-lg border border-twiggy-200 bg-twiggy-50 px-2 py-1 text-twiggy-700 hover:bg-twiggy-100"
                >
                  <RotateCcw className="h-3 w-3" /> Add
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-3">
        {orders.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-5 text-center text-xs text-stone-500">
            No orders yet. Once confirmed, live tracking streams right here via SSE.
          </div>
        ) : (
          orders.map((order) => {
            const activeIdx = ORDER_STEPS.indexOf(order.status as (typeof ORDER_STEPS)[number]);
            const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";
            return (
              <div key={order.id} className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-stone-900">{order.restaurant_name}</div>
                    <div className="font-mono text-[11px] text-stone-500">
                      {order.id} · ₹{order.grand_total} · ETA ~{order.eta_minutes}m
                    </div>
                    <div className="text-[10px] text-stone-400 truncate" title={order.delivery_address}>
                      To: {order.delivery_address}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      order.status === "CANCELLED"
                        ? "bg-rose-100 text-rose-700"
                        : order.status === "DELIVERED"
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-twiggy-100 text-twiggy-700"
                    }`}
                  >
                    {order.status.replace(/_/g, " ")}
                  </span>
                </div>

                {order.status !== "CANCELLED" && (
                  <div className="grid grid-cols-5 gap-1">
                    {ORDER_STEPS.map((step, idx) => (
                      <div key={step} className="space-y-1">
                        <div className={`h-1.5 rounded-full ${idx <= activeIdx ? "bg-twiggy-600" : "bg-stone-200"}`} />
                        <div className="text-[9px] text-stone-500 truncate">{step.replace(/_/g, " ")}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="text-stone-600 space-y-0.5">
                  {order.items.map((it) => (
                    <div key={it.dish_id} className="flex justify-between">
                      <span>{it.quantity}× {it.dish_name}</span>
                      <span>₹{it.line_total}</span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100">
                  <span className="flex items-center gap-1 text-stone-400 min-w-0 truncate">
                    <Clock className="h-3 w-3 shrink-0" />
                    <span className="truncate">{order.events[order.events.length - 1]?.note ?? "Active"}</span>
                  </span>
                  {canCancel && (
                    <button
                      type="button"
                      disabled={cancellingId === order.id}
                      onClick={() => void handleCancelClick(order.id)}
                      className="shrink-0 flex items-center gap-1 text-rose-600 hover:text-rose-700 font-medium disabled:opacity-40"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      {cancellingId === order.id ? "Cancelling..." : "Cancel"}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
