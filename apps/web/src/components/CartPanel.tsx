"use client";

import { AlertTriangle, Minus, Plus, ShoppingBag, Trash2, Users } from "lucide-react";
import { MAX_ITEM_QUANTITY, type CartSummary } from "@/lib/types";

export function CartPanel({
  cart,
  busy,
  onQtyChange,
  onClear,
  onPreviewCheckout,
  onStartGroupOrder,
}: {
  cart: CartSummary | null;
  busy: boolean;
  onQtyChange: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreviewCheckout: () => void;
  onStartGroupOrder?: () => void;
}) {
  if (!cart || cart.items.length === 0) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
        <ShoppingBag className="mx-auto h-8 w-8 text-stone-300 mb-2" />
        <p className="font-medium text-stone-700">Your cart is empty</p>
        <p className="text-xs mt-1">Ask Genie for dishes matching your diet, spice level, ETA, and budget.</p>
      </div>
    );
  }

  const restaurantClosed = cart.restaurant_is_open === false;

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
      <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-2.5">
        <div>
          <div className="font-semibold text-stone-900 text-sm">{cart.restaurant_name}</div>
          <div className="text-xs text-stone-500">
            {cart.restaurant_city}
            {cart.estimated_eta_minutes ? ` · ~${cart.estimated_eta_minutes} min ETA` : ""}
            {cart.distance_km ? ` (${cart.distance_km} km)` : ""}
          </div>
        </div>
        <button
          type="button"
          onClick={onClear}
          disabled={busy}
          className="text-xs text-stone-400 hover:text-rose-600 flex items-center gap-1 disabled:opacity-40"
          title="Clear cart"
          aria-label="Clear cart"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {restaurantClosed && (
        <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>This restaurant is currently closed. Clear your cart to order from an open spot.</span>
        </div>
      )}

      <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
        {cart.items.map((item) => (
          <div key={item.dish_id} className="flex items-center justify-between gap-2 text-sm">
            <div className="min-w-0">
              <div className="font-medium text-stone-800 truncate">{item.dish_name}</div>
              <div className="text-[11px] text-stone-500">
                ₹{item.unit_price} · {item.veg_type}
                {item.jain_friendly ? " · Jain" : ""} · Spice {item.spice_level}/5
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center rounded-lg border border-stone-200">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onQtyChange(item.dish_id, item.quantity - 1)}
                  className="p-1 hover:bg-stone-100 rounded-l-lg disabled:opacity-40"
                  aria-label={`Decrease quantity of ${item.dish_name}`}
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="px-2 text-xs font-medium">{item.quantity}</span>
                <button
                  type="button"
                  disabled={busy || item.quantity >= MAX_ITEM_QUANTITY}
                  onClick={() => onQtyChange(item.dish_id, item.quantity + 1)}
                  className="p-1 hover:bg-stone-100 rounded-r-lg disabled:opacity-40"
                  aria-label={`Increase quantity of ${item.dish_name}`}
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <span className="w-14 text-right font-medium text-stone-800">₹{item.line_total}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-stone-100 pt-2.5 space-y-1 text-xs text-stone-600">
        <div className="flex justify-between"><span>Subtotal</span><span>₹{cart.subtotal}</span></div>
        <div className="flex justify-between"><span>GST (5%)</span><span>₹{cart.gst_amount}</span></div>
        <div className="flex justify-between">
          <span>Delivery fee</span>
          <span>{cart.delivery_fee === 0 ? "FREE" : `₹${cart.delivery_fee}`}</span>
        </div>
        <div className="flex justify-between text-sm font-semibold text-stone-900 pt-1 border-t border-stone-100">
          <span>Grand Total</span>
          <span>₹{cart.grand_total}</span>
        </div>
      </div>

      {cart.requires_high_value_confirm && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>Above ₹{cart.high_value_threshold}: extra confirmation is required before ordering.</span>
        </div>
      )}

      {cart.exceeds_profile_budget && !cart.requires_high_value_confirm && (
        <div className="rounded-lg bg-orange-50 border border-orange-200 px-2.5 py-1.5 text-xs text-orange-800">
          Note: total exceeds your default profile budget.
        </div>
      )}

      <button
        type="button"
        disabled={busy || restaurantClosed}
        onClick={onPreviewCheckout}
        className="w-full rounded-xl bg-twiggy-600 hover:bg-twiggy-700 text-white font-medium py-2 text-sm transition disabled:opacity-50"
      >
        Preview & Confirm Order
      </button>
      {onStartGroupOrder && (
      <button
        type="button"
        disabled={busy || restaurantClosed}
        onClick={onStartGroupOrder}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-200 hover:bg-stone-50 text-stone-700 font-medium py-2 text-xs transition disabled:opacity-50"
      >
        <Users className="h-3.5 w-3.5 text-twiggy-600" />
        Start Group Order (Share Link)
      </button>
    )}
    </div>
  );
}
