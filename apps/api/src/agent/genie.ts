import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { env } from "../config.js";
import { getCart } from "../services/cart.js";
import { getUserUsualPreferences, type PreviewOrderResult } from "../services/orders.js";
import type { CartSummary, UserProfile } from "../types.js";
import { callLlmWithTools, type LlmMessage, type LlmToolDefinition } from "./llm.js";
import { buildGenieSystemPrompt, detectUserLanguage } from "./prompt.js";
import { getContextualSuggestions } from "./suggestions.js";

export interface ChatTurnInput {
  role: "user" | "assistant";
  content: string;
}

export interface ToolTraceEntry {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: "ok" | "error";
  latency_ms: number;
  result_preview: string;
  raw_result: unknown;
}

export interface GenieStreamEvent {
  type: "token" | "tool_call" | "tool_result" | "cart" | "preview" | "meta" | "error" | "done";
  data: unknown;
}

export interface GenieRunResult {
  reply: string;
  tool_traces: ToolTraceEntry[];
  cart: CartSummary;
  preview: PreviewOrderResult | null;
  metrics: {
    tool_calls: number;
    llm_turns: number;
    total_latency_ms: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    estimated_cost_usd: number;
    model: string;
  };
}

function sanitizeToolSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(sanitizeToolSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === "$schema" || k === "additionalProperties") continue;
    out[k] = sanitizeToolSchema(v);
  }
  return out;
}

/**
 * Runs the Genie agent loop strictly over the remote Twiggy MCP Server (/mcp)
 * using the official MCP TypeScript Client + StreamableHTTPClientTransport.
 */
export async function runGenieAgent(params: {
  user: UserProfile;
  bearerToken: string;
  history: ChatTurnInput[];
  userMessage: string;
  maxSteps?: number;
  mcpUrl?: string;
  onEvent?: (event: GenieStreamEvent) => void;
}): Promise<GenieRunResult> {
  const startedAt = Date.now();
  const maxSteps = params.maxSteps ?? 8;
  const emit = params.onEvent ?? (() => {});

  const [usuals, initialCart] = await Promise.all([
    getUserUsualPreferences(params.user),
    getCart(params.user),
  ]);

  const mcpUrl = params.mcpUrl ?? env.SELF_MCP_URL;
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${params.bearerToken}`,
      },
    },
  });

  const client = new Client({
    name: "twiggy-genie-web-agent",
    version: "1.0.0",
  });

  const toolTraces: ToolTraceEntry[] = [];
  let preview: PreviewOrderResult | null = null;
  let promptTokens = 0;
  let completionTokens = 0;
  let estimatedCostUsd = 0;
  let llmTurns = 0;
  let finalReply = "";
  let modelUsed = env.LLM_MODEL;

  try {
    await client.connect(transport);
    const listed = await client.listTools();

    const llmTools: LlmToolDefinition[] = listed.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description ?? "",
        parameters: (sanitizeToolSchema(t.inputSchema) as Record<string, unknown>) ?? {
          type: "object",
          properties: {},
        },
      },
    }));

    const contextual = await getContextualSuggestions(params.user.city);
    const replyLanguage = detectUserLanguage(params.userMessage);

    const messages: LlmMessage[] = [
    {
      role: "system",
      content: buildGenieSystemPrompt(params.user, usuals, initialCart.items.length > 0, {
        contextual,
        replyLanguage,
      }),
    },
      ...params.history.slice(-12).map((h) => ({
        role: h.role,
        content: h.content,
      })),
      { role: "user", content: params.userMessage },
    ];

    for (let step = 0; step < maxSteps; step++) {
      const llmRes = await callLlmWithTools({ messages, tools: llmTools });
      llmTurns += 1;
      modelUsed = llmRes.model;
      promptTokens += llmRes.usage.prompt_tokens;
      completionTokens += llmRes.usage.completion_tokens;
      estimatedCostUsd += llmRes.usage.estimated_cost_usd;

      if (!llmRes.tool_calls || llmRes.tool_calls.length === 0) {
        finalReply = llmRes.content || "I couldn't generate a response. Please try rephrasing.";
        break;
      }

      // Preserve tool_calls verbatim (including Gemini extra_content.google.thought_signature)
      messages.push({
        role: "assistant",
        content: llmRes.content || null,
        tool_calls: llmRes.tool_calls,
      });

      for (const tc of llmRes.tool_calls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }

        emit({
          type: "tool_call",
          data: { id: tc.id, name: tc.function.name, args: parsedArgs },
        });

        const toolStart = Date.now();
        let rawText = "";
        let parsedResult: unknown = null;
        let isErr = false;

        try {
          const mcpResult = await client.callTool({
            name: tc.function.name,
            arguments: parsedArgs,
          });
          isErr = Boolean(mcpResult.isError);
          const contentArr = Array.isArray(mcpResult.content) ? mcpResult.content : [];
          const textPart = contentArr.find(
            (c): c is { type: "text"; text: string } => c?.type === "text" && typeof c.text === "string"
          );
          rawText = textPart?.text ?? JSON.stringify(mcpResult.structuredContent ?? {});
          parsedResult = mcpResult.structuredContent ?? (() => {
            try {
              return JSON.parse(rawText);
            } catch {
              return { raw: rawText };
            }
          })();
        } catch (err) {
          isErr = true;
          rawText = JSON.stringify({
            ok: false,
            code: "MCP_CALL_FAILED",
            message: err instanceof Error ? err.message : "MCP tool call failed",
          });
          parsedResult = { ok: false, message: rawText };
        }

        const toolLatency = Date.now() - toolStart;
        const trace: ToolTraceEntry = {
          id: tc.id,
          name: tc.function.name,
          args: parsedArgs,
          status: isErr ? "error" : "ok",
          latency_ms: toolLatency,
          result_preview: rawText.slice(0, 600),
          raw_result: parsedResult,
        };
        toolTraces.push(trace);

        emit({ type: "tool_result", data: trace });

        if (!isErr && tc.function.name === "preview_order" && parsedResult && typeof parsedResult === "object") {
          preview = parsedResult as PreviewOrderResult;
          emit({ type: "preview", data: preview });
        }

        if (
          ["add_to_cart", "view_cart", "preview_order", "place_order"].includes(tc.function.name)
        ) {
          const updatedCart = await getCart(params.user);
          emit({ type: "cart", data: updatedCart });
        }

        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: rawText,
        });
      }
    }

    if (!finalReply) {
      finalReply =
        "I ran several steps looking through Twiggy's menu, but couldn't finalize in time. Try narrowing down the cuisine or dish name!";
    }

    // Stream reply text in smooth chunks for responsive chat UX (G1)
    const chunks = finalReply.match(/\S+\s*/g) ?? [finalReply];
    for (const chunk of chunks) {
      emit({ type: "token", data: { text: chunk } });
    }

    const finalCart = await getCart(params.user);
    emit({ type: "cart", data: finalCart });

    const metrics = {
      tool_calls: toolTraces.length,
      llm_turns: llmTurns,
      total_latency_ms: Date.now() - startedAt,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      estimated_cost_usd: Math.round(estimatedCostUsd * 1_000_000) / 1_000_000,
      model: modelUsed,
    };
    emit({ type: "meta", data: metrics });
    emit({ type: "done", data: { ok: true } });

    return {
      reply: finalReply,
      tool_traces: toolTraces,
      cart: finalCart,
      preview,
      metrics,
    };
  } finally {
    await client.close().catch(() => {});
  }
}
