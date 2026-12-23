#!/usr/bin/env node
/**
 * TalkPay MCP smoke test: spawns mcp/server.mjs and speaks JSON-RPC
 * over stdio — initialize, tools/list, and real tools/call round trips.
 * check_payment uses the original verified testnet proof tx (read-only).
 */
import { spawn } from "node:child_process";
import assert from "node:assert";

const child = spawn("node", ["mcp/server.mjs"], {
  cwd: new URL("..", import.meta.url).pathname,
  stdio: ["pipe", "pipe", "inherit"],
});

let buffer = "";
const pending = new Map();
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    setTimeout(() => reject(new Error(`timeout: ${method}`)), 30000);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
const notify = (method) =>
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");

try {
  const init = await rpc("initialize", { protocolVersion: "2024-11-05" });
  assert.equal(init.result.serverInfo.name, "talkpay");
  notify("notifications/initialized");
  console.log("initialize: ok");

  const list = await rpc("tools/list");
  const names = list.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    "parse_invoice",
    "create_payment_request",
    "check_payment",
    "prepare_atomic_split",
  ]);
  console.log("tools/list:", names.join(", "));

  const parsed = await rpc("tools/call", {
    name: "parse_invoice",
    arguments: { instruction: "Abeg charge Tunde 20 dollars for video work" },
  });
  assert.equal(parsed.result.structuredContent.invoice.recipient, "Tunde");
  console.log("parse_invoice: ok", JSON.stringify(parsed.result.structuredContent.invoice));

  // A well-known testnet account (Circle USDC issuer) as a stand-in
  // destination/source — read-only / unsigned operations only.
  const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
  const req = await rpc("tools/call", {
    name: "create_payment_request",
    arguments: {
      instruction: "Invoice Amara $50 for logo, split 70/30 with Tunde",
      destination: ISSUER,
      invoiceId: "12345",
    },
  });
  const reqData = req.result.structuredContent;
  assert.ok(reqData.destination.startsWith("M"), "muxed destination");
  assert.ok(reqData.sep7Link.includes("asset_code=USDC"));
  console.log("create_payment_request: ok", reqData.sep7Link);

  const split = await rpc("tools/call", {
    name: "prepare_atomic_split",
    arguments: {
      sourceAccount: ISSUER,
      instruction: "Invoice Amara $50 for logo, split 70/30 with Tunde",
      recipients: [{ address: ISSUER }, { address: ISSUER }],
    },
  });
  const splitData = split.result.structuredContent;
  assert.ok(splitData.unsignedXdr.length > 50);
  assert.deepEqual(
    splitData.payments.map((p) => p.amount),
    ["35.0000000", "15.0000000"],
  );
  console.log("prepare_atomic_split: ok, unsigned XDR", splitData.unsignedXdr.slice(0, 32) + "…");

  const check = await rpc("tools/call", {
    name: "check_payment",
    arguments: {
      txHash: "03eeeff0d8db1c228aad0135ab957bb25497402840a08c8594b2430893a62a5a",
    },
  });
  assert.equal(check.result.structuredContent.successful, true);
  console.log(
    "check_payment: ok, payments=",
    JSON.stringify(check.result.structuredContent.payments),
  );

  console.log("MCP tests: all passed");
} finally {
  child.kill();
}
