# Twiggy Genie

Twiggy is a food commerce API with a Gemini-powered, tool-using assistant. Restaurant and dish data live in `data/`; the API enforces diet, allergen, availability, budget, and order confirmation rules.

## Live deployment

- Frontend: [twiggyweb-production.up.railway.app](https://twiggyweb-production.up.railway.app/)
- Backend API: [twiggyapi-production.up.railway.app](https://twiggyapi-production.up.railway.app/)

## Run locally

Install dependencies with `npm install`. Set `MONGODB_URI`, `JWT_SECRET` (at least 32 characters), and `LLM_API_KEY` in `apps/api/.env`, then run `npm run seed -w @twiggy/api` and `npm run dev:api`. The API listens on port `3000` by default. Evaluation requires the seeded database and a working Gemini API key.

## Create an evaluation user

`POST /api/eval/token` creates a new isolated user and empty cart. Send a JSON body with `diet`, `allergens`, `city`, and `budget`; the response contains a bearer token.

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}'
```

Use the returned token as `Authorization: Bearer <token>` for `/api/genie/chat` and `/mcp`. For example, send `POST /api/genie/chat` with `{"message":"Find a spicy vegetarian meal under 300 with no peanuts"}` and `Accept: text/event-stream` to receive Genie SSE events.

## Connect an MCP client

The `/mcp` endpoint uses Streamable HTTP and requires a bearer token. Create a token as above, then configure your client to send it in the `Authorization` header.

Claude Desktop `claude_desktop_config.json` example:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Cursor `.cursor/mcp.json` example:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

For MCP Inspector, run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter `http://localhost:3000/mcp`, and add `Authorization: Bearer <token>` in the request headers.

## Evaluation

Run `npm run eval -w @twiggy/api`. Set `EVAL_BASE_URL` to target another API, `EVAL_CASES` to run 30–40 single-turn cases (default 40), `EVAL_TIMEOUT_MS` for the per-case timeout (default 120000), and `EVAL_COST_PER_1M_TOKENS` for a blended USD price. The script reads the selected intents from `data/intents.json`, provisions one eval user per intent, calls Genie end-to-end, and then adds one multi-turn confirmation case that reuses its bearer token. It prints a summary and case failures, and writes `eval-results.json` at the repository root. The token count is an estimate from serialized SSE output and the intent text; cost is an estimate using the configured blended rate.

### Latest evaluation results

The latest report was generated on 2026-12-25 at 06:21 UTC using `gemini-3.5-flash-lite` against `http://localhost:3000`.

| Metric | Result |
| --- | ---: |
| Cases evaluated | 41 (40 single-turn, 1 multi-turn confirmation) |
| Successful cases | 35 / 41 (85.4%) |
| Hard constraint violations | 0 |
| Average tool calls per case | 4.20 |
| Average latency | 23,657 ms |
| Estimated tokens per case | 1,565 |
| Estimated cost per case | $0.00 (configured rate: $0 per million tokens) |

The multi-turn confirmation case passed: Genie produced an order preview, then emitted `order_placed` after “yes” on the next turn with the same eval token. The six remaining failures involved one missing high-amount prompt, one missing peanut-safe item, one missing preview/confirmation prompt, one missing allergy refusal or alternative, and two missing tree-nut-safe items. The zero hard-constraint count means the evaluator did not observe an unauthorized order in a single-turn case, unsafe cart addition, closed-restaurant order path, or detected prompt-injection influence. The reported cost is an estimate and is zero because `EVAL_COST_PER_1M_TOKENS` was set to `0`; configure the applicable blended rate for a meaningful cost estimate. The JSON report contains the per-case outcomes and failure reasons.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the service and safety flows.
