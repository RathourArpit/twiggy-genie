import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { CITY_COORDS } from "../config.js";
import { query } from "../db/client.js";
import { hashPassword, signToken } from "../security/auth.js";
import { normalizeAllergenList, normalizeDiet } from "../security/guardrails.js";
import { CITIES, type City } from "../types.js";

const evalTokenSchema = z.object({
  diet: z.string().optional().default("veg"),
  allergens: z.preprocess((v) => (v == null ? [] : v), z.array(z.string())).default([]),
  city: z.preprocess((v) => (v == null || v === "" ? "Bengaluru" : v), z.string()).default("Bengaluru"),
  budget: z.preprocess((v) => (v == null || v === "" ? 500 : v), z.coerce.number().int().min(0).max(100000)).default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

function resolveCity(input: string): City {
  const match = CITIES.find((c) => c.toLowerCase() === input.trim().toLowerCase());
  return match ?? "Bengaluru";
}

export const evalTokenRouter = Router();

/**
 * REQUIRED CONTRACT:
 * POST /api/eval/token
 * Body: {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh isolated user with that profile and returns {"token": "..."} usable as the MCP bearer token.
 */
evalTokenRouter.post("/", async (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: "INVALID_INPUT",
      message: "Invalid eval profile payload.",
      issues: parsed.error.issues,
    });
    return;
  }

  const diet = normalizeDiet(parsed.data.diet);
  const allergens = normalizeAllergenList(parsed.data.allergens);
  const city = resolveCity(parsed.data.city);
  const coords = CITY_COORDS[city];
  const budget = parsed.data.budget;
  const userId = `eval-${crypto.randomUUID()}`;
  const email = `${userId}@eval.twiggy.local`;
  const address = parsed.data.address?.trim() || coords.sampleAddress;
  const name = parsed.data.name?.trim() || `Eval User (${diet}/${city})`;

  await query(
    `INSERT INTO users
      (id, email, password_hash, name, address, city, lat, lng, diet, allergens, default_budget, is_eval_user)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,TRUE)`,
    [
      userId,
      email,
      hashPassword(crypto.randomBytes(24).toString("hex")),
      name,
      address,
      city,
      coords.lat,
      coords.lng,
      diet,
      JSON.stringify(allergens),
      budget,
    ]
  );

  const token = signToken(userId, email);

  res.status(201).json({
    token,
    user_id: userId,
    profile: {
      diet,
      allergens,
      city,
      budget,
      address,
      lat: coords.lat,
      lng: coords.lng,
    },
  });
});
