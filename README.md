# Bot Bridge

A general-purpose AI agent that lives in WhatsApp. Chat with it like you
would with ChatGPT or Claude: it researches the web, writes documents, makes
and edits images and videos, runs code, automates a browser, remembers facts
about you, and connects accounts — all from a WhatsApp chat.

Built on [Baileys](https://github.com/WhiskeySockets/Baileys) (WhatsApp Web),
with an agent loop, a skill system, and an MCP tool bridge.

## Features

- **Agent loop with tools** — native tool calling with a JSON fallback, so the
  model plans multi-step work instead of just answering.
- **Provider chain** — Anoman (primary) → Puter / Claude → Gemini (fallback).
  Add your own OpenAI-compatible provider by editing `providers/`.
- **Vision** — Moondream describes every incoming photo before the chat model
  answers, so image edits are real edits, not guesses.
- **Web research** — Exa search + Firecrawl extraction, plus a Playwright
  browser tool for pages that need JavaScript.
- **Media** — image generation and true image editing, video generation.
- **Documents** — read and create PDF, Word (.docx) and Excel (.xlsx) files.
- **Memory** — per-user facts and conversation history, stored as JSON.
  `remember` / `recall_memory` tools let the agent keep facts across restarts.
- **Skills** — a dynamic skill ecosystem (`skills/`): the agent can list,
  discover, install, audit, enable, disable and roll back skills at runtime.
- **MCP bridge** — `mcp-server.py` serves 5 tools over HTTP
  (`get_time`, `crypto_price`, `generate_password`, `qr_code`, `word_count`)
  and the bot reaches them through `agent/mcp-http-bridge.js`.
- **Per-user overrides** — give one user a different model, API key or system
  prompt via `PER_USER_MODEL` / `PER_USER_PROMPT` in `agent/core.js`.
- **Facebook connector** — read-only feed access plus an OAuth callback
  server (`connectors/`, `nginx-oauth.conf`).
- **Delivery** — documents and images the agent makes are sent as a file
  plus a public review link when `PUBLIC_BASE_URL` is set; one clean message,
  no spam. Generated files expire after 24 hours (file sweeper).
- **Background jobs** — long work runs as jobs you can check and cancel.

The bot only replies to whitelisted numbers (`OWNER_NUMBER`, `OWNER_LID`,
`ALLOWED_NUMBERS`, `ALLOWED_LIDS`). Everyone else is silently ignored.

## Requirements

- Node.js 20+
- Python 3 (for `mcp-server.py`)
- A WhatsApp number for the bot (a second number works best)
- At least one chat provider key: Anoman (`ANOMAN_API_KEY`) or Gemini
  (`API_KEY`). Optional keys unlock search, vision, media and Puter/Claude.

## Quick start

```bash
git clone https://github.com/clickmamaheti-prog/bot-bridge.git
cd bot-bridge
npm install
cp .env.example .env
# fill in .env with your numbers and API keys
./start.sh
```

On first run the bot prints a pairing code in the console:

```
KODE PAIRING WA: XXXXXXXX
```

On your phone, open WhatsApp → **Linked Devices** → **Link a device** →
**Link with phone number instead**, enter the code, and the bot is online.
The session is stored in `auth/` — keep it private, never commit it.

## Configuration

All settings live in `.env` (see `.env.example`). The important ones:

| Variable | What it does |
| --- | --- |
| `BOT_NUMBER` | WhatsApp number the bot pairs with |
| `OWNER_NUMBER` / `OWNER_LID` | Your number and LID (whitelisted owner) |
| `ALLOWED_NUMBERS` / `ALLOWED_LIDS` | Extra users, comma separated |
| `ANOMAN_API_KEY` | Primary chat provider key |
| `API_KEY` / `MODEL` | Gemini fallback key and model |
| `EXA_API_KEY` / `FIRECRAWL_API_KEY` | Web search and extraction |
| `MOONDREAM_API_KEY` | Vision (image understanding) |
| `PUTER_AUTH_TOKEN` (+ `_2`, `_3`) | Puter / Claude + media fallback |
| `PUBLIC_BASE_URL` / `PUBLIC_DIR` | Public links for generated files |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` | Facebook connector (optional) |

- **Persona**: edit `BASE_PROMPT` in `index.js`.
- **Per-user model/prompt**: edit `PER_USER_MODEL` / `PER_USER_PROMPT` in
  `agent/core.js` — replace the example JIDs with real ones.
- **Public file links**: point `PUBLIC_DIR` at a folder your web server
  serves, and `PUBLIC_BASE_URL` at its URL. Without them the bot still sends
  files directly, just without a review link.
- **Cloudflare Workers AI**: set `CF_ACCOUNT_1_ID` / `CF_ACCOUNT_1_TOKEN`
  (and account 2 for fallback) and add your account IDs to
  `providers/cloudflare-models.json`.

## Project layout

```
index.js            entry point, WhatsApp socket, whitelist, delivery
agent/              agent loop, memory, skills loader, MCP client, tools runtime
tools/              built-in tools (search, docs, image, video, code, browser…)
providers/          chat/vision/search/media providers (anoman, gemini, puter…)
connectors/         account connectors (facebook) + OAuth callback server
skills/             skill packs the agent can use (coding, documents, ui-ux…)
bin/                Puter CLI helper
mcp-server.py       MCP tool server (HTTP 127.0.0.1:18084)
mcp.json            MCP server config read by the bot
start.sh            start the MCP server (if needed) + the bot
test-*.js           unit / integration tests, run with node test-<name>.js
```

## Tests

```bash
node test-peruser-model.js    # per-user model routing
node test-peruser-prompt.js   # per-user prompt routing
node test-format.js           # WhatsApp message formatting
node test-connectors.js       # Facebook connector flow
```

Tests use dummy keys and temporary directories; they do not touch your
live session or your `.env`.

## Notes

- Generated files (`files/`, `images/`, `shared/`) are deleted after 24h.
- The bot keeps the WhatsApp typing indicator alive while it works and
  sends progress messages per tool type.
- `CODE_EXEC_ENABLED=true` lets the agent run one-off scripts in a sandbox.
  Turn it off if you do not want code execution.

## License

MIT — see [LICENSE](LICENSE).
