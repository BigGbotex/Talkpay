#!/usr/bin/env node
/**
 * TalkPay — one-command Stellar testnet demo.
 *
 *   npm install && npm run demo
 *
 * End to end, fresh TESTNET-ONLY keys in memory (nothing saved, no
 * mainnet keys ever):
 *   1. Parses "Invoice Amara $50 for logo, split 70/30 with Tunde"
 *   2. Friendbot-funds payer + issuer ("me") + collaborator accounts
 *   3. Adds Circle testnet USDC trustlines to all three (real txs)
 *   4. If the payer holds >= 50 testnet USDC, settles the atomic split
 *      in USDC (35 / 15). Circle's faucet is captcha-gated and cannot be
 *      scripted, so a fresh demo payer normally holds 0 USDC — in that
 *      case it settles the SAME atomic split in testnet XLM at a sourced
 *      Horizon order-book quote, clearly labelled. No fake USDC tx.
 *   5. ONE transaction, TWO payment operations (atomic split), verified
 *      op-by-op, asset-exact, back from Horizon.
 */
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
  encodeMuxedAccount,
  encodeMuxedAccountToAddress,
} from "@stellar/stellar-sdk";
import { parseInvoice, splitStroops } from "../parser.js";
import {
  USDC_TESTNET_ISSUER,
  buildSep7Link,
  fetchXlmQuote,
  verifyPaymentOps,
} from "../talkpay-core.js";

const server = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", USDC_TESTNET_ISSUER);

async function fund(publicKey, label) {
  const res = await fetch(
    `https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`,
  );
  if (!res.ok) throw new Error(`Friendbot failed for ${label}: HTTP ${res.status}`);
  console.log(`  funded ${label}: ${publicKey}`);
}

async function submit(keypair, buildOps, memo) {
  const account = await server.loadAccount(keypair.publicKey());
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  });
  for (const op of buildOps) builder.addOperation(op);
  if (memo) builder.addMemo(Memo.text(memo.slice(0, 28)));
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  return server.submitTransaction(tx);
}

async function usdcBalance(publicKey) {
  const account = await server.loadAccount(publicKey);
  const line = account.balances.find(
    (b) => b.asset_code === "USDC" && b.asset_issuer === USDC_TESTNET_ISSUER,
  );
  return line ? Number(line.balance) : 0;
}

async function main() {
  const instruction = "Invoice Amara $50 for logo, split 70/30 with Tunde";
  const invoice = parseInvoice(instruction);
  const usdSplit = splitStroops(invoice.amount, invoice.split);
  console.log(`Instruction: "${instruction}"`);
  console.log("Parsed:", JSON.stringify(invoice));
  console.log(
    `Split (USD): me $${Number(usdSplit.mine)} / ${invoice.split.with} $${Number(usdSplit.theirs)}`,
  );

  const payer = Keypair.random();
  const me = Keypair.random();
  const collaborator = Keypair.random();
  console.log("\nCreating + funding testnet accounts (Friendbot)...");
  await fund(payer.publicKey(), "payer       ");
  await fund(me.publicKey(), "me (issuer) ");
  await fund(collaborator.publicKey(), "collaborator");

  // Per-invoice muxed address (memo-less reconciliation) + SEP-7 request
  // for the invoice total in USDC, as a payer wallet would receive it.
  const invoiceId = String(Date.now());
  const muxed = encodeMuxedAccountToAddress(
    encodeMuxedAccount(me.publicKey(), invoiceId),
  );
  console.log(`\nInvoice #${invoiceId} muxed address: ${muxed}`);
  console.log(
    "SEP-7 USDC request:",
    buildSep7Link({
      destination: muxed,
      amount: invoice.amount,
      asset: "USDC",
      msg: "TalkPay invoice: logo",
    }),
  );

  console.log("\nAdding Circle testnet USDC trustlines...");
  for (const [kp, label] of [
    [payer, "payer"],
    [me, "me"],
    [collaborator, "collaborator"],
  ]) {
    const r = await submit(kp, [Operation.changeTrust({ asset: USDC })]);
    console.log(`  trustline ${label}: ${r.hash}`);
  }

  const payerUsdc = await usdcBalance(payer.publicKey());
  console.log(`\nPayer testnet USDC balance: ${payerUsdc}`);

  let asset, assetCode, shares;
  if (payerUsdc >= invoice.amount) {
    asset = USDC;
    assetCode = "USDC";
    shares = usdSplit;
    console.log("Settling atomic split in testnet USDC.");
  } else {
    console.log(
      "Payer has no testnet USDC (Circle faucet is captcha-gated, " +
        "faucet.circle.com — fund the payer there to settle in USDC).",
    );
    const quote = await fetchXlmQuote(invoice.amount);
    console.log(
      `XLM quote fallback: $${quote.amountUsd} = ${quote.xlmAmount} XLM ` +
        `@ ${quote.xlmPerUsd} XLM/USD (${quote.source}, ${quote.quotedAt})`,
    );
    asset = Asset.native();
    assetCode = "XLM";
    shares = splitStroops(quote.xlmAmount, invoice.split);
  }

  console.log(
    `\nAtomic split tx: ${shares.mine} ${assetCode} -> me, ` +
      `${shares.theirs} ${assetCode} -> ${invoice.split.with} (one hash)`,
  );
  const result = await submit(
    payer,
    [
      Operation.payment({
        destination: me.publicKey(),
        asset,
        amount: shares.mine,
      }),
      Operation.payment({
        destination: collaborator.publicKey(),
        asset,
        amount: shares.theirs,
      }),
    ],
    `TalkPay: ${invoice.memo}`,
  );
  console.log(`  tx hash:  ${result.hash}`);
  console.log(`  explorer: https://stellar.expert/explorer/testnet/tx/${result.hash}`);

  const fetched = await server.transactions().transaction(result.hash).call();
  const ops = await server.operations().forTransaction(result.hash).call();
  const verification = verifyPaymentOps(ops.records, [
    { to: me.publicKey(), amount: shares.mine, asset: assetCode },
    { to: collaborator.publicKey(), amount: shares.theirs, asset: assetCode },
  ]);
  console.log("\nVerified on Horizon:");
  console.log(`  successful: ${fetched.successful}, ledger: ${fetched.ledger_attr}`);
  console.log(`  memo:       ${fetched.memo}`);
  for (const op of ops.records.filter((o) => o.type === "payment")) {
    console.log(
      `  payment:    ${op.amount} ${op.asset_code || "XLM"} -> ${op.to}`,
    );
  }
  console.log(`  asset-exact op verification: ${verification.ok ? "PASS" : "FAIL"}`);
  if (!verification.ok) process.exit(1);
  console.log("\nReceipt ready. Testnet only — no real funds moved.");
}

main().catch((err) => {
  console.error("\nDemo failed:", err?.response?.data || err.message || err);
  process.exit(1);
});
