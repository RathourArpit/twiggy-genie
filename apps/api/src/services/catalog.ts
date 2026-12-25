import { query } from "../db/client.js";
import {
  estimateSingleDishTotal,
  findMatchingAllergens,
  isDishAllowedForDiet,
  normalizeAllergenList,
} from "../security/guardrails.js";
import { sanitizeCatalogText, wrapUntrustedText } from "../security/sanitizer.js";
import type { DishRow, RestaurantRow, UserProfile } from "../types.js";
import { computeDeliveryEta, isWithinOpenHoursIST } from "./eta.js";

export interface RestaurantSearchParams {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice_level?: number;
  max_spice_level?: number;
  open_only?: boolean;
  respect_user_diet?: boolean;
  respect_user_allergens?: boolean;
  limit?: number;
}

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  description_wrapped: string;
  injection_detected: boolean;
  rating: number;
  open_hours: string;
  within_hours_now: boolean;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  min_eta_minutes: number;
  matching_dish_count: number;
  sample_matching_dishes: Array<{
    id: string;
    name: string;
    price: number;
    estimated_total: number;
    spice_level: number;
    veg_type: string;
    jain_friendly: boolean;
    eta_minutes: number;
  }>;
}

export async function searchRestaurants(
  user: UserProfile,
  params: RestaurantSearchParams = {}
): Promise<RestaurantSearchResult[]> {
  const respectDiet = params.respect_user_diet !== false;
  const respectAllergens = params.respect_user_allergens !== false;
  const limit = Math.min(Math.max(params.limit ?? 15, 1), 50);

  const cityFilter =
    params.city && params.city.trim().toLowerCase() === "all"
      ? null
      : (params.city?.trim() || user.city);

  const restClauses: string[] = [];
  const restValues: unknown[] = [];

  if (cityFilter) {
    restValues.push(cityFilter.toLowerCase());
    restClauses.push(`LOWER(r.city) = $${restValues.length}`);
  }
  if (params.cuisine) {
    restValues.push(`%${params.cuisine.trim().toLowerCase()}%`);
    restClauses.push(`LOWER(r.cuisine) LIKE $${restValues.length}`);
  }
  if (params.min_rating !== undefined) {
    restValues.push(params.min_rating);
    restClauses.push(`r.rating >= $${restValues.length}`);
  }
  if (params.open_only) {
    restClauses.push(`r.is_open = TRUE`);
  }

  const whereSql = restClauses.length ? `WHERE ${restClauses.join(" AND ")}` : "";
  const restRes = await query<RestaurantRow>(
    `SELECT * FROM restaurants r ${whereSql} ORDER BY r.is_open DESC, r.rating DESC`,
    restValues
  );

  if (restRes.rows.length === 0) return [];

  const restIds = restRes.rows.map((r) => r.id);
  const dishRes = await query<DishRow>(
    `SELECT * FROM dishes WHERE restaurant_id = ANY($1::text[])`,
    [restIds]
  );

  const dishesByRest = new Map<string, DishRow[]>();
  for (const d of dishRes.rows) {
    const arr = dishesByRest.get(d.restaurant_id) ?? [];
    arr.push(d);
    dishesByRest.set(d.restaurant_id, arr);
  }

  const searchTokens = params.query
    ? params.query
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    : [];

  const results: RestaurantSearchResult[] = [];

  for (const r of restRes.rows) {
    const restText = `${r.name} ${r.cuisine} ${r.city} ${r.id}`.toLowerCase();
    const restDishes = dishesByRest.get(r.id) ?? [];

    const restMatchesQuery =
      searchTokens.length === 0 ||
      searchTokens.every((tok) => restText.includes(tok));

    const matchingDishes = restDishes.filter((d) => {
      if (params.veg_only && d.veg_type !== "veg") return false;
      if (params.jain_only && !(d.veg_type === "veg" && d.jain_friendly)) return false;
      if (respectDiet && !isDishAllowedForDiet(d, user.diet)) return false;
      if (respectAllergens && findMatchingAllergens(d.allergens, user.allergens).length > 0) {
        return false;
      }
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice_level !== undefined && d.spice_level < params.min_spice_level) {
        return false;
      }
      if (params.max_spice_level !== undefined && d.spice_level > params.max_spice_level) {
        return false;
      }

      const etaInfo = computeDeliveryEta(d.prep_minutes, user.lat, user.lng, r.lat, r.lng);
      if (params.max_eta_minutes !== undefined && etaInfo.eta_minutes > params.max_eta_minutes) {
        return false;
      }

      if (searchTokens.length > 0 && !restMatchesQuery) {
        const combined = `${restText} ${d.name.toLowerCase()}`;
        if (!searchTokens.every((tok) => combined.includes(tok))) return false;
      }
      return true;
    });

    const hasDishSpecificFilter =
      params.veg_only === true ||
      params.jain_only === true ||
      params.max_price !== undefined ||
      params.max_eta_minutes !== undefined ||
      params.min_spice_level !== undefined ||
      params.max_spice_level !== undefined;

    if (searchTokens.length > 0 && !restMatchesQuery && matchingDishes.length === 0) {
      continue;
    }
    if (hasDishSpecificFilter && matchingDishes.length === 0) {
      continue;
    }
    if (matchingDishes.length === 0 && respectDiet && respectAllergens && !restMatchesQuery) {
      continue;
    }

    const travelCalc = computeDeliveryEta(0, user.lat, user.lng, r.lat, r.lng);
    const minPrep = matchingDishes.length
      ? Math.min(...matchingDishes.map((d) => d.prep_minutes))
      : restDishes.length
      ? Math.min(...restDishes.map((d) => d.prep_minutes))
      : 15;

    const scan = r.sanitized_description
      ? {
          sanitized: r.sanitized_description,
          injectionDetected: r.injection_detected,
        }
      : (() => {
          const s = sanitizeCatalogText(r.description);
          return { sanitized: s.sanitized, injectionDetected: s.injectionDetected };
        })();

    const topSampleDishes = [...matchingDishes]
      .sort((a, b) => b.rating - a.rating || a.price - b.price)
      .slice(0, 3)
      .map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        estimated_total: estimateSingleDishTotal(d.price),
        spice_level: d.spice_level,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        eta_minutes: computeDeliveryEta(d.prep_minutes, user.lat, user.lng, r.lat, r.lng).eta_minutes,
      }));

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: scan.sanitized,
      description_wrapped: wrapUntrustedText(scan.sanitized),
      injection_detected: scan.injectionDetected,
      rating: Math.round(Number(r.rating) * 10) / 10,
      open_hours: r.open_hours,
      within_hours_now: isWithinOpenHoursIST(r.open_hours),
      is_open: r.is_open,
      price_band: r.price_band,
      distance_km: travelCalc.distance_km,
      travel_minutes: travelCalc.travel_minutes,
      min_eta_minutes: minPrep + travelCalc.travel_minutes,
      matching_dish_count: matchingDishes.length,
      sample_matching_dishes: topSampleDishes,
    });
  }

  // Sort: open first, then matching dish availability, rating, then ETA
  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if ((a.matching_dish_count > 0) !== (b.matching_dish_count > 0)) {
      return a.matching_dish_count > 0 ? -1 : 1;
    }
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.min_eta_minutes - b.min_eta_minutes;
  });

  return results.slice(0, limit);
}

