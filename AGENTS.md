# AGENTS.md — TalkPay run instructions for humans and AI agents

Project: TalkPay, Stellar Hacks: Full Orbit entry.
Tagline: Type am like you talk am.
Deadline: 29 Dec 2026, 20:00 UTC (21:00 WAT).

## Run
- CLI proof: `npm install && npm run demo`
  Parses a Pidgin invoice, funds fresh testnet accounts via Friendbot,
  adds Circle testnet USDC trustlines, settles an atomic split (one tx,
  two payment ops; USDC if payer is funded, else quoted XLM fallback),
  verifies op-by-op via Horizon, prints tx hash.
- Web app: `npm run serve` → http://localhost:4173 (static, no build).
- Tests: `npm test` (parser/core + 60-phrase eval) · `npm run test:mcp`
- MCP server: `npm run mcp` (stdio; tools in mcp/README.md)

## Rules
- TESTNET ONLY. Never use, request, or commit mainnet secret keys.
  Demo keys are generated fresh per run / per browser tab, never stored.
  MCP server never holds keys and only prepares unsigned XDR.
- Do not commit `node_modules/` or any `.env` / secret files.
- Keep the parser honest: return null for unknown fields, never invent
  a recipient or amount. Update eval corpus + tests with parser changes.
- USDC: Circle testnet issuer only in demo code; label the XLM quote
  fallback clearly; never fake a USDC transaction.
- Split remainder rule: collaborator floored to stroop, issuer absorbs
  remainder; shares always sum exactly to total.

## Layout
- `parser.js` — English/Pidgin invoice parser (web + CLI + MCP).
- `talkpay-core.js` — SEP-7, muxed addresses, quote, verification, lifecycle.
- `index.html`, `app.js`, `styles.css` — web app (SDK 17.4.0 via CDN).
- `scripts/demo-tx.mjs` — one-command end-to-end proof.
- `scripts/eval-corpus.json`, `scripts/run-eval.mjs` — parser eval.
- `mcp/server.mjs` — MCP stdio server (no keys, unsigned XDR only).
- `SUBMISSION.md` — DoraHacks draft + 90-second demo script.
- `WINNERS_RESEARCH.md` — former-winners research behind the design.
