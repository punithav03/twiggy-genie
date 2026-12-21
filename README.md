# Twiggy Genie

Order food from any AI assistant, over MCP.

Twiggy Genie is three parts running as one service:

| Part | Path | What it does |
|---|---|---|
| **Commerce API** | `/api` | Restaurants, menus, carts, orders and an order-status simulator, seeded from the dataset in `data/` |
| **MCP server** | `/mcp` | Remote (Streamable HTTP) MCP server with per-user bearer tokens |
| **Genie** | `/` | Twiggy's own web agent: streaming chat, visible tool calls, live cart |

Safety rules (diet, allergens, budget, order confirmation, prompt-injection handling) are enforced **in code**, below every caller. See [`docs/PRD.docx`](docs/PRD.docx) for the full requirements.

## Feature status

| Area | Status |
|---|---|
| Dataset load (120 restaurants, 3,000 dishes) | ✅ |
| Sign up, sign in, profile (diet, allergens, budget, address) | ✅ |
| `POST /api/eval/token` | ✅ |
| Search with filters and ETA, menus | ✅ |
| Cart with guardrails (closed, diet, allergen, one restaurant, limit) | ✅ |
| Prompt-injection filter on restaurant text | ✅ |
| Preview, confirmation id, place, track, cancel | ⏳ |
| MCP server (8 tools) | ⏳ |
| Genie web app and agent | ⏳ |
| Evals | ⏳ |

## Quick start

Requirements: Node.js 20+ and Docker.

```bash
npm install
cp .env.example .env        # then set POSTGRES_PASSWORD and use it in both database URLs
npm run setup               # starts Postgres in Docker, applies migrations, loads the dataset
npm run dev                 # http://localhost:3000
```

Run the tests (they use a separate `twiggy_test` database):

```bash
npm test
```

## Get a test token

`POST /api/eval/token` creates a fresh test user with the given profile and returns a bearer token for the API and the MCP server. Tokens expire after 24 hours.

```bash
curl -s -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"tgy_..."}
```

- `diet`: `veg`, `jain`, `eggetarian` or `nonveg`
- `allergens`: any of `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish` (common words such as "peanuts" or "milk" are understood)
- `city`: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai` or `Pune`
- `budget`: optional, rupees, default 500

Use it as `Authorization: Bearer <token>`:

```bash
curl -s "http://localhost:3000/api/restaurants?query=paneer&max_price=300" -H "Authorization: Bearer tgy_..."
```

## Project layout

```
apps/server      Express service: Commerce API, guardrails, auth (MCP and agent next)
apps/web         Genie web app
packages/shared  Domain vocabulary shared by server, web and evals
evals            Eval runner and results
data             Supplied dataset (ids unchanged)
docs             Requirements and diagrams
```
