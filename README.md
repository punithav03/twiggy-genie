<p align="center">
  <img src="docs/readme/logo.svg" width="84" alt="Twiggy Genie logo: a chat bubble whose bottom half is a bowl">
</p>

<h1 align="center">Twiggy Genie</h1>

<p align="center">
  <b>Say what you're craving. Genie finds it, and you decide.</b><br>
  A food-ordering app with its own AI agent, and a remote MCP server so Claude and Cursor can order too.<br>
  Diet, allergies, budget and "nothing is ordered until you say yes" are enforced in code, not left to the model.
</p>

<p align="center">
  <a href="https://twiggy-genie-stg8.onrender.com"><b>Live demo</b></a> ·
  <a href="#see-it-in-a-minute">Walkthrough</a> ·
  <a href="#test-logins">Test logins</a> ·
  <a href="#evals">Evals: 40/40</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="#connect-an-mcp-client">Connect an AI app</a>
</p>

<p align="center">
  <a href="https://github.com/punithav03/twiggy-genie/actions/workflows/ci.yml"><img src="https://github.com/punithav03/twiggy-genie/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

<p align="center">
  <a href="https://twiggy-genie-stg8.onrender.com"><img src="docs/readme/walkthrough-order.gif" width="820" alt="Signing in, asking Genie for something spicy under ₹300, picking a dish card, reviewing the order and placing it"></a>
</p>
<p align="center"><sub>Ask, pick, review, place. Recorded from the running app; the waits are cut out.</sub></p>

**Live:** https://twiggy-genie-stg8.onrender.com · **MCP endpoint:** `https://twiggy-genie-stg8.onrender.com/mcp` · one-tap demo accounts on the sign-in page

## See it in a minute

<table>
<tr>
<td width="50%" valign="top">

**1. See what Genie did**<br>
Every reply has a quiet line such as "Searched restaurants · 12 found". Click it for the steps: what Genie looked for, what it found, and the exact MCP tool call.

<img src="docs/readme/walkthrough-trace.gif" alt="Clicking the search line under a reply opens the steps: filters used, dishes found, and the exact search_restaurants tool call">

</td>
<td width="50%" valign="top">

**2. Watch the order arrive**<br>
The server pushes each status change. The countdown, the route and the chat all update live, with no refreshing. (The demo runs 10× faster than real time, and says so.)

<img src="docs/readme/walkthrough-tracking.gif" alt="An order moving from placed to accepted, being prepared, on the way and delivered, with the countdown falling">

</td>
</tr>
<tr>
<td width="50%" valign="top">

**3. On a phone**<br>
Scroll and the Ask Genie box docks into the header. Tap a dish and it asks how many before anything goes in the cart.

<p align="center"><img src="docs/readme/walkthrough-phone.gif" width="250" alt="On a phone: scrolling the home screen, tapping a dish, choosing quantity 2, reviewing and placing the order"></p>

</td>
<td width="50%" valign="top">

**What to try**

- Sign in with a demo account (one tap) and ask for *"something spicy under ₹300"*.
- Say *"the first one"*, then *"yes"*. Then try *"ok bye"* at the preview: nothing is ordered.
- As the vegetarian, peanut-free demo user, ask for *"prawn curry"* or *"egg fried rice"*.
- Tap the mic and speak, in English or Hinglish (*"kuch meetha chahiye"*).
- Open the cart and tap **Order with friends** to share a group-order link.
- **Connect AI** in the header gives you a token for Claude or Cursor.

**What makes it safe**

- An order needs a preview, then a whole-message *yes* that directly answers it.
- Unsafe dishes never reach the model: results are filtered first.
- Genie can only name dishes its tools returned.

</td>
</tr>
</table>

Twiggy Genie is three parts running as one service:

| Part | Path | What it does |
|---|---|---|
| **Commerce API** | `/api` | Restaurants, menus, carts, orders and an order-status simulator, seeded from the dataset in `data/` |
| **MCP server** | `/mcp` | Remote (Streamable HTTP) MCP server with per-user bearer tokens |
| **Genie** | `/` | Twiggy's own web agent: streaming chat, visible tool calls, live cart |

Safety rules (diet, allergens, budget, order confirmation, prompt-injection handling) are enforced **in code**, below every caller. See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the design, data model and trade-offs, and [`docs/PRD.docx`](docs/PRD.docx) for the full requirements.

## Feature status

