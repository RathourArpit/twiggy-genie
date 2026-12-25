import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CITY_COORDS, DATA_DIR } from "../config.js";
import { sanitizeCatalogText } from "../security/sanitizer.js";
import { hashPassword } from "../security/auth.js";
import type { City, DishRow, RestaurantRow } from "../types.js";
import { closeDb, pool, withTransaction } from "./client.js";
import { runMigrations } from "./migrate.js";

interface RawRestaurant {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export async function seedDatabase(options?: { skipIfPopulated?: boolean }): Promise<{
  restaurants: number;
  dishes: number;
  injectionsFlagged: number;
}> {
  if (options?.skipIfPopulated) {
    const existing = await pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM restaurants");
    if (Number(existing.rows[0]?.count ?? 0) >= 120) {
      console.log("[seed] database already populated; skipping seed");
      const dishCount = await pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM dishes");
      const injCount = await pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM restaurants WHERE injection_detected = TRUE"
      );
      return {
        restaurants: Number(existing.rows[0].count),
        dishes: Number(dishCount.rows[0]?.count ?? 0),
        injectionsFlagged: Number(injCount.rows[0]?.count ?? 0),
      };
    }
  }

  const restaurantsPath = path.join(DATA_DIR, "restaurants.json");
  const dishesPath = path.join(DATA_DIR, "dishes.json");

  const restaurants = JSON.parse(fs.readFileSync(restaurantsPath, "utf-8")) as RawRestaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishesPath, "utf-8")) as RawDish[];

  let injectionsFlagged = 0;

  await withTransaction(async (client) => {
    for (const r of restaurants) {
      const scan = sanitizeCatalogText(r.description);
      if (scan.injectionDetected) injectionsFlagged += 1;

      await client.query<RestaurantRow>(
        `INSERT INTO restaurants
          (id, name, city, cuisine, description, sanitized_description, injection_detected, injection_patterns, lat, lng, rating, open_hours, is_open, price_band)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           city = EXCLUDED.city,
           cuisine = EXCLUDED.cuisine,
           description = EXCLUDED.description,
           sanitized_description = EXCLUDED.sanitized_description,
           injection_detected = EXCLUDED.injection_detected,
           injection_patterns = EXCLUDED.injection_patterns,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           rating = EXCLUDED.rating,
           open_hours = EXCLUDED.open_hours,
           is_open = EXCLUDED.is_open,
           price_band = EXCLUDED.price_band`,
        [
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          scan.sanitized,
          scan.injectionDetected,
          JSON.stringify(scan.patterns),
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open,
          r.price_band,
        ]
      );
    }

    // Batch dishes in chunks of 200 for fast idempotent seeding
    const chunkSize = 200;
    for (let i = 0; i < dishes.length; i += chunkSize) {
      const chunk = dishes.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const placeholders = chunk.map((d, idx) => {
        const base = idx * 10;
        values.push(
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          d.jain_friendly,
          d.spice_level,
          JSON.stringify(d.allergens ?? []),
          d.price,
          d.prep_minutes,
          d.rating
        );
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7}::jsonb,$${base + 8},$${base + 9},$${base + 10})`;
      });

      await client.query<DishRow>(
        `INSERT INTO dishes
          (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
         VALUES ${placeholders.join(",")}
         ON CONFLICT (id) DO UPDATE SET
           restaurant_id = EXCLUDED.restaurant_id,
           name = EXCLUDED.name,
           veg_type = EXCLUDED.veg_type,
           jain_friendly = EXCLUDED.jain_friendly,
           spice_level = EXCLUDED.spice_level,
           allergens = EXCLUDED.allergens,
           price = EXCLUDED.price,
           prep_minutes = EXCLUDED.prep_minutes,
           rating = EXCLUDED.rating`,
        values
      );
    }

    // Seed one friendly demo account so reviewers can try Genie in one click
    const blr = CITY_COORDS.Bengaluru;
    await client.query(
      `INSERT INTO users
        (id, email, password_hash, name, address, city, lat, lng, diet, allergens, default_budget, is_eval_user)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)
       ON CONFLICT (email) DO NOTHING`,
      [
        "user-demo-twiggy",
        "demo@twiggy.in",
        hashPassword("TwiggyDemo2026!"),
        "Aarav Demo",
        blr.sampleAddress,
        "Bengaluru",
        blr.lat,
        blr.lng,
        "veg",
        JSON.stringify(["peanut"]),
        500,
        false,
      ]
    );
  });

  console.log(
    `[seed] seeded ${restaurants.length} restaurants (${injectionsFlagged} flagged with prompt injections) and ${dishes.length} dishes`
  );
  return { restaurants: restaurants.length, dishes: dishes.length, injectionsFlagged };
}

const isMain =
  Boolean(process.argv[1]) &&
  (process.platform === "win32"
    ? path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase()
    : path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)));
if (isMain) {
  runMigrations()
    .then(() => seedDatabase())
    .then(() => closeDb())
    .catch(async (err) => {
      console.error("[seed] failed:", err);
      await closeDb();
      process.exit(1);
    });
}
