# Twiggy Genie

Commerce API, remote MCP server and a web agent for food ordering, in one Next.js app.

Live app: `https://YOUR-APP.vercel.app` | MCP endpoint: `https://YOUR-APP.vercel.app/mcp`

> The catalogue in `lib/seed.ts` is placeholder data and the eval intents in `scripts/intents.ts` are our own, not the official dataset or samples.

## Run

```bash
npm install
cp .env.example .env.local   # add your LLM key
npm run dev                  # in-memory Postgres if DATABASE_URL is empty
npm test
```

## Deploy (Vercel + Neon)

Import the repo in Vercel and set `DATABASE_URL`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`. Tables and seed data are created on first request.

## Get a test token

```bash
curl -X POST https://YOUR-APP.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Chennai","budget":500}'
```

Cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.

## Connect an MCP client

MCP Inspector: `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter the `/mcp` URL and the header `Authorization: Bearer <token>`.

Cursor (`mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "https://YOUR-APP.vercel.app/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

Claude Desktop (through the `mcp-remote` bridge):

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://YOUR-APP.vercel.app/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer TOKEN" } } } }
```

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

## Features

- Sign up, log in, profile (address, city, diet including Jain, allergens, budget)
- Streaming chat with tool trace, live cart, live order status (SSE)
- "My usual" from recent orders, Hinglish replies, voice input and spoken replies (browser dependent)

## Evals

```bash
BASE_URL=https://YOUR-APP.vercel.app npm run eval   # add DELAY_MS=20000 if rate-limited
```

28 intents. The script reports task success, constraint violations, average tool calls, latency, tokens and cost (set `PRICE_IN` / `PRICE_OUT`).

### Results

Run on 27 Dec 2026, Groq free plan.

Run 1 (openai/gpt-oss-120b): 16/19 passed, 0 constraint violations,
3.2 avg tool calls, 23.3 s avg latency, 5950 avg tokens, $0 (free plan).
Failed: peanut-chat, gluten-free, jain-meal.
9 intents hit the 100 requests/day limit.

Run 2 (openai/gpt-oss-20b): 
| Metric                | Value                |
| Intents run           | 21 of 28 (7 errored) |
| Task success          | 17/28                |
| Constraint violations | 0                    |
| Avg tool calls        | 3.1                  |
| Avg latency           | 24.0 s               |
| Avg tokens            | 6068                 |
| Total cost            | $0.0000              |


## Limitations

- Delivery location is the city centre; the address text is not geocoded.
- Open/closed is a flag, not opening hours.
- Order status is simulated from elapsed time.
- An external MCP client is trusted to ask its user before `place_order`; the server enforces the confirmation id, not the human's answer. Genie enforces both.
- Allergen and budget detection in chat is pattern based and covers common English and some Hinglish phrasing. Profile allergens and diet are always enforced.
- `/api/eval/token` is open because the test contract needs it. Add rate limiting before real use.
