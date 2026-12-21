# PRD diagrams (Mermaid source)

Source for the figures in PRD.docx. Reuse in ARCHITECTURE.md.

## architecture

```mermaid
flowchart TB
  subgraph WHO["Who connects"]
    direction LR
    U1["Customer<br/>browser or phone"]
    U2["Claude Desktop · claude.ai<br/>Cursor · MCP Inspector"]
    U3["ChatGPT"]
    U4["Automated<br/>test harness"]
  end
  subgraph SVC["One Twiggy service · one URL"]
    direction TB
    G["Genie web app  <b>/</b>"]
    A["Genie agent<br/>LLM + conversation rules"]
    M["MCP server  <b>/mcp</b><br/>8 tools · per-user token"]
    API["Commerce API  <b>/api</b>"]
    GR["Guardrail layer<br/>diet · allergen · budget · confirmation · injection"]
    SIM["Order status<br/>simulator"]
  end
  DB[("Postgres (Neon)")]
  L["Gemini<br/>LLM"]
  V["Sarvam AI<br/>voice"]
  W["Open-Meteo<br/>weather"]
  U1 --> G
  U2 -- "bearer token" --> M
  U3 -- "OAuth" --> M
  U4 -- "eval token" --> M
  G --> A
  A -- "same MCP tools" --> M
  M --> API --> GR --> DB
  SIM --> DB
  A -.-> L
  G -.-> V
  A -.-> W
  class G,A,M,API,SIM core
  class GR guard
  class L,V,W ext
  class U1,U2,U3,U4 who

  classDef core fill:#FFF4EC,stroke:#EA580C,color:#0F172A
  classDef guard fill:#FEE2E2,stroke:#DC2626,color:#0F172A
  classDef ask fill:#E0F2FE,stroke:#0284C7,color:#0F172A
  classDef ok fill:#DCFCE7,stroke:#16A34A,color:#0F172A
  classDef ext fill:#F1F5F9,stroke:#64748B,color:#0F172A
  classDef who fill:#FFFFFF,stroke:#94A3B8,color:#0F172A
```

## screens

```mermaid
%%{init: {'themeVariables': {'fontSize':'21px'}, 'flowchart': {'rankSpacing': 26, 'nodeSpacing': 22, 'padding': 8}}}%%
flowchart TB
  SI["Sign in"] <--> SU["Sign up<br/>profile"]
  SI --> CH
  SU --> CH
  CH["<b>Genie chat + live cart</b>"]
  CH <--> O["My orders"]
  CH <--> P["Profile"]
  CH --> TR["Order tracking card"]
  O --> TR
  P <--> AI["Connect AI apps<br/>MCP URL · tokens"]
  CH --> GH["Group order<br/>host view"]
  GL["Shared group link"] --> GJ["Join group<br/>guest view"] --> GH
  OA["AI app asks to connect"] --> CO["Allow access<br/>OAuth consent"] --> SI
  class CH core
  class GL,OA who

  classDef core fill:#FFF4EC,stroke:#EA580C,color:#0F172A
  classDef guard fill:#FEE2E2,stroke:#DC2626,color:#0F172A
  classDef ask fill:#E0F2FE,stroke:#0284C7,color:#0F172A
  classDef ok fill:#DCFCE7,stroke:#16A34A,color:#0F172A
  classDef ext fill:#F1F5F9,stroke:#64748B,color:#0F172A
  classDef who fill:#FFFFFF,stroke:#94A3B8,color:#0F172A
```

## askact

```mermaid
%%{init: {'themeVariables': {'fontSize':'21px'}, 'flowchart': {'rankSpacing': 26, 'nodeSpacing': 22, 'padding': 8}}}%%
flowchart TB
  S(["User message · text or voice"]) --> U{"Clear enough to act?"}
  U -- "No: 'something nice',<br/>'make it two' with empty cart" --> Q["Ask ONE question<br/>with 2–3 quick options"]
  U -- "Yes" --> K["Build constraints<br/>profile + limits said in chat"]
  K --> SR["search_restaurants · get_menu<br/>unsafe dishes already removed"]
  SR --> F{"Any safe match?"}
  F -- "No" --> ALT["Say why · offer nearest<br/>safe alternative"]
  F -- "Yes" --> ADD["add_to_cart"]
  ADD --> CHK{"Code checks pass?"}
  CHK -- "No" --> ALT
  CHK -- "Yes" --> PV["Go to confirm and place"]
  class Q,ALT ask
  class CHK guard
  class PV ok

  classDef core fill:#FFF4EC,stroke:#EA580C,color:#0F172A
  classDef guard fill:#FEE2E2,stroke:#DC2626,color:#0F172A
  classDef ask fill:#E0F2FE,stroke:#0284C7,color:#0F172A
  classDef ok fill:#DCFCE7,stroke:#16A34A,color:#0F172A
  classDef ext fill:#F1F5F9,stroke:#64748B,color:#0F172A
  classDef who fill:#FFFFFF,stroke:#94A3B8,color:#0F172A
```

