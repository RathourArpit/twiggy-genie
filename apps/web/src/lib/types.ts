export const MAX_ITEM_QUANTITY = 50;

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;
export type City = (typeof CITIES)[number];

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

export const ORDER_STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
export type OrderStatus = (typeof ORDER_STEPS)[number] | "CANCELLED";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_city: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  gst_amount: number;
  delivery_fee: number;
  grand_total: number;
  estimated_eta_minutes: number | null;
  distance_km: number | null;
  travel_minutes: number | null;
  exceeds_profile_budget: boolean;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  cart_hash: string;
  updated_at: string;
}

export interface OrderPreview {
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

export interface OrderView {
  id: string;
  user_id?: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  gst_amount: number;
  delivery_fee: number;
  grand_total: number;
  eta_minutes: number;
  delivery_address: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    veg_type: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  events: Array<{ status: OrderStatus; note: string; created_at: string }>;
  created_at: string;
  updated_at: string;
}

export interface UsualPreference {
  restaurant_id: string;
  restaurant_name: string;
  dish_id: string;
  dish_name: string;
  order_count: number;
  last_ordered_at: string;
}

export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: "pending" | "ok" | "error";
  latency_ms?: number;
  result_preview?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  traces?: ToolTrace[];
  preview?: OrderPreview | null;
  meta?: {
    tool_calls: number;
    total_latency_ms: number;
    total_tokens: number;
    estimated_cost_usd: number;
    model: string;
  };
}

export interface SuggestionsResponse {
  slot: string;
  label: string;
  ist_hour: number;
  city?: string;
  weather?: {
    city: string;
    temperature_c: number;
    condition: string;
    mood: "rainy" | "hot" | "cool" | "pleasant";
    advice: string;
  } | null;
  recommended_cuisines: string[];
  quick_prompts: string[];
}

export interface GroupOrderItemView {
  id: number;
  participant_name: string;
  dish_id: string;
  dish_name: string;
  veg_type: string;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface GroupMenuDish {
  id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface GroupOrderView {
  code: string;
  host_user_id: string;
  host_name: string;
  host_diet: string;
  host_allergens: string[];
  restaurant_id: string;
  restaurant_name: string;
  restaurant_city: string;
  restaurant_cuisine: string;
  restaurant_rating: number;
  restaurant_is_open: boolean;
  status: "OPEN" | "LOCKED" | "ORDERED";
  created_at: string;
  items: GroupOrderItemView[];
  participants: Array<{ name: string; item_count: number; subtotal: number }>;
  subtotal: number;
  gst_amount: number;
  delivery_fee: number;
  grand_total: number;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  menu: GroupMenuDish[];
}