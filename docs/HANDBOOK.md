# Bot Bridge Handbook

How to run, operate, and release Bot Bridge exactly the way it is
maintained. This handbook is written for another agent (or a human
maintainer) picking the project up cold. If a step here contradicts a
shortcut, follow the handbook.

## 1. What this is

Bot Bridge is a general-purpose AI agent that lives in WhatsApp. It is
built on [Baileys](https://github.com/WhiskeySockets/Baileys) (WhatsApp
Web) with an agent loop, a skill system, and an MCP tool bridge.

The agent loop (in `agent/core.js`) sends the system prompt, the last 20
history messages (each stamped with its `[HH:MM WIB]` time), and the new
user message to the chat provider. The provider returns either a reply or
a tool call; tool results go back into the loop until the agent has a
final answer. A short greeting after a long gap is a fresh conversation,
not a continuation of an old topic.

Provider chain for chat: Anoman (primary) → Puter / Claude → Gemini
(fallback). Vision is a multi-provider chain: Moondream (primary) →
Anoman qwen3-vl-8b → Gemini. If one vision provider hits a limit or
goes down, the next takes over automatically. Every incoming photo is
described before the chat model answers, so an image edit is a real
edit. Search is Exa + Firecrawl. Image generation and editing go
Gemini → Puter → Pollinations; video goes Veo → Puter.

## 2. Layout

```
index.js            entry point, WhatsApp socket, whitelist, delivery
agent/              agent loop, memory, skills loader, MCP client, tool runtime
tools/              built-in tools (search, docs, image, video, code, browser…)
providers/          chat / vision / search / media providers
connectors/         account connectors (facebook) + OAuth callback server
skills/             skill packs the agent can use
bin/                Puter CLI helper
mcp-server.py       MCP tool server (HTTP 127.0.0.1:18084)
mcp.json            MCP server config read by the bot
start.sh            start the MCP server (if needed) + the bot
test-*.js           unit / integration tests, run with node test-<name>.js
```

Runtime state (never committed): `auth/` (Baileys session), `history-*.json`
and `memory-*.json` (per-user), `files/` and `images/` (generated files,
swept after 24 hours), `delivery-log.jsonl`, `jobs/`.

`mcp-server.py` serves 5 tools over HTTP POST `/mcp`: `get_time`,
`crypto_price`, `generate_password`, `qr_code`, `word_count`. The bot
reaches it through `agent/mcp-http-bridge.js` (stdio → HTTP).

## 3. Running it

Requirements: Node.js 20+, Python 3, a WhatsApp number for the bot, and
at least one chat provider key.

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

On the phone, open WhatsApp → **Linked Devices** → **Link a device** →
**Link with phone number instead**, enter the code, and the bot is online.
The code expires after about 2 minutes; if it does, restart the bot to
get a new one. The session is stored in `auth/`. Keep it private.

A healthy startup logs: `10 skills loaded, 0 errors`, every provider
`ok`, MCP `1 server, 5 tools`, and
`Bot WhatsApp terhubung dan siap dipakai!`.

The bot only replies to whitelisted numbers (`OWNER_NUMBER`, `OWNER_LID`,
`ALLOWED_NUMBERS`, `ALLOWED_LIDS`). Everyone else is silently ignored.

## 4. Restarting

Restart only with `start.sh`. It sources `.env`; running
`node index.js` directly leaves every provider without a key and loads
fewer skills.

`start.sh` does not kill the old process. Find the PID first
(`ps aux | grep "[n]ode index.js"`), kill that PID, then start with
`nohup ./start.sh > /tmp/wa-bot-restart.log 2>&1 &`. Kill by PID, never
with a `pkill -f` pattern that matches your own shell command.

Verify the restart from the log (see the healthy startup lines above)
before telling anyone the bot is back.

## 5. Fixing a bug

1. Diagnose from the live source. Read the file before you change
   anything. Never guess from a screenshot, and never patch around the
   source.
2. Back the file up (`cp agent/core.js agent/core.js.bak-<name>`).
3. Make the change in the original source file, then check it with
   `node --check` and grep that the new code is present.
4. Restart with the procedure in section 4 and verify the log.
5. Test the behaviour yourself before asking anyone else to test it.

The bot does not use dotenv. Keys are read from `process.env`, and
`start.sh` is what loads `.env`. If every provider reports `no-key`
after a restart, the bot was started without `start.sh`.

## 6. Changing behaviour

- **Persona**: edit `BASE_PROMPT` in `index.js`.
- **Per-user model or prompt**: edit `PER_USER_MODEL` /
  `PER_USER_PROMPT` in `agent/core.js`. The keys are the user's WhatsApp
  JID (`<number>@s.whatsapp.net` or `<id>@lid`). A user not listed gets
  the normal model and prompt. Never commit a real number or LID; use
  placeholders in any public copy.
- **Provider chain**: edit `providers/index.js` and add a provider module
  in `providers/` that follows the existing shape (an `apiKey()` reading
  its key from env, and a chat function). Keys come from env only, never
  from code.
