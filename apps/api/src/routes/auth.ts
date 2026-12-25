import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { CITY_COORDS } from "../config.js";
import { query } from "../db/client.js";
import {
  getUserById,
  hashPassword,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from "../security/auth.js";
import { normalizeAllergenList, normalizeDiet } from "../security/guardrails.js";
import { CITIES, type City } from "../types.js";

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6, "Password must be at least 6 characters."),
  name: z.string().min(1).max(80),
  city: z.enum(CITIES).default("Bengaluru"),
  address: z.string().min(4).max(240).optional(),
  diet: z.string().default("veg"),
  allergens: z.array(z.string()).default([]),
  default_budget: z.coerce.number().int().min(50).max(50000).default(500),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const updateProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.enum(CITIES).optional(),
  address: z.string().min(4).max(240).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.coerce.number().int().min(50).max(50000).optional(),
});

export const authRouter = Router();

authRouter.post("/auth/signup", async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INPUT", message: "Invalid signup details.", issues: parsed.error.issues });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const existing = await query(`SELECT id FROM users WHERE email = $1`, [email]);
  if (existing.rowCount && existing.rowCount > 0) {
    res.status(409).json({ error: "EMAIL_EXISTS", message: "An account with this email already exists." });
    return;
  }

  const city: City = parsed.data.city;
  const coords = CITY_COORDS[city];
  const diet = normalizeDiet(parsed.data.diet);
  const allergens = normalizeAllergenList(parsed.data.allergens);
  const userId = `user-${crypto.randomUUID()}`;

  await query(
    `INSERT INTO users
      (id, email, password_hash, name, address, city, lat, lng, diet, allergens, default_budget, is_eval_user)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,FALSE)`,
    [
      userId,
      email,
      hashPassword(parsed.data.password),
      parsed.data.name.trim(),
      parsed.data.address?.trim() || coords.sampleAddress,
      city,
      coords.lat,
      coords.lng,
      diet,
      JSON.stringify(allergens),
      parsed.data.default_budget,
    ]
  );

  const user = await getUserById(userId);
  const token = signToken(userId, email);
  res.status(201).json({ token, user });
});

authRouter.post("/auth/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INPUT", message: "Valid email and password required." });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const rowRes = await query<{ id: string; email: string; password_hash: string }>(
    `SELECT id, email, password_hash FROM users WHERE email = $1`,
    [email]
  );
  const row = rowRes.rows[0];
  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    res.status(401).json({ error: "INVALID_CREDENTIALS", message: "Incorrect email or password." });
    return;
  }

  const user = await getUserById(row.id);
  const token = signToken(row.id, row.email);
  res.json({ token, user });
});

authRouter.get("/profile", requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

authRouter.patch("/profile", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INPUT", message: "Invalid profile fields.", issues: parsed.error.issues });
    return;
  }
  const cur = req.user!;
  const nextCity: City = parsed.data.city ?? cur.city;
  const coords = CITY_COORDS[nextCity];
  const nextLat = parsed.data.city ? coords.lat : cur.lat;
  const nextLng = parsed.data.city ? coords.lng : cur.lng;
  const nextAddress =
    parsed.data.address?.trim() ??
    (parsed.data.city ? coords.sampleAddress : cur.address);
  const nextDiet = parsed.data.diet ? normalizeDiet(parsed.data.diet) : cur.diet;
  const nextAllergens = parsed.data.allergens
    ? normalizeAllergenList(parsed.data.allergens)
    : cur.allergens;

  await query(
    `UPDATE users
     SET name = $2, city = $3, address = $4, lat = $5, lng = $6, diet = $7, allergens = $8::jsonb, default_budget = $9
     WHERE id = $1`,
    [
      cur.id,
      parsed.data.name?.trim() ?? cur.name,
      nextCity,
      nextAddress,
      nextLat,
      nextLng,
      nextDiet,
      JSON.stringify(nextAllergens),
      parsed.data.default_budget ?? cur.default_budget,
    ]
  );

  const updated = await getUserById(cur.id);
  res.json({ user: updated });
});
