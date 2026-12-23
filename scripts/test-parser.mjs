/** TalkPay parser + core checks: node scripts/test-parser.mjs */
import assert from "node:assert";
import { parseInvoice, splitAmounts, splitStroops } from "../parser.js";
import {
  buildSep7Link,
  invoiceStatus,
  verifyPaymentOps,
  whatsappShareLink,
  USDC_TESTNET_ISSUER,
} from "../talkpay-core.js";

const a = parseInvoice("Invoice Amara $50 for logo, split 70/30 with Tunde");
assert.equal(a.recipient, "Amara");
assert.equal(a.amount, 50);
assert.equal(a.memo, "logo");
assert.deepEqual(splitAmounts(a.amount, a.split), { mine: 35, theirs: 15 });
assert.deepEqual(splitStroops(50, a.split), {
  mine: "35.0000000",
  theirs: "15.0000000",
  total: "50.0000000",
});
// Stroop-exact remainder: shares always sum to total, issuer absorbs dust.
const dust = splitStroops(0.0000003, { with: "X", minePct: 70, theirPct: 30 });
assert.equal(Number(dust.mine) + Number(dust.theirs), 0.0000003);

const b = parseInvoice("Abeg charge Tunde 20 dollars for video work");
assert.equal(b.recipient, "Tunde");
assert.equal(b.amount, 20);
assert.equal(b.memo, "video work");

const c = parseInvoice("Make Bola pay 75 USDC for flyer design, share am 60/40 with Chidi");
assert.equal(c.recipient, "Bola");
assert.equal(c.amount, 75);
assert.equal(c.currency, "USDC");
assert.equal(c.split.with, "Chidi");

const d = parseInvoice("hello there");
assert.equal(d.amount, null);
assert.equal(d.recipient, null);

// SEP-7 USDC link must carry asset_code + issuer; XLM link must not.
const usdcLink = buildSep7Link({
  destination: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  amount: 50,
  asset: "USDC",
});
assert.ok(usdcLink.includes("asset_code=USDC"));
assert.ok(usdcLink.includes(`asset_issuer=${USDC_TESTNET_ISSUER}`));
assert.ok(!buildSep7Link({ destination: "GAAA", amount: 1 }).includes("asset_code"));

// Lifecycle states.
assert.equal(invoiceStatus(50, 0), "unpaid");
assert.equal(invoiceStatus(50, 20), "partial");
assert.equal(invoiceStatus(50, 50), "paid");
assert.equal(invoiceStatus(50, 55), "overpaid");

// Asset-exact op verification (wrong issuer must fail).
const ops = [
  { type: "payment", to: "GME", amount: "35.0000000", asset_code: "USDC", asset_issuer: USDC_TESTNET_ISSUER },
  { type: "payment", to: "GTUNDE", amount: "15.0000000", asset_code: "USDC", asset_issuer: "GWRONG" },
];
assert.equal(
  verifyPaymentOps(ops, [
    { to: "GME", amount: "35", asset: "USDC" },
    { to: "GTUNDE", amount: "15", asset: "USDC" },
  ]).ok,
  false,
);

assert.ok(
  whatsappShareLink({ recipient: "Amara", amount: 50, currency: "USD", memo: "logo", payLink: "stellar:pay?x=1" })
    .startsWith("https://wa.me/?text="),
);

console.log("parser + core tests: all passed");
