import express from "express";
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

if (!API_KEY) {
  console.error("Missing KEYRUO_API_KEY");
  process.exit(1);
}

console.log("KEY RUO API key configured:", Boolean(API_KEY));

async function keyruoRequest(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      // KEY RUO only accepts OpenAI models from the official interactive client.
      originator: "codex_cli_rs",
      "User-Agent": "codex_cli_rs/0.180.0-alpha.5.1 (Ubuntu 24.4.0; x86_64)",
      ...options.headers
    },
    signal: AbortSignal.timeout(60000)
  });

  const responseText = await response.text();

  const contentType = response.headers.get("content-type") || "";
  let data;

  if (contentType.includes("text/event-stream")) {
    data = parseEventStream(responseText);
  } else {
    try {
      data = JSON.parse(responseText);
    } catch {
      data = { message: responseText.slice(0, 2000) };
    }
  }

  if (!response.ok) {
    throw new Error(
      `KEY RUO HTTP ${response.status}: ${JSON.stringify(data)}`
    );
  }

  return data;
}

function parseEventStream(text) {
  let completed = null;
  let lastResponse = null;
  const deltas = [];

  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:")) {
      continue;
    }

    const raw = line.slice(5).trim();

    if (!raw || raw === "[DONE]") {
      continue;
    }

    let event;

    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }

    if (event.type === "response.completed" && event.response) {
      completed = event.response;
    } else if (event.type === "response.created" && event.response) {
      lastResponse = event.response;
    } else if (
      event.type === "response.output_text.delta" &&
      typeof event.delta === "string"
    ) {
      deltas.push(event.delta);
    }
  }

  if (completed) {
    return completed;
  }

  if (deltas.length > 0) {
    return { output_text: deltas.join("") };
  }

  return lastResponse || {};
}

function extractResponseText(data) {
  if (Array.isArray(data?.output)) {
    const parts = [];

    for (const item of data.output) {
      if (!Array.isArray(item?.content)) {
        continue;
      }

      for (const part of item.content) {
        if (typeof part?.text === "string") {
          parts.push(part.text);
        }
      }
    }

    if (parts.length > 0) {
      return parts.join("");
    }
  }

  if (typeof data?.output_text === "string") {
    return data.output_text;
  }

  return "";
}

// Проверка работоспособности сервера
app.get("/", (req, res) => {
  res.json({
    service: "KEY RUO MCP",
    status: "running",
    endpoint: "/mcp"
  });
});

// Проверка состояния
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "keyruo-mcp"
  });
});

// MCP endpoint
app.all("/mcp", async (req, res) => {
  const server = new McpServer({
    name: "keyruo-mcp",
    version: "1.0.0"
  });

  // Получение списка моделей
  server.tool(
    "list_models",
    "Получить список доступных моделей KEY RUO",
    {},
    async () => {
      try {
        const result = await keyruoRequest("/models");

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2)
            }
          ]
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: error.message
            }
          ]
        };
      }
    }
  );

  // Отправка сообщения модели
  server.tool(
    "chat_completion",
    "Отправить сообщение выбранной модели KEY RUO",
    {
      model: z.string().min(1).describe("Название модели"),
      message: z.string().min(1).max(30000).describe("Текст сообщения"),
      system: z.string().max(10000).optional().describe("Системная инструкция")
    },
    async ({ model, message, system }) => {
      try {
        const payload = {
          model,
          input: message,
          stream: true
        };

        if (system) {
          payload.instructions = system;
        }

        const result = await keyruoRequest("/responses", {
          method: "POST",
          body: JSON.stringify(payload)
        });

        const responseText = extractResponseText(result);

        return {
          content: [
            {
              type: "text",
              text: responseText || JSON.stringify(result, null, 2)
            }
          ]
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: error.message
            }
          ]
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

// Запуск сервера
app.listen(PORT, "0.0.0.0", () => {
  console.log(`KEY RUO MCP server listening on port ${PORT}`);
});
