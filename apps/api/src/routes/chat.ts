import { Router } from "express";
import { z } from "zod";
import { runGenieAgent } from "../agent/genie.js";
import { requireAuth, type AuthedRequest } from "../security/auth.js";

const chatSchema = z.object({
  message: z.string().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      })
    )
    .optional()
    .default([]),
});

export const chatRouter = Router();

/**
 * G1: Streaming SSE endpoint for Genie agent.
 * Runs the LLM loop connected via real Streamable HTTP MCP Client to /mcp.
 */
chatRouter.post("/chat", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INPUT", message: "Message is required." });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    await runGenieAgent({
      user: req.user!,
      bearerToken: req.bearerToken!,
      history: parsed.data.history,
      userMessage: parsed.data.message,
      onEvent: (evt) => send(evt.type, evt.data),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Agent execution error";
    send("error", { message });
    send("done", { ok: false });
  } finally {
    if (!res.writableEnded) res.end();
  }
});
