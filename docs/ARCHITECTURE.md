# Architecture — Circlintel CIA (Intelligence Network OS)

## Overview

Circlintel **CIA** ("Intelligence Network OS") is a relationship-intelligence
dashboard for professional networkers and founders — it tracks contacts,
company hierarchies, strategic goals, and market signals, and layers an AI
assistant ("CIA Brain") on top.

The frontend is a **single-file SPA**: markup, styles, state, and rendering
logic all live in `Claude Apps and Websites.html`. There is no build step,
bundler, or persistence layer. Data lives in in-memory global JavaScript arrays
and is rendered into the DOM by string-template functions (no virtual DOM /
framework). A fixed `#topnav` sits above a centered `#app` container that holds
seven mutually-exclusive views, toggled by `showView()`. Two overlays sit
outside `#app`: a slide-in `#score-panel` (`toggleScorePanel()`) and a
`#cmd-overlay` command palette (`openCmd()` / ⌘K).

The one non-static piece is the **AI integration**: a thin Node/Express backend
(`server.js`) serves the HTML file and exposes a `/api/brain` proxy that holds
the `LLM_API_KEY` server-side and forwards chat requests to an open-source model
via any OpenAI-compatible Chat Completions API (Groq / OpenRouter / Together / a
local server). This keeps the key off the client — the browser only ever talks
to the same-origin proxy, never directly to the model provider.

## Screen Wireframe

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ #topnav (fixed, 52px)                                                          │
│ ┌──────┐ ┌─────────┐  Home  Network  Companies  Insights  Goals  AI  Map   │
│ │ LOGO │ │ Search  │  ───────────(#nav-* buttons → showView())────────────    │
│ └──────┘ └─────────┘                        [SCORE] [⌘K] [🔔3] [AS avatar]   │
└──────────────────────────────────────────────────────────────────────────────┘
┌──────────────────────────────── #app (max 1128px, centered) ─────┐  ┌─────────┐
│ ┌───────────────┐  ┌──────────────────────────────────────────┐ │  │#score-  │
│ │ FILTER        │  │ MAIN CONTENT AREA                        │ │  │ panel   │
│ │ SIDEBAR       │  │ (one of seven #view-* containers,        │ │  │(slide-in│
│ │ (buildFilter  │  │  toggled by showView())                  │ │  │ right,  │
│ │  Sidebar)     │  │                                          │ │  │ 320px)  │
│ │               │  │  #view-home / #view-network /            │ │  │         │
│ │ • profile     │  │  #view-companies / #view-insights /      │ │  │ • ring  │
│ │ • filters     │  │  #view-goals / #view-brain / #view-map   │ │  │ • bars  │
│ │ • quick acts  │  │                                          │ │  │ • intel │
│ │ • field intel │  │                                          │ │  │ toggle- │
│ └───────────────┘  └──────────────────────────────────────────┘ │  │ Score-  │
│                                                                   │  │ Panel() │
└───────────────────────────────────────────────────────────────────┘  └─────────┘

        ┌─────────── #cmd-overlay (command palette, ⌘K / openCmd()) ───────────┐
        │  🔍 [ Search contacts, companies, navigate... ]              [ESC]   │
        │  ─────────────────────────────────────────────────────────────────  │
        │  🏠 Home   👥 My Network   👤 <contacts>   🏢 <companies> ...        │
        │  (renderCmdList() — nav + contacts + companies, filtered by query)   │
        └─────────────────────────────────────────────────────────────────────┘
