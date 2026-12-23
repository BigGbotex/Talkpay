#!/usr/bin/env node
/**
 * TalkPay Pidgin/English parser eval.
 *   node scripts/run-eval.mjs
 * Scores parser.js against scripts/eval-corpus.json. A case passes only
 * if every expected field matches exactly (including null = must-ask).
 * Exits non-zero below 85% so CI catches regressions.
 */
import { readFileSync } from "node:fs";
import { parseInvoice } from "../parser.js";

const corpus = JSON.parse(
  readFileSync(new URL("./eval-corpus.json", import.meta.url), "utf8"),
);

let passed = 0;
const failures = [];
for (const { input, expect } of corpus) {
  const got = parseInvoice(input);
  const flat = {
    recipient: got.recipient,
    amount: got.amount,
    currency: got.currency,
    memo: got.memo,
    splitWith: got.split?.with ?? null,
    minePct: got.split?.minePct ?? null,
    theirPct: got.split?.theirPct ?? null,
  };
  const bad = Object.entries(expect).filter(([k, v]) => flat[k] !== v);
  if (bad.length === 0) {
    passed++;
  } else {
    failures.push({ input, expect, got: flat, bad: bad.map(([k]) => k) });
  }
}

const rate = ((passed / corpus.length) * 100).toFixed(1);
console.log(`TalkPay parser eval: ${passed}/${corpus.length} passed (${rate}%)`);
for (const f of failures) {
  console.log(`  FAIL: "${f.input}" fields=[${f.bad.join(",")}]`);
  console.log(`        expect ${JSON.stringify(f.expect)}`);
  console.log(`        got    ${JSON.stringify(f.got)}`);
}
if (passed / corpus.length < 0.85) {
  console.error("Eval below 85% threshold.");
  process.exit(1);
}
