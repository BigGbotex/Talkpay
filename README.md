# TalkPay 💸

**Type am like you talk am.** Pidgin-first invoicing for African
freelancers: type an invoice in English or Nigerian Pidgin, get a Stellar
payment request (link + QR + WhatsApp share), split revenue with your
collaborator **atomically in one transaction**, and verify settlement
on-chain. Humans use the web app; AI agents use the MCP server.

> "Invoice Amara $50 for logo, split 70/30 with Tunde"
> → parsed invoice → SEP-7 request → one tx, two payment ops (35 / 15)
> → Horizon-verified receipt

Built during **Stellar Hacks: Full Orbit** (DoraHacks), connecting two
2026 mixtape tracks: **Agents got wallets** (MCP invoice tools) +
**New dollars** (Circle USDC settlement, XLM quote fallback).

## Judges Start Here (60-second verification)

| Check | Where |
|---|---|
| Live app | [biggbotex.github.io/Talkpay](https://biggbotex.github.io/Talkpay/) |
| Demo video | _90-second video — added at publish time (script in SUBMISSION.md)_ |
| Atomic split proof tx | [`e5beead5…a079`](https://stellar.expert/explorer/testnet/tx/e5beead5af03820266e57376ccbf37ad7bdbf81bb9695c37a2f2e2755d17a079) — see proof table below |
| One-command demo | `npm install && npm run demo` (fresh testnet accounts, new proof tx) |
| Tests + parser eval | `npm test` (parser/core tests + 60-phrase Pidgin eval) |
| MCP agent tools | `npm run test:mcp` (real JSON-RPC round trips) |
| Web app locally | `npm run serve` → http://localhost:4173 |

## Proof it runs on Stellar (testnet)

| Tx | What it proves |
|---|---|
| [`e5beead5af03820266e57376ccbf37ad7bdbf81bb9695c37a2f2e2755d17a079`](https://stellar.expert/explorer/testnet/tx/e5beead5af03820266e57376ccbf37ad7bdbf81bb9695c37a2f2e2755d17a079) | **Atomic split**: $50 logo invoice, 70/30 — 312.9134925 XLM → issuer + 134.1057825 XLM → Tunde in ONE tx, memo `TalkPay: logo`, ledger 6407756, verified op-by-op asset-exact via Horizon. XLM amount = $50 at quoted 8.9403855 XLM/USD (testnet order book, 2026-12-23). |
| [`60facec5…9c46`](https://stellar.expert/explorer/testnet/tx/60facec5f63c9dc69b4789ab9e71cead4f5a2582d13f02bd659162aac4889c46) | Circle testnet USDC trustline (payer). Issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, verified against Circle + Stellar docs. |
| [`03eeeff0…a5a`](https://stellar.expert/explorer/testnet/tx/03eeeff0d8db1c228aad0135ab957bb25497402840a08c8594b2430893a62a5a) | First MVP payment (15 XLM, single share) — superseded by the atomic split above. |

**USDC honesty:** trustlines, SEP-7 `asset_code`/`asset_issuer` links and
asset-exact verification are implemented and exercised. A fresh demo
payer holds 0 testnet USDC because Circle's faucet
([faucet.circle.com](https://faucet.circle.com)) is captcha-gated and
cannot be scripted — so the demo settles the same atomic split in XLM at
a sourced Horizon quote, clearly labelled. Fund the payer at the faucet
and the identical code path settles 35/15 in USDC. No fake USDC tx.

## Why

African gig workers invoice over chat, in Pidgin and English, then chase
payment across bank transfers and screenshots. Nigerian Pidgin is how
100M+ people actually do business; no Stellar invoice tool speaks it.
Stellar settles in ~5 seconds for a fraction of a cent, with stablecoins
for dollar pricing. TalkPay is the agent layer between the chat message
and the chain — no custody, no mainnet keys held, ever.

## How it works

```
"Abeg charge Tunde 20 dollars for video work"
        │
        ▼
parser.js ── rule-based English/Pidgin parser (recipient, amount,
        │    currency, purpose, revenue split). Returns nulls instead
        │    of guessing; human/agent confirms before anything is sent.
        │    Eval: 59/60 (98.3%) on scripts/eval-corpus.json
        ▼
Payment request ── SEP-7 link + QR + WhatsApp Pidgin template,
        │    per-invoice muxed M... address (memo-less reconciliation)
        ▼
Settlement ── atomic split: ONE classic Stellar tx, one payment op
        │    per recipient, stroop-exact (collaborator floored,
        │    issuer absorbs remainder; shares always sum to total)
        ▼
Verification ── Horizon fetch, asset-exact op check, receipt +
             invoice lifecycle (unpaid/partial/paid/overpaid polling)
```

**Agent surface:** `mcp/server.mjs` exposes `parse_invoice`,
`create_payment_request`, `check_payment`, `prepare_atomic_split`
(unsigned XDR only) over MCP stdio — see [mcp/README.md](mcp/README.md).
Inverted agent payments: invoices agents can create and pay, not another
x402 paywall.

## Run it

```bash
npm install && npm run demo   # CLI proof: parse → trustlines → atomic split → verify
npm run serve                 # web app at http://localhost:4173
npm test                      # parser/core tests + Pidgin eval (59/60)
npm run test:mcp              # MCP JSON-RPC smoke test
npm run mcp                   # MCP server (stdio)
```

Node ≥ 22.12, `@stellar/stellar-sdk` 17.4.0 (Protocol 30 stack, pinned).

Files: `index.html`/`app.js`/`styles.css` (web app), `parser.js` +
`talkpay-core.js` (shared web/CLI/MCP), `scripts/demo-tx.mjs`,
`scripts/eval-corpus.json` + `run-eval.mjs`, `mcp/server.mjs`,
`.github/workflows/ci.yml` (tests + eval on every push).

## What's real vs simplified (honest list)

**Real:** testnet accounts + Friendbot funding; USDC trustlines; atomic
multi-op split txs; muxed invoice addresses; SEP-7 links/QR; WhatsApp
share; Horizon verification + lifecycle polling; MCP server with real
tool calls; measured parser eval.

**Simplified / not yet:**
- Parser is **rule-based, not an LLM** — deterministic and measured
  (59/60 on our own 60-phrase corpus, incl. must-ask ambiguous cases;
  known failure: multi-invoice sentences). LLM front-end, same schema,
  is next.
- USDC settlement code path is complete but a scripted demo can't pass
  Circle's faucet captcha, so demo proof settles in quoted XLM (above).
- Invoices persist in browser localStorage, not a backend. No mainnet
  deployment yet; demo keys are in-browser, testnet-only, never stored.
  **Never paste a mainnet secret anywhere.**

## Trust / no-custody

TalkPay never holds keys. Production flow is SEP-7: the payer approves
in their own wallet. The MCP server prepares *unsigned* XDR and warns
the human to review before signing. Duplicate/partial payments are
visible via muxed-address reconciliation; invoice memos are public
on-chain (muxed addresses avoid putting details in memos).

## Why Stellar

~5s finality, sub-cent fees, native USDC for dollar pricing, SEP-7
payment requests any wallet can approve, muxed accounts for per-invoice
reconciliation, and classic multi-op transactions that make atomic
revenue splits trustless without a custody contract.

## Roadmap

LLM parser with larger Pidgin eval set → funded-USDC demo + path
payments (pay XLM, receive USDC) → WhatsApp/Telegram bot front-end →
mainnet via wallet-connect (SEP-7/SEP-10).

## License

MIT