```

## Architecture Diagram

```mermaid
graph TD
    subgraph UI["UI Layer (DOM)"]
        topnav["#topnav (nav buttons, search)"]
        views["#view-home / #view-network / #view-companies / #view-insights / #view-goals / #view-brain / #view-map"]
        scorePanel["#score-panel"]
        cmdOverlay["#cmd-overlay (command palette)"]
    end

    subgraph Controller["Controller / Router"]
        showView["showView()"]
        toggleScorePanel["toggleScorePanel()"]
        openCmd["openCmd() / closeCmd()"]
        handleSearch["handleSearch()"]
    end

    subgraph Rendering["Rendering Engine (string templates)"]
        renderAll["renderAll()"]
        renderNetwork["renderNetwork()"]
        renderCompanies["renderCompanies()"]
        buildFilterSidebar["buildFilterSidebar()"]
        others["renderInsights() / renderGoals() / renderMap() / renderCmdList()"]
    end

    subgraph State["Global State (in-memory arrays)"]
        contacts["contacts[]"]
        companies["companies[]"]
        goals["goals[]"]
        signals["signals[]"]
    end

    subgraph AI["AI Integration"]
        sendBrain["sendBrain() (client)"]
        proxy["Backend proxy (server.js POST /api/brain)"]
        anthropic["OpenAI-compatible OSS model API (POST /chat/completions)"]
    end

    topnav --> showView
    topnav --> toggleScorePanel
    topnav --> openCmd
    topnav --> handleSearch

    showView --> renderNetwork
    showView --> renderCompanies
    showView --> buildFilterSidebar
    showView --> others
    showView --> views

    toggleScorePanel --> scorePanel
    openCmd --> cmdOverlay
    openCmd --> others
    handleSearch --> renderNetwork

    renderAll --> buildFilterSidebar
    renderAll --> renderNetwork

    renderNetwork --> views
    renderCompanies --> views
    buildFilterSidebar --> views
    others --> views
    others --> cmdOverlay

    renderNetwork --> contacts
    renderCompanies --> companies
    buildFilterSidebar --> contacts
    buildFilterSidebar --> signals
    others --> goals
    others --> signals

    views --> sendBrain
    sendBrain --> contacts
    sendBrain --> goals
    sendBrain --> proxy
    proxy --> anthropic
    sendBrain --> views
```

## View → Container → Render Function

The seven views are mutually-exclusive `<div>`s inside `#app`. `showView(v)`
hides all `#view-*` elements, shows `#view-<v>` (using `display:flex` for
`brain`, `display:block` otherwise), marks the matching `#nav-<v>` button
active, sets `currentView`, and calls the appropriate render function.

| Nav view    | `showView()` arg | Container id       | Render function(s)                                   |
|-------------|------------------|--------------------|------------------------------------------------------|
| Home        | `home`           | `#view-home`       | `buildFilterSidebar('filter-sidebar-home')` (mostly static markup) |
| My Network  | `network`        | `#view-network`    | `renderNetwork()` + `buildFilterSidebar('filter-sidebar-network')` |
| Companies   | `companies`      | `#view-companies`  | `renderCompanies()`                                  |
| Insights    | `insights`       | `#view-insights`   | `renderInsights()`                                   |
| Goals       | `goals`          | `#view-goals`      | `renderGoals()`                                      |
| Ask AI      | `brain`          | `#view-brain`      | chat UI driven by `sendBrain()` (no list-render fn)  |
| Network Map | `map`            | `#view-map`        | `renderMap()`                                        |

`renderAll()` is a convenience aggregator that rebuilds both filter sidebars and
re-renders the network table; it is invoked by filter mutations
(`setTypeFilter`, `setCityFilter`, `toggleHub`).

## Global State

All application data is held in module-scoped globals in the `<script>` block:

- **`contacts`** (`let`, 14 records `c1`–`c14`) — people in the network. Each:
  `id, name, title, org, orgId, type, city, area, warmth (HOT|WARM|COLD),
  score, fresh, avatar, pending, mutuals, notes, interactions[]`.
- **`companies`** (`let`, records `o1`…) — organizations. Each:
  `id, name, type, city, area, signal, note, hierarchy[]` where each hierarchy
  node is `{id, name, title, level, levelLabel, contactId}`.
- **`goals`** (`let`, `g1`–`g3`) — strategic targets. Each:
  `id, title, category, progress, due, nextAction, tags[], signalTags[]`.
- **`signals`** (`const`, `s1`–`s4`) — market/external events. Each:
  `id, warmth, icon, title, body, tag, time`.

Auxiliary UI state (also globals): `currentView`, `networkView`, `cityFilter`,
`typeFilter`, `companyFilter`, `expandedCompany`, `searchQ`, `scorePanelOpen`.

## AI Integration (`sendBrain()`)

The "Ask AI" view wires an input (`#brain-input`, Enter key) to the async
`sendBrain()` function. The request flows **client → backend proxy → OSS model
provider** so the API key never reaches the browser.

### Client (`sendBrain()` in the SPA)

- **Endpoint:** `POST /api/brain` (same-origin; `BRAIN_ENDPOINT` in the CONFIG
  block). No API key or auth header is sent from the browser.
