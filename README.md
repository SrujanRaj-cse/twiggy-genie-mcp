# Twiggy Genie

Twiggy is a food commerce API with a Gemini-powered, tool-using assistant. Restaurant and dish data live in `data/`; the API enforces diet, allergen, availability, budget, and order confirmation rules.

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

Run `npm run eval -w @twiggy/api`. Set `EVAL_BASE_URL` to target another API, `EVAL_CASES` to run 30–40 cases (default 40), `EVAL_TIMEOUT_MS` for the per-case timeout (default 120000), and `EVAL_COST_PER_1M_TOKENS` for a blended USD price. The script reads all 40 intents from `data/intents.json`, provisions one eval user per intent, calls Genie end-to-end, prints a summary and case failures, and writes `eval-results.json` at the repository root. The token count is an estimate from serialized SSE output and the intent text; cost is an estimate using the configured blended rate.

### Honest evaluation results

| Metric | Result |
| --- | ---: |
| Sample intents available | 40 |
| End-to-end runs completed in this checkout | Not run |
| Task success rate | Not measured |
| Hard constraint violations | Not measured; target 0 |
| Average tool calls per intent | Not measured |
| Average latency (ms) | Not measured |
| Estimated tokens / cost per intent | Not measured |

These are intentionally marked unmeasured until the seeded API and Gemini service are available and the evaluation script completes. The generated JSON report includes exact per-case failure reasons when run.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the service and safety flows.
