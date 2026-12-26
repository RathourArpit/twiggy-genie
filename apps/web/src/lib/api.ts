import type {
  CartSummary,
  OrderPreview,
  OrderView,
  SuggestionsResponse,
  UserProfile,
  UsualPreference,
  GroupOrderView,
} from "./types";

export const API_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
).replace(/\/+$/, "");

function extractErrorMessage(raw: unknown, status: number): string {
  if (raw && typeof raw === "object") {
    const data = raw as {
      message?: unknown;
      error?: unknown;
      issues?: Array<{ message?: unknown }>;
    };
    const issueMsg = Array.isArray(data.issues) && typeof data.issues[0]?.message === "string"
      ? data.issues[0].message
      : null;
    if (issueMsg && typeof data.message === "string") return `${data.message} (${issueMsg})`;
    if (typeof data.message === "string" && data.message.trim()) return data.message;
    if (typeof data.error === "string" && data.error.trim()) return data.error;
  }
  return `Request failed (${status})`;
}

async function req<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(extractErrorMessage(data, res.status));
  }
  return data as T;
}

export const api = {
  signup: (payload: Record<string, unknown>) =>
    req<{ token: string; user: UserProfile }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  login: (email: string, password: string) =>
    req<{ token: string; user: UserProfile }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  getProfile: (token: string) => req<{ user: UserProfile }>("/api/profile", {}, token),
  updateProfile: (token: string, payload: Record<string, unknown>) =>
    req<{ user: UserProfile }>(
      "/api/profile",
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),
  getSuggestions: (city?: string) =>
    req<SuggestionsResponse>(
      city ? `/api/suggestions?city=${encodeURIComponent(city)}` : "/api/suggestions"
    ),
  getCart: (token: string) => req<CartSummary>("/api/cart", {}, token),
  addToCart: (
    token: string,
    dish_id: string,
    quantity = 1,
    replace_cart = false,
    mode?: "add" | "set"
  ) =>
    req<CartSummary>(
      "/api/cart/items",
      {
        method: "POST",
        body: JSON.stringify({
          dish_id,
          quantity,
          replace_cart,
          ...(mode ? { mode } : {}),
        }),
      },
      token
    ),
  updateCartItem: (token: string, dishId: string, quantity: number) =>
    req<CartSummary>(
      `/api/cart/items/${encodeURIComponent(dishId)}`,
      { method: "PATCH", body: JSON.stringify({ quantity }) },
      token
    ),
  clearCart: (token: string) =>
    req<CartSummary>("/api/cart", { method: "DELETE" }, token),
  previewOrder: (token: string) =>
    req<OrderPreview>("/api/orders/preview", { method: "POST" }, token),
  placeOrder: (token: string, confirmation_id: string, confirm_high_value = false) =>
    req<OrderView>(
      "/api/orders",
      {
        method: "POST",
        body: JSON.stringify({ confirmation_id, confirm_high_value }),
      },
      token
    ),
  listOrders: (token: string) =>
    req<{ orders: OrderView[]; usuals: UsualPreference[] }>("/api/orders", {}, token),
  cancelOrder: (token: string, orderId: string, reason?: string) =>
    req<OrderView>(
      `/api/orders/${encodeURIComponent(orderId)}/cancel`,
      { method: "POST", body: JSON.stringify({ reason }) },
      token
    ),
  createGroupOrder: (token: string) =>
    req<{ code: string; share_path: string; group: GroupOrderView }>(
      "/api/group-orders",
      { method: "POST" },
      token
    ),
  getGroupOrder: (code: string) =>
    req<GroupOrderView>(`/api/group-orders/${encodeURIComponent(code)}`),
  upsertGroupOrderItem: (
    code: string,
    payload: { participant_name: string; dish_id: string; quantity: number }
  ) =>
    req<GroupOrderView>(`/api/group-orders/${encodeURIComponent(code)}/items`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  importGroupOrder: (token: string, code: string) =>
    req<{ ok: boolean; code: string; imported_dishes: number; message: string }>(
      `/api/group-orders/${encodeURIComponent(code)}/import`,
      { method: "POST" },
      token
    ),
};

function dispatchSseBlock(
  part: string,
  onEvent: (event: string, data: unknown) => void
) {
  const eventMatch = /^event:\s*(.+)$/m.exec(part);
  const dataMatch = /^data:\s*(.+)$/m.exec(part);
  if (!eventMatch || !dataMatch) return;
  try {
    onEvent(eventMatch[1].trim(), JSON.parse(dataMatch[1].trim()));
  } catch {
    // ignore malformed chunk
  }
}

export async function streamChat(params: {
  token: string;
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  onEvent: (event: string, data: unknown) => void;
}) {
  const res = await fetch(`${API_URL}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      message: params.message,
      history: params.history,
    }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(errText);
    } catch {
      parsed = null;
    }
    throw new Error(
      parsed ? extractErrorMessage(parsed, res.status) : (errText || `Chat stream error (${res.status})`)
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? "";
    for (const part of parts) dispatchSseBlock(part, params.onEvent);
  }

  // Flush trailing UTF-8 bytes and final SSE block if stream closed without trailing newline
  buffer += decoder.decode();
  if (buffer.trim()) {
    for (const part of buffer.split(/\r?\n\r?\n/)) {
      if (part.trim()) dispatchSseBlock(part, params.onEvent);
    }
  }
}
