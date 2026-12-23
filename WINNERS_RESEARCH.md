# Stellar Hacks former winners — research notes (2026-12-23)

Compiled before shipping, at Isaac's request. DoraHacks pages block text fetch, so some placements are unverified and flagged.

## Editions found
2026 Stellar Hacks (DoraHacks): ZK Gaming (Feb, 112 entries), Agents (Mar-Apr, 288 submissions), Real-World ZK (Jun, 387 submissions / 747 builders per SDF), Full Orbit (Dec, current, ~533 builds reported).
2025: KALE x Reflector, Swaps and Vaults with PaltaLabs, Build Better.

## Winners (verified where noted)
- Agents 2026 (5 winners, placements unverified): Cards402 (mainnet Soroban, PathPayment, SDK+CLI+MCP, live dashboard), CleverCon (testnet x402/MPP, MCP/SDK), RenderGate (testnet x402, no contract, live endpoint, tested-results table), x402 MCP Stellar Template (mainnet USDC, SEP-10, on-chain proofs table), TollPay (mainnet x402/MPP, Soroban settlement, 5 npm packages, live demo).
- Real-World ZK 2026: 1st Wraith (shielded DeFi pool, ZK-gated, live testnet), 3rd Umbra Wallet (compliance in circuit); 2nd/4th/5th unverified. IDIO self-listed win: 4 testnet contracts, live demo, verify-yourself CLI, honest Demo-vs-Testnet table.
- ZK Gaming 2026: full list unverified; Chickens/Chickenz (ZK Soroban platformer) inferred.
- PaltaLabs 2025: 1st DeFi Quest (passkeys, gamified onboarding), 2nd Verbex (chat+MCP over Soroswap/Blend/DeFindex), 3rd Soroswap Pro Trader. All had demo videos.
- Build Better 2025: 1st PayZoll (AI global payroll on Stellar, $12k), 2nd StellarFinance (depth unverified), 3rd Soroban-to-MCP + Policy Signers.
- KALE x Reflector 2025: 1st xbid.ai (multi-LLM agent, Reflector+Blend composability, MCP server); 2nd/3rd not found.

## Pattern judges reward
Named real user/problem + load-bearing Stellar-native mechanism + judge-verifiable proof (live URL, contract IDs/tx hashes, video, one-command run). Live clickable thing > repo-only. Agent-facing surface (MCP/SDK/CLI) in every Agents winner. README as pitch: hook, proof table up front, honest limits, Why Stellar, quickstart. Emerging-market/mobile angle explicitly praised by SDF. Video effectively mandatory. Honest WIP beats polished mystery; anything judges can't confirm counts as not done.

## Full Orbit field warning
Another OrbitPay entered 15 Dec 2026: Protocol 30 CAP-84 muxed contract addresses, Soroban contract, atomic splits to 8 wallets, live Vercel app, 73s video, 45 tests, 8 verified txs. MuxInvoice/MuxStream also do invoice links + splits with live apps/videos. Field ~533 builds / 1,403 hackers; top 10 ≈ top 2%.
=> Rename Pidgin-first (TalkPay / PidginPay / InvoiceAm candidates; avoid ChopPay — Choppaddi Pay is a Nigerian Stellar payments product). Connect two mixtape tracks: Agents got wallets (MCP invoice tools, inverted: agent-payable invoices, not another x402 paywall — Ideas tab warns x402 paywalls/registries are saturated) + New dollars (Circle testnet USDC settlement). Admin stack: Protocol 30, JS SDK 17.4.0, Node 22.12+.

## Upgrade plan (score-per-hour)
P0: rename+reposition, Judges Start Here 60s verification table; atomic split tx (both shares, one hash); USDC settlement (trustlines, SEP-7 asset_code/issuer, asset-exact Horizon verify; pre-fund demo payer, Circle faucet captcha not scriptable); live GitHub Pages URL + 90s video + screenshots; SDK 17.4.0 + CI parser tests.
P1: MCP server (parse_invoice, create_payment_request, check_payment, prepare_atomic_split; no keys, human confirms); per-invoice muxed M... address + unpaid/partial/paid states + WhatsApp share; Pidgin eval corpus 50+ phrases with pass rate.
P2 only if time: x402/MPP-payable invoice endpoint; Soroban split-router/W... (competitors lead, custody burden); path payment pay-XLM-receive-USDC. Skip ZK/RWA/cross-chain/passkeys/oracles.
Current estimated score 55-65/100; top-10 threshold ~80+.
