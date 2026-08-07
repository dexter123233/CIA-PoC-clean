# CIA

Circlintel CIA — Intelligence Network OS, a relationship-intelligence dashboard.
The UI is a single-file SPA (`Claude Apps and Websites.html`) served by a thin
Node/Express backend (`server.js`) that proxies the AI ("CIA Brain") requests to
an open-source model via any OpenAI-compatible Chat Completions API
(Groq / OpenRouter / Together / a local server), keeping the API key server-side.

## Running

```bash
npm install
LLM_API_KEY=... npm start
```

Then open http://localhost:3000. The `LLM_API_KEY` stays on the server and is
never exposed to the browser.

### Configuration

| Env var | Default | Purpose |
|---|---|---|
| `LLM_API_KEY` | — (required) | API key for the OpenAI-compatible provider |
| `LLM_BASE_URL` | `https://api.groq.com/openai/v1` | Provider base URL (e.g. `https://openrouter.ai/api/v1`) |
| `LLM_MODEL` | `llama-3.3-70b-versatile` | Open-source model id |
| `LLM_MAX_TOKENS` | `1000` | Max completion tokens |

The proxy forwards `POST ${LLM_BASE_URL}/chat/completions` and normalizes the
reply into the shape the SPA expects, so the frontend needs no changes.

The server also exposes `POST /api/deployments` — an agent-"deployment" proxy
that reuses the same server-side key model (OSS providers have no managed-agents
API, so it maps the request onto a Chat Completions call). Both proxy routes are
per-IP rate limited (`RATE_LIMIT_MAX` requests per `RATE_LIMIT_WINDOW_MS`,
default 30/60s → HTTP 429). Set `API_ACCESS_TOKEN` to also require
`Authorization: Bearer <token>` on the proxy routes (unset by default, so the
same-origin SPA works out of the box).

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — overview, screen wireframe, architecture diagram, view map, global state, and AI integration (client + backend proxy).
# Clean repo Fri Aug  7 05:59:19 AM IST 2026
