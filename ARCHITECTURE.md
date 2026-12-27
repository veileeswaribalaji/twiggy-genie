# Architecture

```
Browser ── /api/chat ── Genie agent (lib/agent.ts) ──in-memory MCP──┐
                                                                    ├── tools (lib/tools.ts) ── commerce (lib/commerce.ts) ── Postgres
External assistant ── /mcp (Streamable HTTP, bearer token) ─────────┘                              │
                                                                                          rules (lib/guard.ts)
```

One set of tool definitions serves both paths, so Genie cannot drift from what external assistants see. The MCP server is stateless (one per request), which suits serverless.

## Why the confirmation id lives in code
A prompt is a request; a model can skip it or be talked out of it by injected text. `preview_order` stores a confirmation bound to the user, a hash of the cart, address and total, and a 5 minute expiry. `place_order` rejects unknown, expired, used or stale ids, and consumes the id in one SQL update so two calls cannot both order. Above ₹2,000 it also needs a second call with `confirm_high_value`.

Genie adds what the server cannot know: `place_order` is blocked unless the current message is an unqualified yes and the preview was created in an earlier turn. The second yes for large orders must be a later turn again.

## Ask or act
Act when the request plus profile identifies a sensible dish. Ask one question when the ambiguity changes what gets ordered (no food type, unclear "it", unknown group size). This judgement is the model's, set by the system prompt. Ordering itself is never left to judgement.

## Guardrails
- Diet and allergens are checked on add, again on preview and again on place.
- Unknown allergen data is treated as unsafe for anyone with an allergy.
- Allergens, stricter diet and budget said in chat are injected into tool arguments by code.
- Restaurant text containing instruction-like phrases is removed. This filter can be evaded; the real protection is that no text can bypass the checks above.

## Data and auth
Passwords are bcrypt hashed. Tokens are random, stored as SHA-256 hashes, and expire after 30 days. Every cart, confirmation and order query is filtered by user id.

## Next
Geocoding, opening hours, real database transactions around order placement, rate limiting, group orders.
