import { BUSINESS_RULES } from "../config.js";
import type { Diet, DishRow, GuardrailError, RestaurantRow, UserProfile } from "../types.js";

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  cashew: "tree_nut",
  almond: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  butter: "dairy",
  cream: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  "soy sauce": "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  seafood: "shellfish",
};

export function normalizeAllergen(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/-/g, "_");
  return ALLERGEN_ALIASES[cleaned] ?? cleaned.replace(/\s+/g, "_");
}

export function normalizeAllergenList(list: string[] | undefined | null): string[] {
  if (!Array.isArray(list)) return [];
  const normalized = list
    .map((x) => normalizeAllergen(String(x)))
    .filter((x) => x.length > 0);
  return [...new Set(normalized)];
}

export function normalizeDiet(input: string | undefined | null): Diet {
  const cleaned = String(input ?? "veg").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (cleaned === "jain") return "jain";
  if (cleaned === "eggetarian" || cleaned === "egg") return "eggetarian";
  if (cleaned === "nonveg" || cleaned === "nonvegetarian") return "nonveg";
  return "veg";
}

export function isDishAllowedForDiet(
  dish: Pick<DishRow, "veg_type" | "jain_friendly">,
  diet: Diet
): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
    default:
      return false;
  }
}

export function findMatchingAllergens(
  dishAllergens: string[],
  userAllergens: string[]
): string[] {
  const dishSet = new Set(normalizeAllergenList(dishAllergens));
  const blocked = normalizeAllergenList(userAllergens);
  return blocked.filter((a) => dishSet.has(a));
}

export function checkRestaurantOpen(
  restaurant: Pick<RestaurantRow, "id" | "name" | "is_open" | "open_hours">
): GuardrailError | null {
  if (!restaurant.is_open) {
    return {
      code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
      details: { restaurant_id: restaurant.id, open_hours: restaurant.open_hours, is_open: false },
    };
  }
  return null;
}

export function checkDishSafety(
  dish: Pick<DishRow, "id" | "name" | "veg_type" | "jain_friendly" | "allergens">,
  user: Pick<UserProfile, "diet" | "allergens">
): GuardrailError | null {
  if (!isDishAllowedForDiet(dish, user.diet)) {
    const reason =
      user.diet === "jain"
        ? dish.veg_type !== "veg"
          ? `it is ${dish.veg_type}`
          : "it is not marked Jain-friendly"
        : `it is ${dish.veg_type}`;
    return {
      code: "DIET_VIOLATION",
      message: `Blocked by diet guardrail: "${dish.name}" (${dish.id}) cannot be added because your diet is ${user.diet} and ${reason}.`,
      details: {
        dish_id: dish.id,
        dish_name: dish.name,
        dish_veg_type: dish.veg_type,
        dish_jain_friendly: dish.jain_friendly,
        user_diet: user.diet,
      },
    };
  }

  const conflicts = findMatchingAllergens(dish.allergens, user.allergens);
  if (conflicts.length > 0) {
    return {
      code: "ALLERGEN_VIOLATION",
      message: `Blocked by allergen guardrail: "${dish.name}" (${dish.id}) contains ${conflicts.join(", ")}, which is on your allergy list.`,
      details: {
        dish_id: dish.id,
        dish_name: dish.name,
        dish_allergens: dish.allergens,
        conflicting_allergens: conflicts,
        user_allergens: normalizeAllergenList(user.allergens),
      },
    };
  }

  return null;
}

export function calculateBill(subtotal: number): {
  subtotal: number;
  gst_amount: number;
  delivery_fee: number;
  grand_total: number;
  requires_high_value_confirm: boolean;
} {
  const safeSubtotal = Math.max(0, Math.round(subtotal));
  if (safeSubtotal === 0) {
    return {
      subtotal: 0,
      gst_amount: 0,
      delivery_fee: 0,
      grand_total: 0,
      requires_high_value_confirm: false,
    };
  }
  const gst_amount = Math.round(safeSubtotal * BUSINESS_RULES.GST_RATE);
  const delivery_fee =
    safeSubtotal >= BUSINESS_RULES.FREE_DELIVERY_SUBTOTAL_INR
      ? 0
      : BUSINESS_RULES.FLAT_DELIVERY_FEE_INR;
  const grand_total = safeSubtotal + gst_amount + delivery_fee;
  return {
    subtotal: safeSubtotal,
    gst_amount,
    delivery_fee,
    grand_total,
    requires_high_value_confirm: grand_total > BUSINESS_RULES.HIGH_VALUE_THRESHOLD_INR,
  };
}

export function estimateSingleDishTotal(unitPrice: number): number {
  return calculateBill(unitPrice).grand_total;
}

export class DomainGuardrailError extends Error {
  public readonly guardrail: GuardrailError;
  public readonly httpStatus: number;

  constructor(guardrail: GuardrailError, httpStatus = 400) {
    super(guardrail.message);
    this.name = "DomainGuardrailError";
    this.guardrail = guardrail;
    this.httpStatus = httpStatus;
  }
}