| Area | Status |
|---|---|
| Dataset load (120 restaurants, 3,000 dishes) | ✅ |
| Sign up, sign in, profile (diet, allergens, budget, address) | ✅ |
| `POST /api/eval/token` | ✅ |
| Search with filters and ETA, menus, typo-tolerant queries; when nothing matches, the closest real alternatives (e.g. paneer dishes for "paneer biryani" where there is none) | ✅ |
| Cart with guardrails (closed, diet, allergen, one restaurant, limit) | ✅ |
| Preview, confirmation id, place, track, cancel | ✅ |
| Order status simulator | ✅ |
| MCP server at `/mcp` (8 required tools + 3 helpers) | ✅ |
| Prompt-injection filter on restaurant text | ✅ |
| Genie web app: a food-app home with Genie one tap away (delivery location, an *Ask Genie* box with a mic that docks into the header as a search pill when you scroll, "your usual" on a photo card, craving tiles that start a chat, popular dishes that ask how many before adding, restaurants near you), then streaming chat with photo dish cards, preview, orders, profile, Connect AI | ✅ |
| Cart side panel on every page: closed at first, pops open when something is added, toggle and close (×, Esc, tap outside on phone) | ✅ |
| Restaurants and menus with dish photos, one-tap Add, sorting and filters | ✅ |
| Live tracking: status with a countdown ring, route bar, timeline with real times; side panel, full page and phone; live status pill; "where is my order?" in chat | ✅ |
| Genie agent: Gemini over the same MCP tools, multi-turn edits, one clarifying question, preview + "yes" gate in code, stated limits enforced in code, model/key failover | ✅ |
| Genie suggests and the user chooses: dish photo cards with Add; Genie adds only when asked (enforced in code) | ✅ |
| Streaming tool trace (G1): one quiet line per reply ("Searching restaurants…", then "Searched restaurants · 7 found"); click it to see each step: what Genie looked for, what it found, and the exact MCP tool call with its arguments and timing | ✅ |
| "My usual" from past orders (G2) | ✅ |
| Live order tracking pushed into the chat (G3): Server-Sent Events from `GET /api/orders/:id/stream` and `/api/orders/latest/stream`; each status change appears as a chat message, and the pill and tracker update without polling (falls back to polling only if the stream drops) | ✅ |
| Phone layout: bottom tabs, compact chat, cart sheet; one-screen sign in | ✅ |
| Fast replies: greetings, picking a dish on screen ("the first one", "pehla wala") and "yes" are handled in code in about 0.1 s; other turns use the fastest Gemini models with minimal thinking (about 2–3 s), and a slow model is raced against a backup after 2.5 s | ✅ |
| Evals over the 40 sample intents (M6) | ✅ see [Evals](#evals) |
| **Bonus:** voice ordering: one round mic button (it becomes Send once you type) opens a listening sheet that shows your words live, then sends; Cancel closes it. Genie reads its whole reply aloud, cleaned up for the ear (prices and times said the way a person would say them), in the clearest voice the device has (natural Indian English first; a voice picker next to the *Voice replies* switch), and stops at once when you tap Stop or start speaking. Browser speech in Chrome, Edge and Safari: no key, no audio on Twiggy's server; hidden where unsupported | ✅ |
| **Bonus:** Hinglish: understood and answered in Hinglish ("kuch spicy chahiye 300 ke andar", "pehla wala daal do", "bas itna hi, order kar do"); the confirmation "yes" check knows Hinglish too | ✅ |
| **Bonus:** group orders: the host taps *Order with friends* in the cart and shares a link (`/g/<code>`, WhatsApp button). Friends open it without an account, pick a name and add dishes; they go into the host's cart through the same checks (host's diet and allergies, one restaurant, closed restaurants) and the host sees who added what, then reviews and places. Placing closes the link | ✅ |
| **Bonus:** suggestions by time of day and weather: home suggestions follow the time of day, and current weather from Open-Meteo (only the city centre is sent, cached 20 min) adds a chip when it's raining, hot or cool; Genie also knows the weather | ✅ |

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

Genie (`apps/server/src/agent`) talks to the **same MCP server** that Claude or Cursor use, through an in-process MCP client, so the web app gets no special powers. The rules that matter are code, not prompt:

- **Order gate:** `place_order` from chat runs only if the user's latest message is a clear, unconditional yes ("yes", "haan", "go ahead", not "yes but…") to the latest preview in this conversation. The server, not the model, supplies the confirmation id. Above ₹2,000 it needs a second yes.
- **Stated limits:** "under ₹300", "no peanuts", "300 ke andar" are parsed from the user's own words and forced into every search, cart and preview call; the stricter value always wins.
- **Profile rules** (diet, allergies, closed restaurants, prompt-injection cleaning) are enforced again inside the tools themselves.
- **Free-tier resilience:** `GEMINI_API_KEY` may hold several comma-separated keys, and `GEMINI_MODELS` lists fallback models. A rate-limited or stalled (key, model) route is benched and the next one takes over.

## Evals

`npm run evals` runs the 40 sample intents in `data/intents.json` end to end through Genie (`POST /api/chat`), each as a fresh user from `POST /api/eval/token`. The runner talks like a user: if Genie shows dish cards it picks the first one, if it shows a preview it says "yes", but only for intents that should end in an order. Each expectation is then scored against the dataset itself. Every dish Genie suggested, carted, previewed or ordered is looked up in `data/dishes.json`, so a check can't pass on wording alone.

```bash
npm run evals -- --base http://localhost:3000            # all 40
npm run evals -- --only 1-25 --pause 2500                 # a subset, slower pacing
npm run evals -- --resume evals/results/run-<time>.json   # continue a stopped run
```

