"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LogOut, MapPin, ShieldCheck, Sparkles, UserCog } from "lucide-react";
import { AuthModal } from "@/components/AuthModal";
import { CartPanel } from "@/components/CartPanel";
import { ChatPanel } from "@/components/ChatPanel";
import { OrdersPanel } from "@/components/OrdersPanel";
import { ProfileDrawer } from "@/components/ProfileDrawer";
import { API_URL, api, streamChat } from "@/lib/api";
import type {
  CartSummary,
  ChatMessage,
  OrderPreview,
  OrderView,
  SuggestionsResponse,
  ToolTrace,
  UserProfile,
  UsualPreference,
} from "@/lib/types";

export default function HomePage() {
  const [groupShareUrl, setGroupShareUrl] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [usuals, setUsuals] = useState<UsualPreference[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionsResponse | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [confirmedIds, setConfirmedIds] = useState<Record<string, boolean>>({});
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [busyCart, setBusyCart] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [toast, setToast] = useState<string>("");

  const sseSources = useRef(new Map<string, EventSource>());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const msgSeqRef = useRef(0);
  const announcedOrderEventsRef = useRef(new Set<string>());

  const nextId = (prefix: string) => `${prefix}-${Date.now()}-${++msgSeqRef.current}`;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 3500);
  }, []);

  const refreshState = useCallback(async (tok: string) => {
    const [c, o] = await Promise.all([api.getCart(tok), api.listOrders(tok)]);
    setCart(c);
    setOrders(o.orders);
    setUsuals(o.usuals);
  }, []);

  useEffect(() => {
    api.getSuggestions().then(setSuggestions).catch(() => {});
    const saved = typeof window !== "undefined" ? localStorage.getItem("twiggy_token") : null;
    if (saved) {
      api
        .getProfile(saved)
        .then((res) => {
          setToken(saved);
          setUser(res.user);
          return refreshState(saved);
        })
        .catch(() => localStorage.removeItem("twiggy_token"));
    }
  }, [refreshState]);

  useEffect(() => {
    if (!user?.city) return;
    api.getSuggestions(user.city).then(setSuggestions).catch(() => {});
  }, [user?.city]);

  useEffect(() => {
  if (!token || typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  const imported = params.get("importedGroup");
  if (!imported) return;
  window.history.replaceState({}, "", "/");
  refreshState(token)
    .then(() => showToast(`Combined group order ${imported} imported! Click "Preview & Confirm Order" to place it.`))
    .catch(() => {});
}, [token, refreshState, showToast]);

  // G3: Subscribe to SSE status streams for active orders and close streams when terminal/removed
  useEffect(() => {
    if (!token) {
      sseSources.current.forEach((es) => es.close());
      sseSources.current.clear();
      return;
    }

    const activeIds = new Set<string>();
    for (const order of orders) {
      const terminal = order.status === "DELIVERED" || order.status === "CANCELLED";
      if (terminal) continue;
      activeIds.add(order.id);
      if (sseSources.current.has(order.id)) continue;

      const es = new EventSource(
        `${API_URL}/api/orders/${encodeURIComponent(order.id)}/stream?token=${encodeURIComponent(token)}`
      );
      es.addEventListener("snapshot", (evt) => {
        try {
          const snap = JSON.parse((evt as MessageEvent).data) as OrderView;
          setOrders((prev) => prev.map((o) => (o.id === snap.id ? snap : o)));
          if (snap.status === "DELIVERED" || snap.status === "CANCELLED") {
            es.close();
            sseSources.current.delete(order.id);
          }
        } catch {
          // ignore parse errors
        }
      });
      es.addEventListener("status", (evt) => {
        try {
          const payload = JSON.parse((evt as MessageEvent).data) as {
            order_id: string;
            status: OrderView["status"];
            note: string;
            created_at: string;
          };
          setOrders((prev) =>
            prev.map((o) => {
              if (o.id !== payload.order_id) return o;
              const duplicate = o.events.some(
                (e) => e.status === payload.status && e.created_at === payload.created_at
              );
              return {
                ...o,
                status: payload.status,
                events: duplicate
                  ? o.events
                  : [
                      ...o.events,
                      {
                        status: payload.status,
                        note: payload.note,
                        created_at: payload.created_at,
                      },
                    ],
              };
            })
          );
          const eventKey = `${payload.order_id}:${payload.status}`;
          if (!announcedOrderEventsRef.current.has(eventKey)) {
            announcedOrderEventsRef.current.add(eventKey);
            const statusLabel = payload.status.replace(/_/g, " ");
            setMessages((prev) => [
              ...prev,
              {
                id: `live-${payload.order_id}-${payload.status}-${++msgSeqRef.current}`,
                role: "assistant",
                content: `Live order update (${payload.order_id} · ${order.restaurant_name}): ${statusLabel} — ${payload.note}`,
              },
            ]);
          }
          if (payload.status === "DELIVERED" || payload.status === "CANCELLED") {
            es.close();
            sseSources.current.delete(order.id);
          }
        } catch {
          // ignore parse errors
        }
      });
      sseSources.current.set(order.id, es);
    }

    for (const [id, es] of sseSources.current.entries()) {
      if (!activeIds.has(id)) {
        es.close();
        sseSources.current.delete(id);
      }
    }
  }, [orders, token]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      sseSources.current.forEach((es) => es.close());
      sseSources.current.clear();
    };
  }, []);

  const handleAuth = (tok: string, profile: UserProfile) => {
    localStorage.setItem("twiggy_token", tok);
    setToken(tok);
    setUser(profile);
    void refreshState(tok).catch((err) =>
      showToast(err instanceof Error ? err.message : "Failed to load account state")
    );
  };

  const handleLogout = () => {
    localStorage.removeItem("twiggy_token");
    sseSources.current.forEach((es) => es.close());
    sseSources.current.clear();
    announcedOrderEventsRef.current.clear();
    setToken(null);
    setUser(null);
    setMessages([]);
    setConfirmedIds({});
    setConfirmingId(null);
    setProfileOpen(false);
    setCart(null);
    setOrders([]);
    setUsuals([]);
  };

  const handleSend = async (text: string) => {
    if (!token || streaming) return;
    // Include preview confirmation_id in history so typing "yes, place it" works seamlessly on Turn 2
    const history = messages
      .filter((m) => m.content.trim().length > 0)
      .map((m) => ({
        role: m.role,
        content:
          m.role === "assistant" && m.preview && !m.content.includes(m.preview.confirmation_id)
            ? `${m.content}\n[Preview Confirmation ID: ${m.preview.confirmation_id}]`
            : m.content,
      }));
    const userMsg: ChatMessage = { id: nextId("u"), role: "user", content: text };
    const assistantId = nextId("a");
    const assistantMsg: ChatMessage = { id: assistantId, role: "assistant", content: "", traces: [] };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setStreaming(true);

    try {
      await streamChat({
        token,
        message: text,
        history,
        onEvent: (event, data) => {
          const d = data as Record<string, unknown>;
          if (event === "token" && typeof d.text === "string") {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + d.text } : m))
            );
          }
          if (event === "tool_call") {
            const tc: ToolTrace = {
              id: String(d.id),
              name: String(d.name),
              args: (d.args as Record<string, unknown>) ?? {},
              status: "pending",
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, traces: [...(m.traces ?? []), tc] } : m
              )
            );
          }
          if (event === "tool_result") {
            const tr: ToolTrace = {
              id: String(d.id),
              name: String(d.name),
              args: (d.args as Record<string, unknown>) ?? {},
              status: d.status === "error" ? "error" : "ok",
              latency_ms: typeof d.latency_ms === "number" ? d.latency_ms : undefined,
              result_preview: typeof d.result_preview === "string" ? d.result_preview : undefined,
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      traces: (m.traces ?? []).map((t) => (t.id === tr.id ? tr : t)),
                    }
                  : m
              )
            );
            // If user confirmed via chat ("yes, place it"), mark the preview card button as confirmed too
            if (
              tr.name === "place_order" &&
              tr.status === "ok" &&
              typeof tr.args.confirmation_id === "string"
            ) {
              const cid = tr.args.confirmation_id;
              setConfirmedIds((prev) => ({ ...prev, [cid]: true }));
            }
          }
          if (event === "preview") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, preview: d as unknown as OrderPreview } : m
              )
            );
          }
          if (event === "cart") {
            setCart(d as unknown as CartSummary);
          }
          if (event === "meta") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, meta: d as unknown as ChatMessage["meta"] } : m
              )
            );
          }
          if (event === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: m.content || `Error: ${String(d.message ?? "Unknown error")}` }
                  : m
              )
            );
          }
        },
      });
      await refreshState(token);
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: `Error: ${err instanceof Error ? err.message : "Failed to reach Genie"}` }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleQtyChange = async (dishId: string, qty: number) => {
    if (!token) return;
    setBusyCart(true);
    try {
      setCart(await api.updateCartItem(token, dishId, qty));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update cart");
    } finally {
      setBusyCart(false);
    }
  };

  const handleClearCart = async () => {
    if (!token) return;
    setBusyCart(true);
    try {
      setCart(await api.clearCart(token));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to clear cart");
    } finally {
      setBusyCart(false);
    }
  };

  const handlePreviewCheckout = async () => {
    if (!token) return;
    setBusyCart(true);
    try {
      const preview = await api.previewOrder(token);
      setMessages((prev) => [
        ...prev,
        {
          id: nextId("p"),
          role: "assistant",
          content: `Here is your locked order preview from ${preview.restaurant_name} (₹${preview.grand_total}, ETA ~${preview.eta_minutes} min). Confirm below to place it.`,
          preview,
        },
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setBusyCart(false);
    }
  };

  const handleStartGroupOrder = useCallback(async () => {
    if (!token) return;
    setBusyCart(true);
    try {
      const res = await api.createGroupOrder(token);
      const fullUrl = `${window.location.origin}${res.share_path}`;
      setGroupShareUrl(fullUrl);
      await navigator.clipboard?.writeText(fullUrl).catch(() => {});
      showToast(`Group order ${res.code} created & link copied!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create group order.");
    } finally {
      setBusyCart(false);
    }
  }, [token, showToast]);

  const handleConfirmPreview = async (preview: OrderPreview, confirmHighValue: boolean) => {
    if (!token || confirmingId === preview.confirmation_id || confirmedIds[preview.confirmation_id]) {
      return;
    }
    setConfirmingId(preview.confirmation_id);
    try {
      const order = await api.placeOrder(
        token,
        preview.confirmation_id,
        preview.requires_high_value_confirm ? confirmHighValue : false
      );
      setConfirmedIds((prev) => ({ ...prev, [preview.confirmation_id]: true }));
      showToast(`Order ${order.id} placed!`);
      setMessages((prev) => [
        ...prev,
        {
          id: nextId("ord"),
          role: "assistant",
          content: `Order ${order.id} placed at ${order.restaurant_name} for ₹${order.grand_total}! Tracking live updates in the Orders panel.`,
        },
      ]);
      await refreshState(token);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not place order");
    } finally {
      setConfirmingId((cur) => (cur === preview.confirmation_id ? null : cur));
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!token) return;
    try {
      await api.cancelOrder(token, orderId);
      showToast(`Order ${orderId} cancelled.`);
      await refreshState(token);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Cancel failed");
    }
  };

  const handleReorder = async (dishId: string, dishName: string) => {
    if (!token) return;
    try {
      setCart(await api.addToCart(token, dishId, 1, false));
      showToast(`Added ${dishName} to cart.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add usual dish");
    }
  };

  const handleSaveProfile = async (patch: Record<string, unknown>) => {
    if (!token) return;
    const res = await api.updateProfile(token, patch);
    setUser(res.user);
    showToast("Profile updated.");
    await refreshState(token);
  };

  const handleCloseProfile = useCallback(() => setProfileOpen(false), []);

  if (!token || !user) {
    return <AuthModal onAuth={handleAuth} />;
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-stone-200 bg-white px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-twiggy-600 text-white flex items-center justify-center shrink-0">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-sm text-stone-900 leading-tight">Twiggy Genie</div>
            <div className="flex items-center gap-2 text-[11px] text-stone-500 truncate">
              <span className="flex items-center gap-0.5"><MapPin className="h-3 w-3" /> {user.city}</span>
              <span className="flex items-center gap-0.5 text-emerald-700 font-medium">
                <ShieldCheck className="h-3 w-3" /> {user.diet}
                {user.allergens.length > 0 ? ` · no ${user.allergens.join(", ")}` : ""}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            <UserCog className="h-3.5 w-3.5" /> Profile
          </button>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Log out"
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs text-stone-500 hover:text-rose-600"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 rounded-xl bg-stone-900 text-white px-4 py-2 text-xs shadow-lg">
          {toast}
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 lg:h-[calc(100vh-57px)] min-h-[calc(100vh-57px)]">
        <div className="lg:col-span-8 h-[70vh] lg:h-full min-h-[500px]">
          <ChatPanel
            messages={messages}
            streaming={streaming}
            suggestions={suggestions}
            confirmedIds={confirmedIds}
            confirmingId={confirmingId}
            onSend={handleSend}
            onConfirmPreview={handleConfirmPreview}
          />
        </div>
        <aside className="lg:col-span-4 space-y-4 lg:overflow-y-auto pr-1">
          <CartPanel
            cart={cart}
            busy={busyCart}
            onQtyChange={handleQtyChange}
            onClear={handleClearCart}
            onPreviewCheckout={handlePreviewCheckout}
            onStartGroupOrder={handleStartGroupOrder}
          />
          {groupShareUrl && (
            <div className="rounded-2xl border border-twiggy-200 bg-twiggy-50/70 p-3 space-y-2 text-xs">
              <div className="font-semibold text-twiggy-900">Group Order Link Ready</div>
              <div className="truncate font-mono text-[11px] text-stone-600 bg-white rounded-lg border border-stone-200 px-2 py-1">
                {groupShareUrl}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(groupShareUrl).catch(() => {});
                    showToast("Group link copied!");
                  }}
                  className="flex-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 py-1.5 font-medium text-stone-700"
                >
                  Copy Link
                </button>
                <a
                  href={groupShareUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 text-center rounded-lg bg-twiggy-600 hover:bg-twiggy-700 text-white py-1.5 font-medium"
                >
                  Open Group Room
                </a>
              </div>
            </div>
          )}
          <OrdersPanel
            orders={orders}
            usuals={usuals}
            onCancel={handleCancelOrder}
            onReorder={handleReorder}
          />
        </aside>
      </main>

      {profileOpen && (
        <ProfileDrawer
          user={user}
          onClose={handleCloseProfile}
          onSave={handleSaveProfile}
        />
      )}
    </div>
  );
}