- **Body:** `{ system: ctx, messages: [{ role: 'user', content: q }] }`
  (`q` = trimmed user input).
- **System prompt (`ctx`)** — built client-side by serializing local state into
  the prompt (manual context injection). It states the assistant persona ("You
  are CIA Brain inside Circlintel..."), the user identity (Amrik Singh, Founder
  of Axternal Dynamics), then injects `contacts.slice(0,8)` mapped to
  `{name, type, warmth, score, org}` as JSON (truncated to 600 chars) plus the
  `goals` titles, and instructs the model to "Answer in 2-4 sharp analyst
  sentences. Name specific contacts when relevant."
- **Response handling:** reads `d.content?.[0]?.text` (falls back to
  `'No response.'`) and swaps the "Analyzing..." typing indicator for the
  answer bubble. On a non-OK response or thrown error it renders "Connection
   error. Check Groq API key." (The proxy normalizes the provider reply into
  this `{ content: [{ text }] }` shape, so the client is provider-agnostic.)

### Backend proxy (`server.js`)

A minimal Node/Express server that (a) serves the static SPA and (b) exposes the
`/api/brain` proxy:

- Reads `LLM_API_KEY` from the environment; returns HTTP 500 if unset. Provider
  is configurable via `LLM_BASE_URL` (default `https://api.groq.com/openai/v1`),
  `LLM_MODEL` (default `llama-3.3-70b-versatile`), and `LLM_MAX_TOKENS`
  (default `1000`).
- Prepends `system` as a `{ role: 'system' }` message and forwards
  `{ model, max_tokens, messages }` to `POST ${LLM_BASE_URL}/chat/completions`
  with `Authorization: Bearer ${LLM_API_KEY}`.
- On upstream error, relays the provider's status + JSON. On success, maps
  `choices[0].message.content` into `{ content: [{ type: 'text', text }] }` so
  the SPA client contract is unchanged. Network failures return HTTP 502.

Run with `LLM_API_KEY=... npm start` (defaults to `http://localhost:3000`).

> **Security note:** because the key lives only in the server's environment and
> is injected on the server side, it is never shipped to or exposed in the
> browser. Do not commit the key; provide it via an environment variable.

### Proxy access controls (`/api/brain`, `/api/deployments`)

Both proxy routes share two guards (`apiGuards = [rateLimit, requireAuth]`) so
the server-side `LLM_API_KEY` cannot be trivially abused by any client that can
reach the server:

- **Rate limiting:** an in-memory, per-IP fixed-window limiter (no external
  dependency). Defaults to `RATE_LIMIT_MAX` (30) requests per
  `RATE_LIMIT_WINDOW_MS` (60000 ms); exceeding it returns HTTP 429 with a
  `Retry-After` header.
- **Optional caller auth:** when `API_ACCESS_TOKEN` is set, every proxy request
  must send `Authorization: Bearer <token>` or it gets HTTP 401. When the var is
  unset (the default), auth is a no-op so the same-origin SPA keeps working
  unchanged.

### Agent-deployment proxy (`/api/deployments`)

Mirrors `/api/brain`'s architecture (same guards, same server-side key model)
for creating an agent "deployment". OpenAI-compatible OSS providers have no
managed-agents API, so the route maps the deployment request onto a Chat
Completions call rather than a dedicated upstream endpoint.

- **Body:** `{ agent, environment_id, name, initial_events }`; returns HTTP 400
  unless `agent`, `environment_id`, `name`, and a non-empty `initial_events[]`
  are all present, and HTTP 500 if `LLM_API_KEY` is unset.
- **Mapping:** `agent`/`name`/`environment_id` seed a system prompt, and each
  `initial_events[]` entry becomes a chat turn (its `content[].text` parts are
  concatenated; `assistant.message` → `assistant`, everything else → `user`).
- Forwards to `POST ${LLM_BASE_URL}/chat/completions` and returns the same
  normalized `{ content: [{ text }] }` shape as `/api/brain` (HTTP 502 on
  network failure).
- **Client consumer:** the SPA exposes `createDeployment({ agent,
  environment_id, name, initial_events })` (`window.createDeployment`), which
  POSTs to the same-origin `DEPLOYMENTS_ENDPOINT` and throws on a non-OK status.
  No key ever reaches the browser.