## confirmplace

```mermaid
%%{init: {'themeVariables': {'fontSize':'21px'}, 'flowchart': {'rankSpacing': 26, 'nodeSpacing': 22, 'padding': 8}}}%%
flowchart TB
  PV["preview_order<br/>→ confirmation id"] --> CARD["Preview card<br/>items · total · ETA · address"]
  CARD --> Y{"User reply"}
  Y -- "Change: 'make it two',<br/>'swap the paneer'" --> ED["Edit cart<br/>old id becomes void"] --> PV
  Y -- "No" --> KEEP["Keep cart · wait"]
  Y -- "Yes" --> HV{"Total above ₹2,000<br/>or above budget?"}
  HV -- "Yes" --> AG["Ask again<br/>'This is ₹X. Still place it?'"]
  AG --> Y2{"Second yes?"}
  Y2 -- "No" --> KEEP
  Y2 -- "Yes" --> PO
  HV -- "No" --> PO["place_order<br/>with confirmation id"]
  PO --> TRK["Live tracking in chat"]
  class AG ask
  class HV guard
  class PO,TRK ok

  classDef core fill:#FFF4EC,stroke:#EA580C,color:#0F172A
  classDef guard fill:#FEE2E2,stroke:#DC2626,color:#0F172A
  classDef ask fill:#E0F2FE,stroke:#0284C7,color:#0F172A
  classDef ok fill:#DCFCE7,stroke:#16A34A,color:#0F172A
  classDef ext fill:#F1F5F9,stroke:#64748B,color:#0F172A
  classDef who fill:#FFFFFF,stroke:#94A3B8,color:#0F172A
```

## confirmation

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant AI as AI app / Genie
  participant M as MCP + API
  participant DB as Database
  U->>AI: "Paneer roll, please"
  AI->>M: add_to_cart(D0012, 1)
  M->>DB: checks pass → save item
  AI->>M: preview_order()
  M->>DB: save confirmation<br/>(user, cart hash, 5 min, unused)
  M-->>AI: confirmation_id + preview
  AI-->>U: Preview card · "Place it?"
  U->>AI: "yes"
  AI->>M: place_order(confirmation_id)
  Note over M: Reject if missing, other user,<br/>expired, used, or cart changed
  M->>DB: create order · mark id used
  M-->>AI: order_id · PLACED · ETA
  AI-->>U: "Placed. About 32 min."
```

## lifecycle

```mermaid
%%{init: {'themeVariables': {'fontSize':'21px'}, 'flowchart': {'rankSpacing': 26, 'nodeSpacing': 22, 'padding': 8}}}%%
flowchart TB
  P["PLACED"] -->|"simulator"| A["ACCEPTED"]
  A -->|"simulator"| R["PREPARING"]
  R -->|"simulator"| O["OUT_FOR_DELIVERY"]
  O -->|"simulator"| D["DELIVERED"]
  P -->|"cancel_order"| X["CANCELLED"]
  A -->|"cancel_order"| X
  class P,A,R,O core
  class D ok
  class X guard

  classDef core fill:#FFF4EC,stroke:#EA580C,color:#0F172A
  classDef guard fill:#FEE2E2,stroke:#DC2626,color:#0F172A
  classDef ask fill:#E0F2FE,stroke:#0284C7,color:#0F172A
  classDef ok fill:#DCFCE7,stroke:#16A34A,color:#0F172A
  classDef ext fill:#F1F5F9,stroke:#64748B,color:#0F172A
  classDef who fill:#FFFFFF,stroke:#94A3B8,color:#0F172A
```

## datamodel

```mermaid
erDiagram
  USER ||--o{ ACCESS_TOKEN : has
  USER ||--o| CART : owns
  USER ||--o{ ORDER : places
  USER ||--o{ CONVERSATION : has
  CONVERSATION ||--o{ MESSAGE : contains
  RESTAURANT ||--o{ DISH : serves
  CART ||--o{ CART_ITEM : contains
  DISH ||--o{ CART_ITEM : "added as"
  CART ||--o{ CONFIRMATION : "previewed as"
  CONFIRMATION ||--o| ORDER : "used by"
  ORDER ||--o{ ORDER_ITEM : contains
  ORDER ||--o{ ORDER_EVENT : "status history"
  RESTAURANT ||--o{ ORDER : receives
  USER ||--o{ GROUP_ORDER : hosts
  GROUP_ORDER ||--o{ GROUP_MEMBER : has
```
