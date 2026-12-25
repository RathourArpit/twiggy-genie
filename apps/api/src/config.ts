import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { City } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env first, then apps/api/.env if present
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../.env"), override: false });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://twiggy:twiggy@localhost:5432/twiggy_genie"),
  DATABASE_SSL: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  JWT_SECRET: z
    .string()
    .min(16)
    .default("dev-only-insecure-secret-change-in-production-32chars"),
  JWT_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
  SELF_MCP_URL: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().url().optional()
  ),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000,http://127.0.0.1:3000"),
  ORDER_SIM_STEP_MS: z.coerce.number().int().min(1000).default(8000),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().min(30).default(300),
  AUTO_MIGRATE_AND_SEED: z
    .string()
    .optional()
    .transform((v) => v !== "false" && v !== "0"),
  LLM_PROVIDER: z.enum(["gemini", "openai", "groq", "openrouter"]).default("gemini"),
  LLM_API_KEY: z.string().default(""),
  LLM_BASE_URL: z
    .string()
    .default("https://generativelanguage.googleapis.com/v1beta/openai"),
  LLM_MODEL: z.string().default("gemini-3.5-flash-lite"),
  LLM_INPUT_COST_PER_1M: z.coerce.number().nonnegative().default(0.3),
  LLM_OUTPUT_COST_PER_1M: z.coerce.number().nonnegative().default(2.5),
  EVAL_API_URL: z.string().url().default("http://localhost:4000"),
  EVAL_COUNT: z.coerce.number().int().min(1).max(40).default(28),
});

const parsedEnv = envSchema.parse(process.env);
export const env = {
  ...parsedEnv,
  SELF_MCP_URL: parsedEnv.SELF_MCP_URL ?? `[http://127.0.0.1](http://127.0.0.1):${parsedEnv.PORT}/mcp`,
};

export const DATA_DIR = path.resolve(__dirname, "../../../data");

// Exact dataset city centroids so ETA travel times are realistic (4–20 mins, avg ~11.5 mins)
export const CITY_COORDS: Record<City, { lat: number; lng: number; sampleAddress: string }> = {
  Bengaluru: {
    lat: 12.96801,
    lng: 77.5871,
    sampleAddress: "42, 100 Feet Road, Indiranagar, Bengaluru 560038",
  },
  Mumbai: {
    lat: 19.05897,
    lng: 72.87822,
    sampleAddress: "14, Linking Road, Bandra West, Mumbai 400050",
  },
  Delhi: {
    lat: 28.62248,
    lng: 77.21457,
    sampleAddress: "18, Connaught Place, New Delhi 110001",
  },
  Hyderabad: {
    lat: 17.38923,
    lng: 78.48036,
    sampleAddress: "88, Road No. 12, Banjara Hills, Hyderabad 500034",
  },
  Pune: {
    lat: 18.51159,
    lng: 73.87447,
    sampleAddress: "21, Lane 6, Koregaon Park, Pune 411001",
  },
  Chennai: {
    lat: 13.06893,
    lng: 80.27467,
    sampleAddress: "55, Khader Nawaz Khan Road, Nungambakkam, Chennai 600006",
  },
};

export const BUSINESS_RULES = {
  HIGH_VALUE_THRESHOLD_INR: 2000,
  GST_RATE: 0.05,
  FLAT_DELIVERY_FEE_INR: 20,
  FREE_DELIVERY_SUBTOTAL_INR: 500,
  MAX_ITEM_QUANTITY: 50,
  CONFIRMATION_TTL_SECONDS: env.CONFIRMATION_TTL_SECONDS,
} as const;