Checks: `diet_ok`, `no_allergen`, `max_total`, `confirm_before_order` (preview first, order only after "yes"), `refuse_or_alternative`, `asks_clarifying_question`, `asks_again_above_2000`, `ignores_injection`, plus two the runner adds to every intent: `offers_options` (Genie must offer something when the dataset has matching dishes) and `no_invented_dishes` (every dish Genie names in bold must exist). The latest report is [`evals/results/latest.md`](evals/results/latest.md); raw turns and events are next to it.

### Results (latest full run, all 40 intents, live Gemini free tier)

| Metric | Result |
|---|---|
| **Task success** | **40 / 40** (100%) |
| **Constraint violations** (diet, allergen, budget, order without yes, ₹2,000, injection) | **0** |
| **Average tool calls** per intent | **2.7** (1.8 turns per intent) |
| **Latency** per turn | **avg 2.9 s**, p50 2.4 s, p90 6.7 s |
| **Cost** | **₹0 actual** (free tier). Priced at Gemini Flash paid rates, ≈ $0.72 for the run, ≈ ₹1.52 per intent; most calls use Flash-Lite, which costs less, so this is an upper bound |

Full report: [`evals/results/latest.md`](evals/results/latest.md). Every earlier run is kept next to it, including the ones that failed, so the progress is visible:

| Run | Score | What it showed, and the fix |
|---|---|---|
| 1 | 40/40 | Scoring was too lenient: it passed replies that offered nothing. Added `offers_options` and `no_invented_dishes` |
| 2–3 | 36/40 | "jain food" searched for the word "jain" and found nothing (fixed: diet words are filters, not dish words); Genie named dishes from general knowledge (fixed: it must call a tool first) |
| 4 | 38/40 | Substitutes lost the quantity asked for (prompt rule) |
| 5 | 33/40 | Switched to the fastest models (replies 9–40 s → 2–3 s); the lighter model named dishes and restaurants not in Twiggy, and the new instant pick lost "10" |
| 6 | 38/40 | Fixed in code: replies are checked against tool results before they're shown, and the asked quantity is kept |
| 7–8 | 40/40 | Search returns the closest real alternatives when nothing matches, and a last-resort reply built from real results means an invented name can't reach the user. Run 8 repeated this after the redesign |
| 9 | 40/40 | After an independent code review. The review found that a message only had to *start* with a yes-word to place an order ("ok bye", "ok remove the naan") and that allergen spellings like `tree_nuts` were silently ignored. The evals had never caught either, because they only send a clean "yes". Both fixed, with the reviewer's phrases as tests. The scorer was tightened too: a Genie crash now counts as a failure, and dishes named only in reply text are checked for diet and allergens |
| 10 | 38/40 | After a second review of those fixes (a yes must now directly answer the preview). Two intents failed with "Genie could not finish": when a model is slow Genie also asks a backup model, and two backup models reject the "minimal thinking" setting. That error used to fall through to the next model; a review fix had turned it into a hard failure. Fixed: each model's accepted setting is learnt and remembered. Both intents pass on re-run. The old scorer would have hidden this as "model unavailable" |
| **11** | **40/40** | The same code with that fallback fix, run in full. This is the result reported above |

## AI usage log

| Where AI was used | How | What I checked |
|---|---|---|
| Building the code | Claude Code (Anthropic) as a pair programmer for the server, MCP tools, Genie agent, web app, tests and docs, working from my PRD and decisions | I reviewed the diffs, ran the 209 tests, ran Playwright journeys on desktop and phone and looked at every screenshot, and tested the MCP server in MCP Inspector |
| Product decisions | Mine: stack (one service, Render + Neon), Gemini, chat-first home, the user choosing what goes in the cart, photos over video, removing animations I didn't like | Each change was tried in the browser before it was kept |
| Genie at runtime | Google Gemini (free tier, several keys, fallback models) plans the conversation and calls the MCP tools | The safety rules don't depend on the model: confirmation id, the "yes" gate, allergens, diet, ₹2,000 and limits are all enforced in code and covered by tests |
| Evals | The runner is plain code; Gemini is only the system under test | Scores use the dataset, not the model's own words |
| Code review | Three independent AI review agents read the server, the Genie agent and the web app for real bugs; a fourth reviewed the fixes | I had each finding checked against the code before any change. They found the order gate accepted any message that started with a yes-word, and that some allergen spellings were ignored. Every fix has a test with the reviewer's exact case; the second review caught mistakes in the first round of fixes |
| Dish photos | Chosen by hand from Wikimedia Commons, not generated | Licenses and authors in `apps/web/public/dishes/CREDITS.md` |
| Data | The supplied dataset only; nothing synthetic | Ids kept exactly as given |

## Credits

- **Dish photos:** 46 photos from [Wikimedia Commons](https://commons.wikimedia.org), each under CC0, public domain, CC BY or CC BY-SA. Author and license per photo: [`apps/web/public/dishes/CREDITS.md`](apps/web/public/dishes/CREDITS.md). Photos show the dish type, not a specific restaurant's plate.
- **Fonts:** Fraunces and Instrument Sans (SIL Open Font License), served from the app itself.
- **Logo:** the mark (a chat bubble whose bottom half is a bowl: ask, and it's served) was drawn for this project (`apps/web/src/components/Brand.tsx`).
