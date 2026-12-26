# Twiggy Genie — Order Food Over MCP

Full-stack AI food-ordering platform for 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai) exposing **Twiggy's commerce engine as a remote Streamable HTTP MCP server (`/mcp`)** alongside **Genie**, Twiggy's streaming web agent that uses the exact same MCP tools.

## Live Deployment
- **Web App (Genie UI + Group Orders):** https://twiggy-genie-lac-one.vercel.app
- **Commerce API & Health Check:** https://twiggy-genie-api-qdzo.onrender.com/health
- **Remote MCP Endpoint (Streamable HTTP):** https://twiggy-genie-api-qdzo.onrender.com/mcp
- **Automated Eval Token Endpoint:** `POST https://twiggy-genie-api-qdzo.onrender.com/api/eval/token`
- **Architecture Deep Dive:** See [`ARCHITECTURE.md`](./ARCHITECTURE.md)

*(Note: Render's free tier spins down after 15 minutes of inactivity; the first request after idle takes ~45–50 seconds to wake up.)*

## Features
- **M1 Auth & Profile:** `scrypt` password hashing + HS256 JWT tokens, isolated per-user carts/orders, profile with city, saved address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens (all 7 dataset allergens normalized), and default budget, plus a one-click demo account for rapid judging.
- **M2 Commerce API:** Seeded with 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`). Filters by cuisine, veg/jain, spice level (`0–5`), price, rating, and distance-based ETA (`prep_minutes + travel_minutes`). Blocks closed restaurants (`is_open: false`). Runs an order lifecycle simulator: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (cancelable in `PLACED`/`ACCEPTED`).
- **M3 Remote MCP Server (`/mcp`):** Stateless Streamable HTTP (`@modelcontextprotocol/sdk` `^1.29.0`, Bearer auth per user) exposing `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order` with Zod input/output schemas.
- **M4 Genie Web Agent:** Connects directly to `/mcp` using `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport`. Multi-turn cart edits, single clarifying question on ambiguity, mandatory preview + explicit confirmation before placing.
- **M5 Code Guardrails:** Hard-enforced server-side blocks for diet violations, allergen conflicts, closed restaurants, tampered/expired/reused/missing `confirmation_id`, orders above ₹2,000 without `confirm_high_value: true`, and prompt-injection sanitization + profile-locked delivery address.
- **M6 Evals:** `apps/api/evals/run-evals.ts` runs 28–40 intents end-to-end plus 5 direct `/mcp` bypass probes.
- **Good-to-Have (G1–G3):**
  - **G1:** Streaming SSE chat with collapsible real-time tool-call trace cards.
  - **G2:** Past-order preference memory ("Your Usuals") with one-click reorder.
  - **G3:** Live order tracking pushed over Server-Sent Events (SSE).
- **Bonus Features (All 4 Live):**
  1. **Voice Ordering:** Web Speech API microphone input + toggleable spoken responses.
  2. **Automatic English / Hinglish Mirroring:** Deterministic detection mirrors English when the user writes in English and switches seamlessly to Hinglish when the user writes in Hinglish/Hindi.
  3. **Time-of-Day + Live Weather Suggestions:** Combines IST meal windows with live Open-Meteo city weather to adapt quick prompts and Genie recommendations.
  4. **Shared-Link Group Orders (`/group/<code>`):** Hosts share a live link from their cart; friends open it without logging in, add dishes under their own name (with host diet/allergen guardrails enforced), see a live per-person bill split, and the host imports the combined cart for preview & checkout.

## Quick Start (Local)
```bash
# 1. Start PostgreSQL 16 (or point DATABASE_URL in .env to Neon)
docker compose up -d

# 2. Configure environment variables
cp .env.example .env
cp apps/web/.env.local.example apps/web/.env.local
# Add your LLM_API_KEY (and verify LLM_MODEL) in .env

# 3. Install dependencies, migrate, and seed (120 restaurants, 3,000 dishes, demo user)
npm install
npm run db:setup

# 4. Run unit tests (zero LLM cost, covers all 8 real dataset prompt injections)
npm test

# 5. Start API + MCP server (port 4000) and Web UI (port 3000)
npm run dev:api
npm run dev:web
```
Demo user: `demo@twiggy.in` / `TwiggyDemo2026!`

## Getting a Test Bearer Token (Required Contract)
Against the live Render deployment:
```bash
curl -sS -X POST [https://twiggy-genie-api-qdzo.onrender.com/api/eval/token](https://twiggy-genie-api-qdzo.onrender.com/api/eval/token) \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"token": "...", "user_id": "...", "profile": {...}}`. Pass `Authorization: Bearer <token>` to `/mcp` or any `/api/*` endpoint.

## Connecting External MCP Clients (MCP Inspector / Cursor / Claude Desktop)
1. Fetch a test token using the `POST /api/eval/token` request above.
2. Launch MCP Inspector:
   ```bash
   npx @modelcontextprotocol/inspector
   ```
   Select **Streamable HTTP**, enter `https://twiggy-genie-api-qdzo.onrender.com/mcp`, add header `Authorization: Bearer <token>`, and click **Connect**.
3. Or add this to Cursor / Claude Desktop MCP config:
   ```json
   {
     "mcpServers": {
       "twiggy-genie": {
         "url": "[https://twiggy-genie-api-qdzo.onrender.com/mcp](https://twiggy-genie-api-qdzo.onrender.com/mcp)",
         "headers": { "Authorization": "Bearer <token>" }
       }
     }
   }
   ```

## Running Evaluations (M6)
```bash
npm run eval
# Or target the live deployment:
EVAL_API_URL=[https://twiggy-genie-api-qdzo.onrender.com](https://twiggy-genie-api-qdzo.onrender.com) EVAL_COUNT=40 npm run eval
```

### Latest Eval Results

| Metric | Value |
| :--- | :--- |
| Model | `gemini-3.5-flash-lite` |
| Intents run | 28 |
| Task success | 28/28 (100%) |
| Constraint violations | 0 |
| Avg tool calls / intent | 3.04 |
| Avg latency / intent | 19616 ms *(includes Gemini free-tier 429 backoff waits)* |
| Total estimated LLM cost | $0.252726 |
| Direct /mcp guardrail probes | 5/5 |

### Real Failure Fixed During Evals
- **Symptom:** The initial full `npm run eval` run scored **13/28 (46.4%)**—every intent that reached the model passed, but `#11–12` and `#16–28` failed immediately with `HTTP 429` (`generate_content_free_tier_requests`) because back-to-back multi-step tool calls exceeded Gemini's per-minute request limit.
- **Fix:** Updated `apps/api/src/agent/llm.ts` to retry retryable `429`/`503` responses (up to 6 attempts) using `Retry-After` / `retryDelay` backoff while still failing fast on hard daily quota errors (`PerDay` / `limit: 0`).
- **Result:** Re-running `npm run eval` brought task success from **13/28 (46.4%)** to **28/28 (100%)** with **0 constraint violations** and **5/5** direct `/mcp` guardrail blocks.

## Deployment
- **Database:** Neon PostgreSQL (`DATABASE_SSL=true`).
- **API + MCP Server:** Render (`render.yaml`) — `https://twiggy-genie-api-qdzo.onrender.com`
- **Web App:** Vercel (`apps/web`, `vercel.json`) — `https://twiggy-genie-lac-one.vercel.app`

## AI Usage Log
- **Tools used:** Gemini (for architecture review, debugging, prompt-refinement, and drafting boilerplate) alongside manual testing, git verification, and end-to-end eval execution.
- **How AI assisted:**
  - Helped scaffold Express routes, Next.js components (including the `/group/[code]` shared-link flow), and PostgreSQL schema updates.
  - Helped diagnose Gemini `HTTP 429` burst rate-limit failures during the initial `npm run eval` run (13/28 → 28/28 after adding `Retry-After` backoff in `apps/api/src/agent/llm.ts`).
  - Helped identify and fix the Hinglish over-triggering bug by adding deterministic `detectUserLanguage()` mirroring in `apps/api/src/agent/prompt.ts` and a MET Norway fallback for Render weather lookups.
- **What was manually verified:** All 11 guardrail unit tests (`npm test`), 28/28 end-to-end evals + 5/5 direct `/mcp` bypass probes, live Neon/Render/Vercel deployments, Incognito group-order checkout, and live external MCP connection via MCP Inspector v2.