import { env } from "../config.js";

export interface LlmToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
  // Preserves Gemini 3 / 3.5+ thought_signature returned on tool_calls via OpenAI-compat endpoint
  extra_content?: Record<string, unknown>;
}

export type LlmMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface LlmUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export interface LlmTurnResponse {
  content: string;
  tool_calls: LlmToolCall[];
  usage: LlmUsage;
  latency_ms: number;
  model: string;
}

export function estimateCostUsd(promptTokens: number, completionTokens: number): number {
  const inputUsd = (promptTokens / 1_000_000) * env.LLM_INPUT_COST_PER_1M;
  const outputUsd = (completionTokens / 1_000_000) * env.LLM_OUTPUT_COST_PER_1M;
  return Math.round((inputUsd + outputUsd) * 1_000_000) / 1_000_000;
}

function getCompletionsEndpoint(): string {
  const base = env.LLM_BASE_URL.replace(/\/+$/, "");
  return `${base}/chat/completions`;
}

// OpenAI reasoning models (gpt-5*, o1*-o4*) and Gemini 3.5+/4 models deprecate or reject custom temperature
function supportsTemperature(model: string): boolean {
  return !/^(o1|o3|o4|gpt-5|gemini-(?:3\.[5-9]|4|helium|neon|carbon|hydrogen))/i.test(model.trim());
}

export async function callLlmWithTools(params: {
  messages: LlmMessage[];
  tools: LlmToolDefinition[];
  temperature?: number;
}): Promise<LlmTurnResponse> {
  if (!env.LLM_API_KEY) {
    throw new Error(
      "LLM_API_KEY is not configured. Set LLM_API_KEY in .env (Gemini, OpenAI, Groq, or OpenRouter)."
    );
  }

  const endpoint = getCompletionsEndpoint();

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${env.LLM_API_KEY}`,
  };
  if (env.LLM_PROVIDER === "openrouter") {
    headers["HTTP-Referer"] = "https://twiggy-genie.local";
    headers["X-Title"] = "Twiggy Genie";
  }

  const body: Record<string, unknown> = {
    model: env.LLM_MODEL,
    messages: params.messages,
    tools: params.tools,
    tool_choice: "auto",
  };
  if (supportsTemperature(env.LLM_MODEL)) {
    body.temperature = params.temperature ?? 0.2;
  }
  // Gemini 3.5 Flash-Lite defaults to minimal thinking, which can stop multi-step tool calls early
  if (env.LLM_PROVIDER === "gemini" && /^gemini-3\.5-flash-lite/i.test(env.LLM_MODEL.trim())) {
    body.reasoning_effort = "low";
  }

  const maxAttempts = 6;
  let resp: Awaited<ReturnType<typeof fetch>> | undefined;
  let latency_ms = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = Date.now();
    resp = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    latency_ms = Date.now() - startedAt;

    if (resp.ok) break;

    const errText = await resp.text().catch(() => "");
    const isRetryable = resp.status === 429 || resp.status === 503;
    const isHardQuota = /PerDay|limit:\s*0\b/i.test(errText);

    if (!isRetryable || isHardQuota || attempt === maxAttempts) {
      throw new Error(
        `LLM API error (${resp.status} from ${env.LLM_PROVIDER}): ${errText.slice(0, 1000)}`
      );
    }

    const retryHeader = Number(resp.headers.get("retry-after"));
    const bodySecMatch = /(?:retry in\s+|"retryDelay":\s*")(\d+(?:\.\d+)?)s/i.exec(errText);
    const waitMs =
      Number.isFinite(retryHeader) && retryHeader > 0
        ? Math.min(retryHeader * 1000 + 1000, 65_000)
        : bodySecMatch
        ? Math.min(Math.ceil(Number(bodySecMatch[1]) * 1000) + 1500, 65_000)
        : Math.min(attempt * 15_000, 60_000);

    console.warn(
      `[llm] ${resp.status} rate-limited (attempt ${attempt}/${maxAttempts}); waiting ${Math.round(waitMs / 1000)}s...`
    );
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  if (!resp) {
    throw new Error(`LLM API error (no response from ${env.LLM_PROVIDER})`);
  }

  const json = (await resp.json()) as {
    model?: string;
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: LlmToolCall[];
      };
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  };

  const message = json.choices?.[0]?.message;
  const prompt_tokens = json.usage?.prompt_tokens ?? 0;
  const completion_tokens = json.usage?.completion_tokens ?? 0;
  const total_tokens = json.usage?.total_tokens ?? prompt_tokens + completion_tokens;
  // On Gemini OpenAI-compat, thinking tokens are billed as output and included in total_tokens (not completion_tokens)
  const billableOutputTokens = Math.max(completion_tokens, total_tokens - prompt_tokens);

  const tool_calls: LlmToolCall[] = Array.isArray(message?.tool_calls)
    ? message.tool_calls.map((tc) => ({
        id: tc.id,
        type: "function" as const,
        function: {
          name: tc.function.name,
          arguments: tc.function.arguments,
        },
        ...(tc.extra_content ? { extra_content: tc.extra_content } : {}),
      }))
    : [];

  return {
    content: message?.content ?? "",
    tool_calls,
    usage: {
      prompt_tokens,
      completion_tokens: billableOutputTokens,
      total_tokens,
      estimated_cost_usd: estimateCostUsd(prompt_tokens, billableOutputTokens),
    },
    latency_ms,
    model: json.model ?? env.LLM_MODEL,
  };
}