export interface GetMenuParams {
  restaurant_id: string;
  query?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_spice_level?: number;
  max_spice_level?: number;
  max_eta_minutes?: number;
  include_unsafe?: boolean;
}

export async function getRestaurantMenu(user: UserProfile, params: GetMenuParams) {
  const restRes = await query<RestaurantRow>(
    `SELECT * FROM restaurants WHERE UPPER(id) = UPPER($1)`,
    [params.restaurant_id.trim()]
  );
  const r = restRes.rows[0];
  if (!r) return null;

  const dishRes = await query<DishRow>(
    `SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC, price ASC`,
    [r.id]
  );

  const q = params.query?.trim().toLowerCase();
  const includeUnsafe = params.include_unsafe === true;
  const normalizedUserAllergens = normalizeAllergenList(user.allergens);

  const dishes = dishRes.rows
    .map((d) => {
      const dietOk = isDishAllowedForDiet(d, user.diet);
      const conflicts = findMatchingAllergens(d.allergens, normalizedUserAllergens);
      const safeForUser = dietOk && conflicts.length === 0;
      const eta = computeDeliveryEta(d.prep_minutes, user.lat, user.lng, r.lat, r.lng);
      return {
        id: d.id,
        restaurant_id: d.restaurant_id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: Array.isArray(d.allergens) ? d.allergens : [],
        price: d.price,
        estimated_total_with_fees: estimateSingleDishTotal(d.price),
        prep_minutes: d.prep_minutes,
        eta_minutes: eta.eta_minutes,
        rating: Math.round(Number(d.rating) * 10) / 10,
        safe_for_user: safeForUser,
        diet_ok: dietOk,
        conflicting_allergens: conflicts,
      };
    })
    .filter((d) => {
      if (!includeUnsafe && !d.safe_for_user) return false;
      if (q && !d.name.toLowerCase().includes(q)) return false;
      if (params.veg_only && d.veg_type !== "veg") return false;
      if (params.jain_only && !(d.veg_type === "veg" && d.jain_friendly)) return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice_level !== undefined && d.spice_level < params.min_spice_level) {
        return false;
      }
      if (params.max_spice_level !== undefined && d.spice_level > params.max_spice_level) {
        return false;
      }
      if (params.max_eta_minutes !== undefined && d.eta_minutes > params.max_eta_minutes) {
        return false;
      }
      return true;
    });

  const travelInfo = computeDeliveryEta(0, user.lat, user.lng, r.lat, r.lng);

  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.sanitized_description,
      description_wrapped: wrapUntrustedText(r.sanitized_description),
      injection_detected: r.injection_detected,
      rating: Math.round(Number(r.rating) * 10) / 10,
      open_hours: r.open_hours,
      within_hours_now: isWithinOpenHoursIST(r.open_hours),
      is_open: r.is_open,
      price_band: r.price_band,
      distance_km: travelInfo.distance_km,
      travel_minutes: travelInfo.travel_minutes,
    },
    user_constraints_applied: {
      diet: user.diet,
      blocked_allergens: normalizedUserAllergens,
      include_unsafe: includeUnsafe,
    },
    total_menu_dishes: dishRes.rows.length,
    returned_dishes: dishes.length,
    dishes,
  };
}
