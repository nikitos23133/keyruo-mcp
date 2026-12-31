
# KEY RUO MCP

MCP integration for KEY RUO API.

## Features

- List available AI models.
- Send messages to selected models.
- OpenAI-compatible Responses API.
- Protected MCP endpoint (Bearer token via `MCP_ACCESS_TOKEN`).

## Environment variables

- `KEYRUO_API_KEY` — required; keep it only in Render Environment.
- `KEYRUO_BASE_URL` — optional; defaults to `https://api.keyruo.com/v1`.
- `MCP_ACCESS_TOKEN` — required; `/mcp` requires `Authorization: Bearer <token>`.
- `PORT` — optional; defaults to `3000`.

## Endpoints

- GET /health
- POST /mcp

## Start

npm install
npm start
