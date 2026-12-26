import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { env } from "./config.js";
import { closeDb, pool } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { seedDatabase } from "./db/seed.js";
import { handleMcpMethodNotAllowed, handleMcpPost } from "./mcp/http.js";
import { authRouter } from "./routes/auth.js";
import { chatRouter } from "./routes/chat.js";
import { commerceRouter } from "./routes/commerce.js";
import { evalTokenRouter } from "./routes/evalToken.js";
import { groupOrdersRouter } from "./routes/groupOrders.js";

const app = express();

const allowedOrigins = env.CORS_ORIGINS.split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "Mcp-Session-Id", "MCP-Protocol-Version"],
    exposedHeaders: ["Mcp-Session-Id"],
  })
);

app.use(express.json({ limit: "2mb" }));

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({
      ok: true,
      service: "twiggy-genie-api",
      mcp_endpoint: "/mcp",
      eval_token_endpoint: "/api/eval/token",
      llm_provider: env.LLM_PROVIDER,
      llm_model: env.LLM_MODEL,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({
      ok: false,
      error: "DB_UNAVAILABLE",
      message: err instanceof Error ? err.message : "Database check failed",
    });
  }
});

// Required automated evaluation contract
app.use("/api/eval/token", evalTokenRouter);

// Auth, profile, commerce REST API, SSE live tracking, streaming Genie chat
app.use("/api", authRouter);
app.use("/api", commerceRouter);
app.use("/api", chatRouter);
app.use("/api", groupOrdersRouter);

// Remote MCP Server (Streamable HTTP, stateless, per-user Bearer auth)
app.post("/mcp", handleMcpPost);
app.get("/mcp", handleMcpMethodNotAllowed);
app.delete("/mcp", handleMcpMethodNotAllowed);

// Return clean JSON on malformed JSON bodies or unexpected errors
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof SyntaxError && "status" in err && (err as { status?: number }).status === 400) {
    res.status(400).json({ error: "INVALID_JSON", message: "Request body is not valid JSON." });
    return;
  }
  if (res.headersSent) {
    next(err);
    return;
  }
  console.error("[api] unhandled error:", err);
  res.status(500).json({ error: "INTERNAL_ERROR", message: "Internal server error." });
});

async function bootstrap() {
  if (env.AUTO_MIGRATE_AND_SEED) {
    await runMigrations();
    await seedDatabase({ skipIfPopulated: true });
  }

  const server = app.listen(env.PORT, "0.0.0.0", () => {
    console.log(`[twiggy-genie] API listening on http://localhost:${env.PORT}`);
    console.log(`[twiggy-genie] MCP endpoint at http://localhost:${env.PORT}/mcp`);
    console.log(`[twiggy-genie] Eval token endpoint at POST http://localhost:${env.PORT}/api/eval/token`);
  });

  const shutdown = async () => {
    console.log("[twiggy-genie] shutting down gracefully...");
    server.close();
    await closeDb();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

bootstrap().catch((err) => {
  console.error("[twiggy-genie] failed to start:", err);
  process.exit(1);
});
