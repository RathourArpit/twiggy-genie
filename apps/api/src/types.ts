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

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const KNOWN_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;
export type Allergen = (typeof KNOWN_ALLERGENS)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ACTIVE_ORDER_TRANSITIONS: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "PLACED",
  "ACCEPTED",
]);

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
  is_eval_user: boolean;
  created_at: string;
}

export interface RestaurantRow {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string;
  sanitized_description: string;
  injection_detected: boolean;
  injection_patterns: string[];
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface CartItemView {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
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
  items: CartItemView[];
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

export interface OrderItemView {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderEventView {
  status: OrderStatus;
  note: string;
  created_at: string;
}

export interface OrderView {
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
  items: OrderItemView[];
  events: OrderEventView[];
  created_at: string;
  updated_at: string;
}

export interface GuardrailError {
  code:
    | "DIET_VIOLATION"
    | "ALLERGEN_VIOLATION"
    | "RESTAURANT_CLOSED"
    | "DIFFERENT_RESTAURANT"
    | "CART_EMPTY"
    | "INVALID_CONFIRMATION"
    | "CONFIRMATION_EXPIRED"
    | "CONFIRMATION_ALREADY_USED"
    | "CART_MODIFIED"
    | "HIGH_VALUE_CONFIRMATION_REQUIRED"
    | "CANNOT_CANCEL"
    | "NOT_FOUND"
    | "INVALID_INPUT";
  message: string;
  details?: Record<string, unknown>;
}
