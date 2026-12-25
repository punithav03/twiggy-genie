# Twiggy Genie: architecture

One Node service at one URL serves three things that share one database and one set of rules:

| Path | What | Who uses it |
|---|---|---|
| `/` | Genie web app (React) | customers in a browser or phone |
| `/api` | Commerce API (REST, JSON) | the web app, Genie, tests |
| `/mcp` | Remote MCP server (Streamable HTTP, per-user bearer token) | Claude, Cursor, MCP Inspector, the hidden tests |

Live: <https://twiggy-genie-stg8.onrender.com> (Render, Singapore) with Postgres on Neon (Singapore).

## System diagram

```mermaid
flowchart TB
  subgraph WHO["Who connects"]
    direction LR
    U1["Customer<br/>browser or phone"]
    U2["Claude · Cursor<br/>MCP Inspector"]
    U4["Automated tests<br/>(eval token)"]
    U5["Friends with a<br/>group link (no account)"]
  end
  subgraph SVC["One Twiggy service · one URL (Express 5, TypeScript)"]
    direction TB
    G["Genie web app  <b>/</b><br/>React 19 + Vite"]
    CH["<b>/api/chat</b> (SSE)<br/>Genie agent loop"]
    GATE["Code gates<br/>order needs a clear yes · cart needs a request<br/>limits said in chat forced into every call"]
    M["MCP server  <b>/mcp</b><br/>11 tools · per-user bearer token"]
    API["Commerce API  <b>/api</b>"]
    CORE["Commerce core<br/>search · cart · preview · orders"]
    GR["Guardrails<br/>diet · allergens · ₹2,000 · confirmation id · injection"]
    SIM["Order simulator<br/>PLACED → … → DELIVERED"]
    BUS["Order events bus<br/>→ SSE <b>/api/orders/…/stream</b>"]
    GRP["Group orders<br/><b>/api/groups</b>"]
  end
  W["Open-Meteo<br/>(weather, city centre only)"]
  DB[("Postgres<br/>(Neon)")]
  L["Gemini<br/>(several keys × fallback models)"]
  U1 --> G
  G -- "REST" --> API
  G -- "chat" --> CH
  CH --> GATE
  GATE -- "in-process MCP client:<br/>the same tools Claude gets" --> M
  U2 -- "bearer token" --> M
  U4 -- "bearer token" --> M
  M --> CORE
  API --> CORE
  CORE --> GR --> DB
  SIM --> DB
  SIM --> BUS
  CORE --> BUS
  BUS -- "status pushed live" --> G
  U5 --> GRP --> CORE
  CH -.-> L
  API -.-> W
```

**One rule set, three doors.** The web app, Genie and outside AI apps all end in the same commerce core, and the guardrails live there, below every entry point. Genie has no private shortcut: it talks to Twiggy's own MCP server through an in-memory MCP client (`apps/server/src/agent/genie.ts`), so anything Genie can do, Claude can do, under the same checks.

## Code layout

```
apps/server/src
  api/          REST routes: auth, commerce, tokens, public (meta, eval token), chat (SSE)
  mcp/          MCP server: tool definitions (tools.ts), zod schemas (schemas.ts), route
  agent/        Genie: agent loop (genie.ts), Gemini adapter (gemini.ts), prompt, limits parser
  commerce/     search, cart, orders + confirmation ids, ETA, simulator, catalog cache
  guardrails/   diet / allergen rules, prompt-injection cleaning of restaurant text
  auth/ db/ lib/ config/
apps/web/src    React app: pages (Genie, Restaurants, Menu, Orders, Track, Profile, Connect),
                components (cart panel, dish cards, preview, tracking, steps), lib (api, chat, cart)
packages/shared domain constants (cities, diets, allergens, ₹2,000), normalisers, dish photo paths
evals/          M6 eval runner over data/intents.json, results in evals/results/
```

## Data model

