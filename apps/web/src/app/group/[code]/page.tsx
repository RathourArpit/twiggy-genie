"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import type { GroupOrderView, UserProfile } from "@/lib/types";

export default function GroupOrderPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = String(params?.code ?? "").toUpperCase();

  const [group, setGroup] = useState<GroupOrderView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [participantName, setParticipantName] = useState("");
  const [search, setSearch] = useState("");
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<UserProfile | null>(null);
  const [toast, setToast] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  }, []);

  const loadGroup = useCallback(async () => {
    if (!code) return;
    try {
      const data = await api.getGroupOrder(code);
      setGroup(data);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load group order.");
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    const savedName = localStorage.getItem("twiggy_group_name");
    if (savedName) setParticipantName(savedName);

    const savedToken = localStorage.getItem("twiggy_token");
    if (savedToken) {
      setToken(savedToken);
      api
        .getProfile(savedToken)
        .then((res) => {
          setMe(res.user);
          if (!savedName) setParticipantName(res.user.name);
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    loadGroup();
    const timer = setInterval(loadGroup, 3500);
    return () => clearInterval(timer);
  }, [loadGroup]);

  const trimmedName = participantName.trim();
  const isHost = Boolean(me && group && me.id === group.host_user_id);

  const myQtyByDish = useMemo(() => {
    const map = new Map<string, number>();
    if (!group || !trimmedName) return map;
    for (const item of group.items) {
      if (item.participant_name.toLowerCase() === trimmedName.toLowerCase()) {
        map.set(item.dish_id, item.quantity);
      }
    }
    return map;
  }, [group, trimmedName]);

  const filteredMenu = useMemo(() => {
    if (!group) return [];
    const q = search.trim().toLowerCase();
    if (!q) return group.menu;
    return group.menu.filter((d) => d.name.toLowerCase().includes(q));
  }, [group, search]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      showToast("Group invite link copied! Share it with friends.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Copy the link directly from your browser address bar.");
    }
  };

  const handleSetQty = async (dishId: string, nextQty: number) => {
    if (!trimmedName) {
      showToast("Enter your name above before adding dishes.");
      return;
    }
    localStorage.setItem("twiggy_group_name", trimmedName);
    setBusyDishId(dishId);
    try {
      const updated = await api.upsertGroupOrderItem(code, {
        participant_name: trimmedName,
        dish_id: dishId,
        quantity: Math.max(0, nextQty),
      });
      setGroup(updated);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update item.");
    } finally {
      setBusyDishId(null);
    }
  };

  const handleImportCheckout = async () => {
    if (!token) return;
    setImporting(true);
    try {
      await api.importGroupOrder(token, code);
      router.push(`/?importedGroup=${encodeURIComponent(code)}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not import group cart.");
      setImporting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-stone-50 flex items-center justify-center text-sm text-stone-500">
        Loading group order {code}…
      </div>
    );
  }

  if (error || !group) {
    return (
      <div className="min-h-screen bg-stone-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-stone-200 bg-white p-6 text-center space-y-3">
          <AlertTriangle className="mx-auto h-8 w-8 text-rose-500" />
          <h1 className="font-semibold text-stone-900">Group Order Not Found</h1>
          <p className="text-sm text-stone-500">{error || "This link may be invalid."}</p>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl bg-twiggy-600 text-white px-4 py-2 text-sm font-medium"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Twiggy Genie
          </Link>
        </div>
      </div>
    );
  }

  const isLocked = group.status !== "OPEN";

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/95 backdrop-blur px-4 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs text-stone-600 hover:bg-stone-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Genie Chat
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-twiggy-600" />
                <h1 className="font-semibold text-sm sm:text-base">{group.restaurant_name}</h1>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-mono text-stone-600">
                  {group.code}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    isLocked ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"
                  }`}
                >
                  {isLocked ? "LOCKED FOR CHECKOUT" : "LIVE GROUP"}
                </span>
              </div>
              <p className="text-xs text-stone-500">
                Hosted by {group.host_name} · {group.restaurant_city} · {group.restaurant_cuisine} · ★{" "}
                {group.restaurant_rating.toFixed(1)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadGroup}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs text-stone-600 hover:bg-stone-100"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 rounded-lg bg-twiggy-600 hover:bg-twiggy-700 text-white px-3 py-1.5 text-xs font-medium transition"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied!" : "Copy Share Link"}
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 rounded-xl bg-stone-900 text-white px-4 py-2 text-xs shadow-lg">
          {toast}
        </div>
      )}

      <main className="max-w-6xl mx-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Friend name + safe menu */}
        <section className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-stone-700" htmlFor="participant-name">
                Your Name (shown next to items you add)
              </label>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                Host guardrails: {group.host_diet}
                {group.host_allergens.length > 0 ? ` · No ${group.host_allergens.join(", ")}` : ""}
              </span>
            </div>
            <input
              id="participant-name"
              type="text"
              value={participantName}
              onChange={(e) => setParticipantName(e.target.value)}
              placeholder="e.g. Rahul, Priya, Aman…"
              disabled={isLocked}
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-twiggy-500 disabled:bg-stone-100"
            />
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold text-sm text-stone-900">
                Safe Menu ({filteredMenu.length} dishes)
              </h2>
              <div className="relative w-56">
                <Search className="h-3.5 w-3.5 text-stone-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search dishes…"
                  className="w-full rounded-lg border border-stone-200 pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-twiggy-500"
                />
              </div>
            </div>

            <div className="divide-y divide-stone-100 max-h-[60vh] overflow-y-auto pr-1">
              {filteredMenu.map((dish) => {
                const qty = myQtyByDish.get(dish.id) ?? 0;
                const busy = busyDishId === dish.id;
                return (
                  <div key={dish.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-sm text-stone-900 truncate">{dish.name}</div>
                      <div className="text-xs text-stone-500">
                        ₹{dish.price} · {dish.veg_type}
                        {dish.jain_friendly ? " · Jain" : ""} · Spice {dish.spice_level}/5 · ~
                        {dish.prep_minutes}m · ★ {dish.rating.toFixed(1)}
                      </div>
                    </div>

                    {qty === 0 ? (
                      <button
                        type="button"
                        disabled={isLocked || busy || !group.restaurant_is_open}
                        onClick={() => handleSetQty(dish.id, 1)}
                        className="shrink-0 rounded-lg border border-twiggy-600 text-twiggy-700 hover:bg-twiggy-50 px-3 py-1 text-xs font-medium disabled:opacity-40"
                      >
                        + Add
                      </button>
                    ) : (
                      <div className="flex items-center rounded-lg border border-twiggy-600 shrink-0">
                        <button
                          type="button"
                          disabled={isLocked || busy}
                          onClick={() => handleSetQty(dish.id, qty - 1)}
                          className="p-1.5 text-twiggy-700 hover:bg-twiggy-50 rounded-l-lg disabled:opacity-40"
                          aria-label={`Remove one ${dish.name}`}
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="px-2.5 text-xs font-semibold text-twiggy-700">{qty}</span>
                        <button
                          type="button"
                          disabled={isLocked || busy}
                          onClick={() => handleSetQty(dish.id, qty + 1)}
                          className="p-1.5 text-twiggy-700 hover:bg-twiggy-50 rounded-r-lg disabled:opacity-40"
                          aria-label={`Add one more ${dish.name}`}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right: Combined live cart + per-person split */}
        <aside className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <ShoppingBag className="h-4 w-4 text-twiggy-600" />
                Combined Group Cart
              </div>
              <span className="text-xs text-stone-500">
                {group.participants.length} participant{group.participants.length === 1 ? "" : "s"}
              </span>
            </div>

            {group.items.length === 0 ? (
              <p className="text-xs text-stone-500 text-center py-6">
                No items added yet. Enter your name and add dishes from the menu.
              </p>
            ) : (
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {group.participants.map((p) => (
                  <div key={p.name} className="rounded-xl bg-stone-50 p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-stone-800">
                      <span>{p.name}</span>
                      <span>₹{p.subtotal}</span>
                    </div>
                    {group.items
                      .filter((i) => i.participant_name === p.name)
                      .map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between text-xs text-stone-600"
                        >
                          <span className="truncate pr-2">
                            {item.quantity}× {item.dish_name}
                          </span>
                          <span className="shrink-0">₹{item.line_total}</span>
                        </div>
                      ))}
                  </div>
                ))}
              </div>
            )}

            <div className="border-t border-stone-100 pt-3 space-y-1 text-xs text-stone-600">
              <div className="flex justify-between">
                <span>Combined Subtotal</span>
                <span>₹{group.subtotal}</span>
              </div>
              <div className="flex justify-between">
                <span>Estimated GST (5%)</span>
                <span>₹{group.gst_amount}</span>
              </div>
              <div className="flex justify-between">
                <span>Estimated Delivery</span>
                <span>{group.delivery_fee === 0 ? "FREE" : `₹${group.delivery_fee}`}</span>
              </div>
              <div className="flex justify-between text-sm font-semibold text-stone-900 pt-1.5 border-t border-stone-100">
                <span>Estimated Grand Total</span>
                <span>₹{group.grand_total}</span>
              </div>
            </div>

            {group.requires_high_value_confirm && (
              <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Combined total is above ₹{group.high_value_threshold}: extra host confirmation
                  will be required at checkout.
                </span>
              </div>
            )}

            {isHost ? (
              <button
                type="button"
                disabled={importing || group.items.length === 0}
                onClick={handleImportCheckout}
                className="w-full rounded-xl bg-twiggy-600 hover:bg-twiggy-700 text-white font-medium py-2.5 text-sm transition disabled:opacity-50"
              >
                {importing ? "Importing to your cart…" : "Import Combined Cart & Checkout"}
              </button>
            ) : (
              <div className="rounded-xl bg-stone-100 p-3 text-xs text-stone-600 text-center">
                Only <strong>{group.host_name}</strong> (the host) can place the final combined
                order. Add your items and let them know!
              </div>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}