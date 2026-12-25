import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import { authenticateBearer } from "../security/auth.js";
import { createTwiggyMcpServer } from "./server.js";

/**
 * Stateless Streamable HTTP handler mounted at /mcp.
 * Authenticates every request via `Authorization: Bearer <token>` and creates
 * an isolated McpServer + transport scoped strictly to that user.
 */
export async function handleMcpPost(req: Request, res: Response): Promise<void> {
  const auth = await authenticateBearer(req.headers.authorization);
  if (!auth) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message: "Unauthorized: provide Authorization: Bearer <token> (get a test token from POST /api/eval/token).",
      },
      id: null,
    });
    return;
  }

  const server = createTwiggyMcpServer(auth.user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[mcp] request error:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal MCP server error" },
        id: null,
      });
    }
  }
}

export function handleMcpMethodNotAllowed(_req: Request, res: Response): void {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed in stateless Streamable HTTP mode. Send POST requests to /mcp.",
    },
    id: null,
  });
}