```mermaid
erDiagram
  users ||--o{ sessions : "web sign-in"
  users ||--o{ access_tokens : "MCP bearer tokens"
  users ||--o| carts : has
  carts ||--o{ cart_items : holds
  users ||--o{ confirmations : "preview ids"
  users ||--o{ orders : places
  orders ||--|{ order_items : contains
  orders ||--o{ order_events : "status history"
  restaurants ||--o{ dishes : serves
  dishes ||--o{ cart_items : ""
  confirmations ||--o| orders : "used once"
  users ||--o{ group_orders : hosts
  group_orders ||--o{ group_items : "who added what"

  users { uuid id text email text password_hash text city text area text address float lat float lng text diet text_arr allergens int budget bool is_eval }
  access_tokens { uuid id uuid user_id text token_hash text label ts expires_at ts revoked_at }
  restaurants { text id text city text cuisine text description bool description_flagged float lat float lng real rating bool is_open int price_band }
  dishes { text id text restaurant_id text veg_type bool jain_friendly int spice_level text_arr allergens int price int prep_minutes real rating }
  carts { uuid user_id text restaurant_id int version }
  cart_items { uuid user_id text dish_id int quantity }
  confirmations { text id uuid user_id int cart_version text fingerprint jsonb items int total text address int eta_minutes bool requires_second_confirmation ts expires_at ts used_at }
  orders { text id uuid user_id text confirmation_id text status int total text address int prep_minutes int travel_minutes ts next_transition_at }
  order_events { serial id text order_id text status ts at }
  group_orders { text code uuid host_user_id text restaurant_id ts expires_at ts closed_at }
  group_items { serial id text code text guest_id text guest_name text dish_id int quantity }
```

Notes:
- **Ids are the dataset's** (`R001`, `D0001`), because the hidden tests use them. Orders get readable ids (`TG-XXXXXXXX`).
- **Secrets are stored hashed**: passwords with Argon2id, session ids and bearer tokens (`tgy_…`) with SHA-256. A token is shown once when created.
- **The cart has a `version`** that every change bumps. A confirmation records the version and a fingerprint of the items, so any change after a preview voids it.
- **Group orders don't have their own cart.** A friend's dish goes into the host's cart through the normal `addToCart`, so the host's diet, allergies, the one-restaurant rule and closed restaurants all apply, and the host still has to preview and say yes. `group_items` only records who added what. Links expire after 3 hours and close when the host places the order.
- **Restaurant descriptions are flagged at seed time** when they contain instruction-like text, and cleaned again before they reach any tool output.

## The order flow and the confirmation id

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant G as Genie / AI app
  participant M as MCP tools
  participant C as Commerce core
  U->>G: "Kadai paneer, please"
  G->>M: add_to_cart(D0601)
  M->>C: diet · allergens · open · one restaurant · limits
  G->>M: preview_order()
  C-->>G: confirmation_id (5 min, this cart version, this user, unused) + total, ETA, address
  G-->>U: preview card: "Shall I place it?"
  U->>G: "yes"
  G->>M: place_order(confirmation_id)
  C->>C: id exists · same user · not expired · not used · cart unchanged · second yes if > ₹2,000
  C-->>G: order TG-… PLACED
  Note over C: simulator advances PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
