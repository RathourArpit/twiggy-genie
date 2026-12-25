import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { env } from "../config.js";
import { query } from "../db/client.js";
import type { UserProfile } from "../types.js";

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, "hex");
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

interface JwtPayload {
  sub: string;
  email: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf-8");
}

export function signToken(userId: string, email: string, ttlSeconds = env.JWT_TTL_SECONDS): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: userId,
      email,
      iat: now,
      exp: now + ttlSeconds,
    } satisfies JwtPayload)
  );
  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.createHmac("sha256", env.JWT_SECRET).update(signingInput).digest()
  );
  return `${signingInput}.${signature}`;
}

export function verifyToken(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const signingInput = `${header}.${payload}`;
  const expectedSig = base64UrlEncode(
    crypto.createHmac("sha256", env.JWT_SECRET).update(signingInput).digest()
  );

  const expectedBuf = Buffer.from(expectedSig);
  const actualBuf = Buffer.from(signature);
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as JwtPayload;
    if (!parsed.sub || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getUserById(userId: string): Promise<UserProfile | null> {
  const res = await query<{
    id: string;
    email: string;
    name: string;
    address: string;
    city: UserProfile["city"];
    lat: number;
    lng: number;
    diet: UserProfile["diet"];
    allergens: string[];
    default_budget: number;
    is_eval_user: boolean;
    created_at: Date;
  }>(
    `SELECT id, email, name, address, city, lat, lng, diet, allergens, default_budget, is_eval_user, created_at
     FROM users WHERE id = $1`,
    [userId]
  );

  const row = res.rows[0];
  if (!row) return null;

  return {
    ...row,
    allergens: Array.isArray(row.allergens) ? row.allergens : [],
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export function extractBearerToken(authHeader: string | undefined, queryToken?: unknown): string | null {
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  // EventSource in browsers cannot set custom Authorization headers; allow ?token= strictly for SSE endpoints
  if (typeof queryToken === "string" && queryToken.trim().length > 0) {
    return queryToken.trim();
  }
  return null;
}

export async function authenticateBearer(
  authHeader: string | undefined,
  queryToken?: unknown
): Promise<{ user: UserProfile; token: string } | null> {
  const token = extractBearerToken(authHeader, queryToken);
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload) return null;
  const user = await getUserById(payload.sub);
  if (!user) return null;
  return { user, token };
}

export interface AuthedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const result = await authenticateBearer(req.headers.authorization);
  if (!result) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Valid Bearer token required in Authorization header.",
    });
    return;
  }
  req.user = result.user;
  req.bearerToken = result.token;
  next();
}

// Browser EventSource cannot send custom headers; use strictly on SSE stream routes
export async function requireStreamAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const result = await authenticateBearer(req.headers.authorization, req.query.token);
  if (!result) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Valid Bearer token required (Authorization header or ?token= for SSE).",
    });
    return;
  }
  req.user = result.user;
  req.bearerToken = result.token;
  next();
}
