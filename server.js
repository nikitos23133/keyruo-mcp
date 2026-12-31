
import express from "express";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const app = express();
app.use(express.json({ limit: "1mb" }));

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.KEYRUO_API_KEY;
const BASE_URL = (
  process.env.KEYRUO_BASE_URL || "https://api.keyruo.com/v1"
).replace(/\/+$/, "");
const MCP_TOKEN = process.env.MCP_ACCESS_TOKEN;

console.log("Environment check:", {
  KEYRUO_API_KEY: Boolean(API_KEY),
  MCP_ACCESS_TOKEN: Boolean(MCP_TOKEN)
});

if (!API_KEY || !MCP_TOKEN) {
  console.error("Missing required environment variables");
  process.exit(1);
}

function safeEqual(a, b) {
  const first = Buffer.from(a);
  const second = Buffer.from(b);

  return first.length === second.length &&
    timingSafeEqual(first, second);
}

function authenticate(req, res, next) {
  const authorization = req.headers.authorization || "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";

  if (!token || !safeEqual(token, MCP_TOKEN)) {
    return res.status(401).json({
      error: "Unauthorized"
    });
  }

  next();
}

async function keyruoRequest(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      "Authorization": `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      ...options.headers
    },
    signal: AbortSignal.timeout(60000)
  });

  const text = await response.text();

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { message: text.slice(0, 2000) };
  }

  if (!response.ok) {
    throw new Error(
      `KEY RUO HTTP ${response.status}: ${JSON.stringify(data)}`
    );
  }

  return data;
}

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "keyruo-mcp"
  });
});

app.all("/mcp", authenticate, async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const server = new McpServer({
    name: "keyruo-mcp",
    version: "1.0.0"
  });

  server.tool(
    "list_models",
    "Получить список доступных моделей KEY RUO",
    {},
    async () => {
      try {
        const result = await keyruoRequest("/models");

        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2)
          }]
        };
      } catch (error) {
        return {
          isError: true,
          content: [{
            type: "text",
            text: error.message
          }]
        };
      }
    }
  );

  server.tool(
    "chat_completion",
    "Отправить сообщение выбранной модели KEY RUO",
    {
      model: z.string().min(1).describe("Название модели"),
      message: z.string().min(1).max(30000)
        .describe("Текст сообщения"),
      system: z.string().max(10000).optional()
        .describe("Системная инструкция")
    },
    async ({ model, message, system }) => {
      try {
        const messages = [];

        if (system) {
          messages.push({
            role: "system",
            content: system
          });
        }

        messages.push({
          role: "user",
          content: message
        });

        const result = await keyruoRequest(
          "/chat/completions",
          {
            method: "POST",
            body: JSON.stringify({
              model,
              messages
            })
          }
        );

        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2)
          }]
        };
      } catch (error) {
        return {
          isError: true,
          content: [{
            type: "text",
            text: error.message
          }]
        };
      }
    }
  );

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP error:", error.message);

    if (!res.headersSent) {
      res.status(500).json({
        error: "MCP server error"
      });
    }
  } finally {
    await transport.close();
    await server.close();
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`KEY RUO MCP server listening on port ${PORT}`);
});
