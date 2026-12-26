export interface WeatherContext {
  city: string;
  temperature_c: number;
  condition: string;
  mood: "rainy" | "hot" | "cool" | "pleasant";
  advice: string;
}

export interface ContextualSuggestion {
  slot: "breakfast" | "lunch" | "evening_snack" | "dinner" | "late_night";
  label: string;
  ist_hour: number;
  city?: string;
  weather?: WeatherContext | null;
  recommended_cuisines: string[];
  quick_prompts: string[];
}

const CITY_COORDS: Record<string, { label: string; lat: number; lon: number }> = {
  bengaluru: { label: "Bengaluru", lat: 12.9716, lon: 77.5946 },
  bangalore: { label: "Bengaluru", lat: 12.9716, lon: 77.5946 },
  mumbai: { label: "Mumbai", lat: 19.076, lon: 72.8777 },
  delhi: { label: "Delhi", lat: 28.6139, lon: 77.209 },
  "new delhi": { label: "Delhi", lat: 28.6139, lon: 77.209 },
  hyderabad: { label: "Hyderabad", lat: 17.385, lon: 78.4867 },
  pune: { label: "Pune", lat: 18.5204, lon: 73.8567 },
  chennai: { label: "Chennai", lat: 13.0827, lon: 80.2707 },
};

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<string, { expiresAt: number; data: WeatherContext }>();

function describeWmoCode(code: number): { condition: string; isRainy: boolean } {
  if (code === 0) return { condition: "Clear sky", isRainy: false };
  if (code >= 1 && code <= 3) return { condition: "Partly cloudy", isRainy: false };
  if (code === 45 || code === 48) return { condition: "Misty", isRainy: false };
  if (code >= 51 && code <= 57) return { condition: "Light drizzle", isRainy: true };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    return { condition: "Rainy", isRainy: true };
  }
  if (code >= 95 && code <= 99) return { condition: "Thunderstorm", isRainy: true };
  return { condition: "Mild", isRainy: false };
}

export async function getCityWeather(city?: string): Promise<WeatherContext | null> {
  const key = (city ?? "bengaluru").trim().toLowerCase();
  const target = CITY_COORDS[key] ?? CITY_COORDS.bengaluru;

  const cached = weatherCache.get(target.label);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${target.lat}&longitude=${target.lon}` +
      `&current=temperature_2m,weather_code&timezone=Asia%2FKolkata`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const temp = json.current?.temperature_2m;
    const code = json.current?.weather_code;
    if (typeof temp !== "number" || typeof code !== "number") return null;

    const roundedTemp = Math.round(temp);
    const { condition, isRainy } = describeWmoCode(code);

    let mood: WeatherContext["mood"] = "pleasant";
    let advice = "Great weather for any craving.";
    if (isRainy) {
      mood = "rainy";
      advice = "Hot, crispy street food, warm South Indian snacks, or spicy comfort bowls hit the spot in the rain.";
    } else if (roundedTemp >= 32) {
      mood = "hot";
      advice = "Light healthy bowls, chilled desserts, or mild dishes feel best in warm weather.";
    } else if (roundedTemp <= 20) {
      mood = "cool";
      advice = "Warm, hearty curries, sizzling Chinese, or spicy comfort food fit this cool weather.";
    }

    const data: WeatherContext = {
      city: target.label,
      temperature_c: roundedTemp,
      condition,
      mood,
      advice,
    };
    weatherCache.set(target.label, { expiresAt: Date.now() + WEATHER_CACHE_TTL_MS, data });
    return data;
  } catch {
    return null;
  }
}

export function getTimeOfDaySuggestions(now = new Date()): ContextualSuggestion {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const hour = Number(hourStr);

  if (hour >= 6 && hour < 11) {
    return {
      slot: "breakfast",
      label: "Good Morning — Fresh Breakfast Picks",
      ist_hour: hour,
      recommended_cuisines: ["South Indian", "Healthy"],
      quick_prompts: [
        "Light South Indian breakfast under ₹250",
        "Something healthy and mild for morning",
        "Idli or dosa jo jaldi aa jaye",
      ],
    };
  }
  if (hour >= 11 && hour < 16) {
    return {
      slot: "lunch",
      label: "Lunchtime — Quick & Filling Meals",
      ist_hour: hour,
      recommended_cuisines: ["Biryani", "North Indian", "Healthy"],
      quick_prompts: [
        "Order something spicy under ₹300 arriving in 30 mins",
        "A light lunch bowl under ₹350",
        "Kuch tasty lunch dikhao mere budget mein",
      ],
    };
  }
  if (hour >= 16 && hour < 19) {
    return {
      slot: "evening_snack",
      label: "Chai-Time Cravings — Street Food & Sweets",
      ist_hour: hour,
      recommended_cuisines: ["Street Food", "Desserts", "Chinese"],
      quick_prompts: [
        "Crispy street food snack under ₹200",
        "A dessert under ₹150",
        "Shaam ke liye kuch chatpata aur fast",
      ],
    };
  }
  if (hour >= 19 && hour < 23) {
    return {
      slot: "dinner",
      label: "Dinner Time — Comfort & Specials",
      ist_hour: hour,
      recommended_cuisines: ["North Indian", "Biryani", "Chinese", "Seafood"],
      quick_prompts: [
        "Best rated dinner under ₹350",
        "Chinese food safe for my allergies",
        "Dinner ke liye kuch spicy under ₹300",
      ],
    };
  }
  return {
    slot: "late_night",
    label: "Late Night — Open Until 2 AM",
    ist_hour: hour,
    recommended_cuisines: ["Biryani", "South Indian", "Street Food", "Chinese"],
    quick_prompts: [
      "What's open late night right now?",
      "Quick comfort food under ₹300",
      "Raat ki bhookh — kuch fast aur tasty bhejo",
    ],
  };
}

export async function getContextualSuggestions(
  city = "Bengaluru",
  now = new Date()
): Promise<ContextualSuggestion> {
  const base = getTimeOfDaySuggestions(now);
  const weather = await getCityWeather(city);

  if (!weather) {
    return { ...base, city, weather: null };
  }

  const cuisines = new Set(base.recommended_cuisines);
  const prompts = [...base.quick_prompts];

  if (weather.mood === "rainy") {
    cuisines.add("Street Food");
    cuisines.add("Chinese");
    prompts[0] = `Rainy ${weather.city} (${weather.temperature_c}°C) — hot comfort food under ₹300`;
  } else if (weather.mood === "hot") {
    cuisines.add("Desserts");
    cuisines.add("Healthy");
    prompts[0] = `Warm ${weather.city} (${weather.temperature_c}°C) — light meal or dessert under ₹250`;
  } else if (weather.mood === "cool") {
    cuisines.add("North Indian");
    cuisines.add("Chinese");
    prompts[0] = `Cool ${weather.city} (${weather.temperature_c}°C) — warm spicy comfort food under ₹300`;
  }

  return {
    ...base,
    city: weather.city,
    weather,
    label: `${base.label} · ${weather.temperature_c}°C ${weather.condition} in ${weather.city}`,
    recommended_cuisines: Array.from(cuisines),
    quick_prompts: prompts,
  };
}