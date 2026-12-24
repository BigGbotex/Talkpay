# DoraHacks submission draft — Stellar Hacks: Full Orbit

Deadline: 29 Dec 2026, 20:00 UTC. Isaac submits under his own
GitHub (BigGbotex) / DoraHacks accounts.

## Title
TalkPay — Type am like you talk am. Pidgin invoices, settled on Stellar

## One-liner
Type an invoice in English or Nigerian Pidgin; TalkPay turns it into a
Stellar payment request with atomic revenue splits — usable by humans in
the browser and by AI agents over MCP — and verifies settlement on-chain.

## Description (paste-ready)
African freelancers invoice over chat — in Pidgin and English — then chase
payment across bank transfers and screenshots. TalkPay is the agent layer
between the chat message and the chain, connecting two 2026 mixtape
tracks: Agents got wallets + New dollars.

Type "Invoice Amara $50 for logo, split 70/30 with Tunde" and TalkPay
parses recipient, amount, purpose and the revenue split, generates a
SEP-7 payment request (link + QR + WhatsApp Pidgin share) with a
per-invoice muxed address for memo-less reconciliation, then settles the
split ATOMICALLY — one Stellar transaction, one payment operation per
recipient, stroop-exact — and verifies it back from Horizon,
asset-exact, with a receipt and explorer link. Invoice lifecycle
(unpaid/partial/paid/overpaid) is polled from Horizon. No custody:
TalkPay never holds keys; the MCP server prepares unsigned XDR only.

Working today: voice input (Web Speech API, en-NG, Chrome/Edge) + Pidgin/English parser measured at 59/60 (98.3%) on a
60-phrase eval corpus in the repo (rule-based, labelled honestly — an
LLM front-end with the same schema is next); SEP-7 + muxed addresses;
Circle testnet USDC trustlines and asset-exact verification; atomic
split settlement; real Freighter connect + sign on testnet (demo wallets as fallback); MCP server (parse_invoice, create_payment_request,
check_payment, prepare_atomic_split) with a passing smoke test; CI
running tests + eval; one-command CLI demo.

Proof tx (testnet, atomic split): e5beead5af03820266e57376ccbf37ad7bdbf81bb9695c37a2f2e2755d17a079
https://stellar.expert/explorer/testnet/tx/e5beead5af03820266e57376ccbf37ad7bdbf81bb9695c37a2f2e2755d17a079
($50 invoice at quoted 8.9403855 XLM/USD: 312.9134925 XLM to issuer +
134.1057825 XLM to collaborator, one hash, memo TalkPay: logo.
USDC path is complete; Circle's faucet captcha can't be scripted, so
the scripted demo settles in quoted XLM — labelled, never faked.)

Final-demo tx (24 Dec 2026, made fresh for the demo video):
62a6359508afc4af82808a30c09a1ea9f67eb93801f24683a7016d4c33d3c822
https://stellar.expert/explorer/testnet/tx/62a6359508afc4af82808a30c09a1ea9f67eb93801f24683a7016d4c33d3c822
($50 invoice at quoted 8.8242561 XLM/USD: 308.8489635 XLM to issuer +
132.3638415 XLM to collaborator, one hash, ledger 6409477, memo
TalkPay: logo, asset-exact verification PASS — XLM fallback, labelled.)

Roadmap: LLM parser + bigger Pidgin eval, funded-USDC demo + path
payments, WhatsApp bot, mainnet via wallet-connect (Freighter testnet already live).

## Links to fill in before submitting
- GitHub repo: https://github.com/BigGbotex/Talkpay
- Live demo URL: https://biggbotex.github.io/Talkpay/
- Demo video: https://youtu.be/EYvA7GR9bWw

---

# Demo video script (90 seconds)

**0:00–0:10 — Hook**
"I'm Isaac, a mechatronics engineer from Nigeria. Freelancers here
invoice in Pidgin, over chat — then wait days to get paid. So I built
TalkPay. Type am like you talk am."

**0:10–0:30 — Parse**
Type: "Invoice Amara $50 for logo, split 70/30 with Tunde". Click Parse.
"It understands payer, amount, purpose — and the split. E even speak
Pidgin: 'Abeg charge Tunde 20 dollars for video work.'" (example chip)

**0:30–0:50 — Payment request**
Generate demo wallets, click Generate payment request. Show QR, SEP-7
link, muxed address, WhatsApp share.
"Each invoice gets its own muxed address — payment reconciles itself,
no memo wahala. Share am for WhatsApp, payer approves in their wallet.
TalkPay never holds your keys."

**0:50–1:15 — Atomic settle + verify**
Click Pay. Receipt appears with both shares.
"One transaction pays me and my collaborator atomically — 70/30,
stroop-exact — and TalkPay verifies every operation back from Horizon
before showing this receipt. Real chain, real proof. Agents can do the
same over MCP — parse, request, prepare, check."

**1:15–1:30 — Close**
"Pidgin-first invoicing, dollar pricing, atomic splits, instant
settlement — for the African gig economy, on Stellar. TalkPay — type am
like you talk am."

Recording tips: screen-record the web app at 1080p, do one full run
first so Friendbot funding is warm, keep the tx receipt on screen for
the close. Show the explorer page for the proof tx for 2 seconds.