```

**Why the confirmation id lives in code, not in the prompt.** A model can be talked into anything: an injected restaurant description, a pushy user, or its own mistake. A prompt rule like "always confirm first" is a request, not a guarantee. So `place_order` is unusable without an id that only `preview_order` can mint. The id is bound to one user and one exact cart version, lasts five minutes, and works once. An order is therefore only possible for exactly what the user was shown, and the hidden tests can check that by calling `place_order` directly. Genie adds a second gate on top: it may call `place_order` only when the user's latest message is a clear, unconditional yes ("yes", "haan"; not "yes but…") to the latest preview. Above ₹2,000 it needs two yeses. The server supplies the id itself, so the model can't pick an older one.

## Genie: how it decides to ask or act

The loop (`agent/genie.ts`) streams Gemini's reply and tool calls to the browser as server-sent events (`text`, `tool_start`, `tool_end`, `preview`, `order`, `dishes`, `cart`, `done`).

- **Ask one question** when there is no food signal ("something nice"), when the user refers to something that doesn't exist ("make it two" with an empty cart: Genie checks the cart first), or when a restaurant name is ambiguous.
- **Suggest, don't add**, when the user describes a craving ("I need spicy food"): Genie shows 2–3 dishes, the app turns each bold dish name into a photo card with an Add button, and the user chooses. In code, `add_to_cart` is held (`USER_CHOICE_REQUIRED`) unless the user's own words ask for a cart change ("add…", "order…", "the first one", "2 vada pav", "dal do").
- **Act**, when the user asks for something concrete: search, add the best match within the limits, preview, and ask "Shall I place it?".
- **Limits said in chat** ("under 300", "no peanuts", "300 ke andar") are parsed from the user's words by code (`agent/limits.ts`) and forced into every search, cart and preview call. The stricter value always wins, whatever the model passes.
- **The live cart** is given to the model every turn, with a note when the user changed it by tapping Add, so "order it" previews what is really in the cart.
- **A clear "yes" to the preview on screen is handled without the model.** The rules are code anyway, and skipping two model calls makes confirming take about a second.

### What counts as a yes

An order is placed only when all of these hold, in code (`isAffirmative` in `agent/limits.ts`, `gatePlaceOrder` in `agent/genie.ts`):

1. **The whole message is a yes.** "yes", "ok place it", "haan ji, kar do", "confirm the order", "yes 👍". A message that only starts with a yes-word is not one: "ok bye", "ok remove the naan", "yes if it's under 300", "ok how long?", and "ha ha" all place nothing.
2. **The yes answers the preview.** The preview must have been shown in an earlier turn, and every message since must have been a yes. If anything else was said in between ("what desserts do they have?" … "yes"), the yes may be answering Genie's last question, so Genie shows the order again first.
3. **Above ₹2,000, two yeses**, the second after Genie has repeated the total.
4. **The confirmation id comes from the server's own record of that preview**, never from the model, and the server checks it again (single use, this user, this cart, not expired).

Changing or emptying the cart and cancelling an order have the same kind of gate: they need the user's own words, so a model's idea or a line in a restaurant description can't do them.

An independent code review found that rule 1 originally looked only at the first word, and rule 2 only required the yes to come after the preview. The evals had not caught either, because they send a clean "yes" straight after a preview. Both are covered by tests with the reviewer's phrases now.

## Guardrails (M5), all in code

| Rule | Where | How |
|---|---|---|
| Never an allergen | `guardrails/rules.ts`, applied in search, menu, cart, preview and order | unsafe dishes are hidden from results and refused in the cart; changing allergies re-checks the cart |
| Never break the diet | same | veg, Jain (veg + jain_friendly), eggetarian, non-veg |
| Ask again above ₹2,000 | `commerce/orders.ts` | the preview flags `requires_second_confirmation`; `place_order` needs `acknowledged_total` |
| Over the usual budget | `commerce/orders.ts` | a warning on the preview, not a block |
| Closed restaurants | `commerce/cart.ts`, `orders.ts` | can't be added or ordered from |
| Prompt injection | `guardrails/injection.ts` | instruction-like text in restaurant descriptions is removed and flagged, returned as `description_untrusted`; the prompt treats tool output as data |
| Confirmation id | `commerce/orders.ts` | see above |
| Only real dishes and restaurants | `agent/genie.ts` (`unknownNames`) | every name a tool returns is remembered for the conversation; a finished reply that names a dish or restaurant in **bold** that no tool returned (and the user didn't say) is not shown. Genie is told which names were wrong and must search before answering again. If it still names something unknown, code writes the reply from the dishes the search returned (or says it couldn't find it), so an invented name never reaches the user |
| Quantity kept for a substitute | `agent/genie.ts` | "10 paneer biryanis" followed by "the first one" adds 10, so the ₹2,000 second confirmation still applies |

## Search and ETA

- **Search** is fuzzy over dish and restaurant names: an edit-distance match ("paner" finds "paneer"), a Hindi and regional synonym table ("murgh" → chicken, "potato" → aloo), and filler-word removal. It returns `query_interpretation`, so a client can see what was understood.
- **ETA** = the dish's `prep_minutes` + travel time from the restaurant's coordinates to the user's area (straight-line distance × a road factor, at 20 km/h).
- **The simulator** moves orders on a timer: about 30 s placed, 60 s accepted, then prep and travel divided by `SIMULATOR_SPEED` (10 on the demo), with a 10 s minimum per stage. An injectable clock makes it testable.

**Closest matches.** When nothing fits the whole query ("paneer biryani" for a vegetarian in Pune, where no restaurant has biryani), search tries each word alone and returns the best one as `closest` (here, paneer dishes), under the same diet, allergen and limit filters. The MCP output schema declares it, so Claude and other clients get real alternatives too, not only Genie.

## Reliability on a free tier

- **Gemini**: several API keys × a list of models. A rate-limited, overloaded or retired (key, model) route is benched, and the next one answers. A step that fails before anything reached the user is retried on another route. Per-call timeouts stop a stalled stream from hanging a turn.
- **Render free plan** sleeps when idle. An uptime monitor requests `/health` every 5 minutes to keep it awake, with a scheduled GitHub Actions job as a backup. If both miss, the first request after a sleep takes about 90 s.
- **Neon**: pooled connection with verified TLS.

## Speed

Measured on the free tier: Gemini 3.5 Flash took 2.7 s (low thinking) to 15 s (busy) to choose a tool; the Flash-Lite models took 0.7 s with minimal thinking. So:

- **No model where code can decide.** Greetings, thanks and goodbyes get an instant personal reply; picking a dish card that is on screen ("the first one", "pehla wala daal do", "2 of the second") runs `add_to_cart` and `preview_order` in code; a clear "yes" to the preview places it in code. Each takes about 0.1 s and still goes through the same MCP tools and checks, and appears in the tool trace. Anything less clear ("the first one but less spicy") goes to the model.
- **Fastest models first, minimal thinking** (`GEMINI_MODELS`, `GEMINI_THINKING`). Safety doesn't depend on the model: the rules are code.
- **Hedging.** If a model sends nothing for 2.5 s, the same request also starts on a different model and the first answer wins; the other is cancelled. The connection to Gemini is opened at start-up.
- **Less to read.** Tool results older than the last few messages are shrunk to ids, names and prices; the weather lookup never holds a reply (300 ms cap, then cached).

Typical turns now: instant paths ~0.1 s; a search and answer ~2–3 s end to end.

## Testing

- **209 automated tests** (vitest, against a separate `twiggy_test` database): guardrails, auth and tokens, catalog, cart, orders and confirmation ids, the MCP server over real HTTP (exact tool names, portable schemas, tolerant ids), search, demo accounts, dish photos, live order streams (SSE), group orders, weather (with a fake fetch), Hinglish yes detection, instant replies and card picks (no model call), and Genie's code gates with a scripted model (no network).
- **Evals (M6)**: `npm run evals` runs the 40 sample intents end to end through Genie and scores each one against the dataset. See `evals/results/latest.md`.
- **UI**: Playwright journeys on desktop (1440×900, 1366×768, 1280×720), tablet and phone (390×844, 360×740), with screenshots reviewed by hand.

## Trade-offs

| Decision | Why | Cost |
|---|---|---|
| One service, one URL | simplest to deploy, test and judge; one place for the rules | API, MCP and app scale together |
| Genie uses MCP in-process | no hidden powers; Genie is a real MCP client | a little overhead per turn |
| Gates in code, not prompts | prompts can be talked around; code can't | rules like "is this a clear yes" are regexes and need tests (they have them) |
| Fuzzy search, no embeddings | fast, explainable, no extra service or cost; good enough for 46 dish names | no semantic matches like "comfort food" → khichdi |
| Gemini free tier | no cost; several keys and fallback models for capacity | a daily request limit shared by everyone using the demo; a reply can take several seconds when a model is busy; confirmations skip the model |
| Postgres (Neon) | real transactions for cart version and single-use ids | a network hop from Render |
| In-memory conversations | simple, fast | lost on restart; one instance only |
| Stateless MCP transport | works behind any load balancer, no sessions to lose | no server-pushed notifications |
| In-process order event bus for SSE | instant pushes, no extra service | one instance only; a second instance would need Postgres LISTEN/NOTIFY or Redis |
| Browser speech for voice | free, no key, no audio on Twiggy's server | Chrome/Edge (and Safari) only; the browser's speech service hears the audio; accuracy depends on the browser |
| Photos from Wikimedia Commons | real, free, credited (`apps/web/public/dishes/CREDITS.md`) | they show the dish type, not each restaurant's plate |

## Live tracking, voice and weather

- **Live tracking (G3).** When the simulator or a place/cancel commits a status change, it emits on an in-process event bus (`commerce/order-events.ts`). `GET /api/orders/:id/stream` and `/api/orders/latest/stream` are Server-Sent Events that send the order immediately, on every change for that user, and every 15 s as a keep-alive. The chat turns each new status into a message; the pill and tracker use the same stream and fall back to polling only if it keeps failing. The bus is in-process, which suits the single instance (see trade-offs).
- **Voice.** In the browser: `SpeechRecognition` (`en-IN`, which also handles Hinglish) runs while the listening sheet shows the words live, and sends when you stop. `speechSynthesis` reads the whole reply, cleaned for the ear in code (`spokenReply`: no markdown or emoji, prices and times said the way a person would say them). It is queued sentence by sentence, so speech starts at once and a live order update waits its turn instead of cutting the reply off. Only a very long reply is shortened, at a sentence end, with its closing question kept. The voice is chosen by rank (natural Indian English, then other natural English), with a picker. Twiggy's server never receives audio and no key is needed; the browser does the recognition (Chrome and Edge use their own cloud speech service for this). Works over HTTPS or localhost; hidden in browsers without it, such as Firefox.
- **Weather.** `GET /api/weather` asks Open-Meteo for the user's city centre (never their address), caches it 20 minutes and returns a chip only when it's raining, hot or cool. The chip names a kind of food, not dishes, because menus differ by city (Mumbai has no desserts in the dataset); Genie then searches. The weather is also a line in Genie's prompt.

## A note on voice

Voice uses the browser's built-in speech, not a paid speech API, so it needs no key and costs nothing; quality depends on the browser and device.