- **A new tool**: add a module in `tools/` and register it in
  `tools/index.js`. Verify the tool count in the live startup log, not
  just in a module test. Wiring files are part of the change.
- **A new skill**: add a folder under `skills/` with a `SKILL.md`. The
  agent discovers it at startup. A skill must do real work; a skill that
  only describes a capability is decoration, not a skill.
- **Public file links**: set `PUBLIC_BASE_URL` and `PUBLIC_DIR` in
  `.env`. `PUBLIC_DIR` is the folder a web server serves;
  `PUBLIC_BASE_URL` is its URL. Without them the bot still sends files
  directly, just without a review link.
- **Facebook connector**: set `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`,
  and `FACEBOOK_REDIRECT_URI` in `.env`, and install the
  `location /oauth/` block from `nginx-oauth.conf` in nginx.

## 7. Releasing to GitHub

The public repo is a sanitized copy of the live bot, not the live bot
itself. The flow is one-way: live bot → sanitize → GitHub. Never copy
the public copy back to the server.

1. Export the live source as a tarball, excluding `node_modules`,
   `.env*`, `auth*`, `history-*.json`, `memory-*.json`, `*.log`,
   `*.bak*`, `files`, `images`, `delivery-log.jsonl`, one-off fix
   scripts, internal audit reports, and `backup-*.tar.gz` (backup
   tarballs can contain `.env` and `auth/`).
2. Sanitize the copy: replace real numbers and LIDs with placeholders,
   replace the per-user prompt with a neutral example (never publish a
   prompt that tells the model never to refuse), replace personal
   domains and Cloudflare account IDs with placeholders, and make
   paths portable (repo-relative base dir, `start.sh` runs from its own
   directory, `mcp.json` uses `node` and a relative bridge path).
3. Verify the sanitized copy: grep for real numbers, LIDs, personal
   domains, account IDs, and the never-refuse wording. The sweep must
   return nothing.
4. Run `npm install` in the sanitized copy, then run the tests:
   `test-peruser-model.js`, `test-peruser-prompt.js` (the live-API part
   skips without a real `.env`), `test-format.js`,
   `test-delivery.js`, `test-skill-scan.js`, `test-format-clean.js`.
   Then boot-test the copy: copy `.env.example` to `.env` with dummy
   values, run `./start.sh`, and confirm the log says `skills: 10 loaded
   (10 available), errors: 0`. Kill the test bot and delete the test
   `.env` and `auth/` afterwards. If skills load 0, a path is still a
   placeholder instead of `__dirname` — fix it in the source, do not
   work around it.
5. Create the repo (public) through the GitHub API, then push with the
   Git Data API: blobs for large files, one tree, one commit, then
   update `refs/heads/main`. An empty repo rejects blob creation, so
   seed it with one file first.
6. Verify after the push: the repo is public, the branch is `main`, the
   tree holds every file, and the public `agent/core.js` contains no
   personal data.
7. Delete the downloaded tarball and the raw unsanitized copy. Keep only
   the repo working copy.

## 8. Troubleshooting

- **Bot does not reply**: check the process is alive, the startup log
  is clean, and the sender is whitelisted. A number that is not in
  `OWNER_NUMBER`, `OWNER_LID`, `ALLOWED_NUMBERS`, or `ALLOWED_LIDS` is
  ignored by design.
- **All providers report no-key**: the bot was started without
  `start.sh`. Kill it and restart through `start.sh`.
- **Session logged out (401)**: the Baileys session died server-side.
  Wipe `auth/` and re-pair with a fresh pairing code. Do not auto-restart
  while unregistered; a stale session can kill a fresh pairing attempt.
- **Pairing code expired**: restart the bot to get a new code and enter
  it within about 2 minutes.
- **Provider 402/429**: the provider is out of credit or rate-limited.
  The chain falls back to the next provider. Top up the key or wait.
- **MCP tools missing (0 tools)**: the MCP server on `127.0.0.1:18084`
  is down. `start.sh` starts it when the health check fails; otherwise
  start `mcp-server.py` by hand and restart the bot.
- **Public file links broken**: `PUBLIC_BASE_URL` or `PUBLIC_DIR` is
  wrong, or the web server is not serving `PUBLIC_DIR`. Files also
  expire after 24 hours by design.
- **Bot answers with an old topic**: check that `agent/core.js` has the
  time-awareness code (current WIB time in the system prompt, `ts`
  stamps on history, `[HH:MM WIB]` prefixes, greeting-is-a-fresh-start
  rule). If it is missing, the history has no timestamps and the model
  treats every message as a continuation.

## 9. Security rules

- Never commit `.env`, `auth/`, `history*.json`, `memory*.json`, backup
  tarballs, or `node_modules`.
- Never paste a key, token, or password into chat, a file, or a log.
  Keys live in `.env` (mode 600) and are read from `process.env`.
- The bot only talks to whitelisted users. Adding someone gives them
  full agent access, including code execution when `CODE_EXEC_ENABLED`
  is true.
- Generated file links are public to anyone with the URL and disappear
  on redeploy. Never use them for secrets.
- The Facebook connector is read-only by design. Never publish, delete,
  or change anything on an account without explicit approval.
