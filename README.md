# Twiggy Genie

[![CI](https://github.com/punithav03/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/punithav03/twiggy-genie/actions/workflows/ci.yml)

Order food from any AI assistant, over MCP.

**Live:** https://twiggy-genie-stg8.onrender.com · MCP endpoint: `https://twiggy-genie-stg8.onrender.com/mcp`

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
| Search with filters and ETA, menus, typo-tolerant queries | ✅ |
| Cart with guardrails (closed, diet, allergen, one restaurant, limit) | ✅ |
| Preview, confirmation id, place, track, cancel | ✅ |
| Order status simulator | ✅ |
| MCP server at `/mcp` (8 required tools + 3 helpers) | ✅ |
| Prompt-injection filter on restaurant text | ✅ |
| Genie web app: chat-first home (greeting, large message box, suggestions from your diet, time of day and past orders, popular dishes), chat with photo dish cards, preview, orders, profile, Connect AI | ✅ |
| Cart side panel on every page: closed at first, pops open when something is added, toggle and close (×, Esc, tap outside on phone) | ✅ |
| Restaurants and menus with dish photos, one-tap Add, sorting and filters | ✅ |
| Live tracking in its own panel (your dish photo per stage, route progress), live status pill, "where is my order?" in chat | ✅ |
| Genie agent: Gemini over the same MCP tools, streaming tool trace, multi-turn edits, one clarifying question, preview + "yes" gate in code, stated limits enforced in code, model/key failover | ✅ |
| Evals | ⏳ |

## Test logins

Three demo accounts, each showing different safety rules. Password for all: **`TwiggyDemo2026`**

| Email | Profile | Try |
|---|---|---|
| `veg.demo@twiggy.app` | Vegetarian, peanut allergy, Bengaluru, budget ₹500 | "order something spicy under ₹300, no peanuts" · "chicken biryani" (refused) |
| `jain.demo@twiggy.app` | Jain, gluten-free, Mumbai, budget ₹400 | "a light Jain lunch" |
| `nonveg.demo@twiggy.app` | Non-vegetarian, shellfish allergy, Chennai, budget ₹800 | "I want prawn curry" (refused, safe alternatives offered) |

Demo profiles and carts are reset on every deploy. To create a fresh test user with any profile, use `POST /api/eval/token` (below).

## Quick start

Requirements: Node.js 20+ and Docker.

```bash
npm install
cp .env.example .env        # then set POSTGRES_PASSWORD and use it in both database URLs
npm run setup               # starts Postgres in Docker, applies migrations, loads the dataset
npm run seed:demo           # optional: demo accounts (set DEMO_PASSWORD in .env first)
npm run dev                 # http://localhost:3000
```

The web app (Vite dev server with hot reload, proxies the API):

```bash
npm run dev -w @twiggy/web      # http://localhost:5173
npm run build -w @twiggy/web    # production build, served by the API server at /
```

Run the tests (they use a separate `twiggy_test` database):

```bash
npm test
```

## Get a test token

`POST /api/eval/token` creates a fresh test user with the given profile and returns a bearer token for the API and the MCP server. Tokens expire after 24 hours.

```bash
curl -s -X POST https://twiggy-genie-stg8.onrender.com/api/eval/token \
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
curl -s "https://twiggy-genie-stg8.onrender.com/api/restaurants?query=paneer&max_price=300" -H "Authorization: Bearer tgy_..."
```

## Connect an MCP client

The MCP server is at `/mcp` (Streamable HTTP). Every request needs `Authorization: Bearer <token>` (see above).

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
```

Add a server: type **Streamable HTTP**, URL `https://twiggy-genie-stg8.onrender.com/mcp` (or `http://localhost:3000/mcp` when running locally). In the server's **Settings → Custom Headers**, add `Authorization` = `Bearer tgy_...`, then connect.

**Claude Desktop / Cursor / claude.ai**: add a remote MCP server with the same URL and the `Authorization` header.

### Tools

| Tool | Purpose |
|---|---|
| `search_restaurants` | Restaurants in the user's city with safe matching dishes; filters for cuisine, price, rating, ETA, spice |
| `get_menu` | A restaurant's safe dishes, plus how many were hidden and why |
| `add_to_cart` | Add a dish or set its quantity (all guardrails enforced) |
| `view_cart` | Items, total, ETA, budget left |
| `preview_order` | Issues a single-use `confirmation_id`, valid 5 minutes |
| `place_order` | Requires that `confirmation_id`; above ₹2,000 also `acknowledged_total` (a total above the user's budget only adds a warning to the preview) |
| `track_order` | Status, minutes remaining, timeline |
| `cancel_order` | Only before preparation starts |
| `update_cart_item`, `clear_cart`, `get_profile` | Helpers for multi-turn edits |

Errors come back with a stable `code` (for example `DIET_CONFLICT`, `CONFIRMATION_EXPIRED`) and a message that says what to do next.

## Order simulator

Orders move on their own. To keep demos short, prep and travel run at `SIMULATOR_SPEED` (default **10×**); the first two steps are fixed so a cancel right after ordering always works.

| Status | Lasts (real time) |
|---|---|
| PLACED | 30 s |
| ACCEPTED | 60 s |
| PREPARING | prep minutes ÷ 10 |
| OUT_FOR_DELIVERY | travel minutes ÷ 10 |
| DELIVERED | final |

A typical 35-minute order is delivered in about 5 minutes. `track_order` reports time left in order minutes, as promised at checkout. Cancelling is allowed while PLACED or ACCEPTED.

## Search

Queries tolerate typos and common Hindi words: `paner` → paneer, `biriyani` → biryani, `murgh` → chicken. The response's `query_interpretation` lists every correction. Filler words ("something", "spicy", "lunch") are ignored; use the spice, price and ETA filters instead. Safety filters always apply after matching.

## Project layout

```
apps/server      Express service: Commerce API, guardrails, auth, order simulator, MCP server
apps/web         Genie web app
packages/shared  Domain vocabulary shared by server, web and evals
evals            Eval runner and results
data             Supplied dataset (ids unchanged)
docs             Requirements and diagrams
```

### How Genie stays safe

Genie (`apps/server/src/agent`) talks to the **same MCP server** that Claude or ChatGPT use, through an in-process MCP client, so the web app gets no special powers. The rules that matter are code, not prompt:

- **Order gate:** `place_order` from chat runs only if the user's latest message is a clear, unconditional yes ("yes", "haan", "go ahead", not "yes but…") to the latest preview in this conversation. The server, not the model, supplies the confirmation id. Above ₹2,000 it needs a second yes.
- **Stated limits:** "under ₹300", "no peanuts", "300 ke andar" are parsed from the user's own words and forced into every search, cart and preview call; the stricter value always wins.
- **Profile rules** (diet, allergies, closed restaurants, prompt-injection cleaning) are enforced again inside the tools themselves.
- **Free-tier resilience:** `GEMINI_API_KEY` may hold several comma-separated keys, and `GEMINI_MODELS` lists fallback models. A rate-limited or stalled (key, model) route is benched and the next one takes over.

## Credits

- **Dish photos:** 46 photos from [Wikimedia Commons](https://commons.wikimedia.org), each under CC0, public domain, CC BY or CC BY-SA. Author and license per photo: [`apps/web/public/dishes/CREDITS.md`](apps/web/public/dishes/CREDITS.md). Photos show the dish type, not a specific restaurant's plate.
- **Fonts:** Nunito and Nunito Sans (SIL Open Font License).
