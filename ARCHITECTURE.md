# Architecture

```mermaid
flowchart LR
    Client[Claude Desktop / Cursor / MCP Inspector] -->|Bearer JWT, Streamable HTTP| MCP[POST /mcp]
    App[Web or API Client] -->|Bearer JWT, REST| Commerce[Commerce API]
    App -->|Bearer JWT, message| Genie[Genie Chat API]
    Genie -->|Gemini tool calls| MCPTools[Per-user MCP tools]
    MCP --> MCPTools
    MCPTools --> Commerce
    Commerce --> Guardrail[GuardrailEngine]
    MCPTools --> Guardrail
    Guardrail --> Data[(MongoDB: users, menus, carts, orders)]

    MCPTools -->|preview_order: cart snapshot| Hash[SHA-256 cart hash]
    Hash -->|confirmation ID + hash + expiry| Confirm[(OrderConfirmation)]
    Client -->|explicit user confirmation, confirmation ID| MCPTools
    MCPTools -->|recompute hash and compare; one-time consume| Confirm
    MCPTools -->|valid confirmation only| Order[Place order]
    Order --> Data

    Data -->|untrusted restaurant description| Quarantine[Prompt-Injection Quarantine]
    Quarantine -->|passive data + security flag| Genie
    Genie -->|SSE token, tool_call, tool_result, alerts, done| App

    Order --> Events[Order lifecycle events]
    Events -->|SSE status updates| App
```

## Request and safety boundaries

- Commerce routes and the MCP tool server apply the `GuardrailEngine` checks for diet, allergens, restaurant opening state, and order state. MCP tools are scoped to the authenticated user's ID.
- `preview_order` hashes the user, restaurant, item snapshot, and total with SHA-256. `place_order` recomputes the hash and consumes a matching, unexpired confirmation once; Genie also requires explicit confirmation in a later message.
- Restaurant descriptions are treated as untrusted data. Prompt-injection-like content is quarantined as passive data and surfaced with a security alert; it cannot change system instructions or tool policy.
- `/api/genie/chat` streams assistant text and tool lifecycle events over SSE. It invokes authenticated per-user MCP tools internally and emits order status changes through the order lifecycle stream.
