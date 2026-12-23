#!/usr/bin/env node
/**
 * TalkPay MCP server (stdio, JSON-RPC 2.0, no extra dependencies).
 *
 *   node mcp/server.mjs
 *
 * Lets an AI agent create and check Pidgin/English invoices on Stellar
 * testnet. Safety model: this server NEVER holds keys and NEVER signs.
 * It parses, builds SEP-7 payment requests, prepares UNSIGNED atomic
 * split transactions (XDR) for a human/wallet to review and sign, and
 * verifies payments read-only via Horizon.
 */
import { createInterface } from "node:readline";
import {
  Asset,
  BASE_FEE,
  Horizon,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
  encodeMuxedAccount,
  encodeMuxedAccountToAddress,
} from "@stellar/stellar-sdk";
import { parseInvoice, splitStroops } from "../parser.js";
import {
  HORIZON_TESTNET,
  USDC_TESTNET_ISSUER,
  buildSep7Link,
  fetchXlmQuote,
  invoiceStatus,
  sumPaymentsTo,
  verifyPaymentOps,
  whatsappShareLink,
} from "../talkpay-core.js";

const server = new Horizon.Server(HORIZON_TESTNET);
const USDC = new Asset("USDC", USDC_TESTNET_ISSUER);

const TOOLS = [
  {
    name: "parse_invoice",
    description:
      "Parse an English/Nigerian Pidgin invoice instruction into structured fields. Unknown fields return null (ask the human; never guess).",
    inputSchema: {
      type: "object",
      properties: { instruction: { type: "string" } },
      required: ["instruction"],
    },
  },
  {
    name: "create_payment_request",
    description:
      "Create a SEP-7 Stellar payment request (link + QR payload) from an instruction or explicit fields. Optional per-invoice muxed M... address for memo-less reconciliation. Testnet only.",
    inputSchema: {
      type: "object",
      properties: {
        instruction: { type: "string" },
        destination: { type: "string", description: "Base G... account that receives payment" },
        amount: { type: "number" },
        asset: { type: "string", enum: ["XLM", "USDC"], default: "USDC" },
        memo: { type: "string" },
        invoiceId: { type: "string", description: "If set, destination becomes a muxed M... address encoding this id" },
      },
      required: ["destination"],
    },
  },
  {
    name: "check_payment",
    description:
      "Verify a payment read-only via Horizon: by txHash (asset-exact op check), or by destination base account + muxed invoiceId + expected amount/asset (unpaid/partial/paid/overpaid).",
    inputSchema: {
      type: "object",
      properties: {
        txHash: { type: "string" },
        destination: { type: "string" },
        invoiceId: { type: "string" },
        expectedAmount: { type: "number" },
        asset: { type: "string", enum: ["XLM", "USDC"], default: "XLM" },
        expected: {
          type: "array",
          items: {
            type: "object",
            properties: {
              to: { type: "string" },
              amount: { type: "string" },
              asset: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "prepare_atomic_split",
    description:
      "Prepare an UNSIGNED atomic split transaction (one tx, payment op per recipient, stroop-exact) as XDR for a human/wallet to review and sign. Never signs, never holds keys. Testnet only.",
    inputSchema: {
      type: "object",
      properties: {
        sourceAccount: { type: "string", description: "Payer G... account (sequence fetched from Horizon)" },
        instruction: { type: "string" },
        totalAmount: { type: "number" },
        asset: { type: "string", enum: ["XLM", "USDC"], default: "XLM" },
        recipients: {
          type: "array",
          description: "Exactly the split recipients, in order: [{address, pct}] or [{address, amount}]",
          items: {
            type: "object",
            properties: {
              address: { type: "string" },
              pct: { type: "number" },
              amount: { type: "string" },
            },
            required: ["address"],
          },
        },
        memo: { type: "string" },
      },
      required: ["sourceAccount", "recipients"],
    },
  },
];

async function callTool(name, args = {}) {
  switch (name) {
    case "parse_invoice": {
      const invoice = parseInvoice(args.instruction);
      const split = splitStroops(invoice.amount, invoice.split);
      return { invoice, splitAmounts: split };
    }
    case "create_payment_request": {
      const invoice = args.instruction ? parseInvoice(args.instruction) : null;
      const amount = args.amount ?? invoice?.amount;
      if (amount == null) throw new Error("amount unknown — ask the human, do not guess");
      const asset = args.asset || (invoice?.currency === "XLM" ? "XLM" : "USDC");
      const destination = args.invoiceId
        ? encodeMuxedAccountToAddress(
            encodeMuxedAccount(args.destination, String(args.invoiceId)),
          )
        : args.destination;
      const memo = args.memo ?? (invoice?.memo ? `TalkPay: ${invoice.memo}` : undefined);
      const link = buildSep7Link({ destination, amount, asset, memo });
      return {
        invoice,
        destination,
        muxed: Boolean(args.invoiceId),
        invoiceId: args.invoiceId ?? null,
        amount,
        asset,
        sep7Link: link,
        qrPayload: link,
        whatsappShareLink: whatsappShareLink({
          recipient: invoice?.recipient,
          amount,
          currency: asset,
          memo: invoice?.memo,
          payLink: link,
        }),
        network: "stellar:testnet",
      };
    }
    case "check_payment": {
      if (args.txHash) {
        const tx = await server.transactions().transaction(args.txHash).call();
        const ops = await server.operations().forTransaction(args.txHash).call();
        const payments = ops.records
          .filter((op) => op.type === "payment")
          .map((op) => ({
            to: op.to,
            toMuxed: op.to_muxed ?? null,
            toMuxedId: op.to_muxed_id ?? null,
            amount: op.amount,
            asset: op.asset_code || "XLM",
            assetIssuer: op.asset_issuer ?? null,
          }));
        const result = {
          txHash: args.txHash,
          successful: tx.successful,
          ledger: tx.ledger_attr,
          memo: tx.memo ?? null,
          payments,
          explorer: `https://stellar.expert/explorer/testnet/tx/${args.txHash}`,
        };
        if (args.expected) {
          result.verification = verifyPaymentOps(ops.records, args.expected);
        }
        return result;
      }
      if (args.destination && args.expectedAmount != null) {
        const { total, payments } = await sumPaymentsTo({
          baseAccount: args.destination,
          muxedId: args.invoiceId ?? null,
          asset: args.asset || "XLM",
        });
        return {
          destination: args.destination,
          invoiceId: args.invoiceId ?? null,
          asset: args.asset || "XLM",
          expectedAmount: args.expectedAmount,
          paidTotal: total,
          status: invoiceStatus(args.expectedAmount, total),
          paymentCount: payments.length,
        };
      }
      throw new Error("Provide txHash, or destination + expectedAmount");
    }
    case "prepare_atomic_split": {
      const invoice = args.instruction ? parseInvoice(args.instruction) : null;
      const total = args.totalAmount ?? invoice?.amount;
      const assetCode = args.asset || "XLM";
      const asset = assetCode === "USDC" ? USDC : Asset.native();
      let amounts;
      if (args.recipients.every((r) => r.amount != null)) {
        amounts = args.recipients.map((r) => String(r.amount));
      } else if (total != null && args.recipients.length === 2) {
        const split = {
          with: "collaborator",
          minePct: args.recipients[0].pct ?? invoice?.split?.minePct,
          theirPct: args.recipients[1].pct ?? invoice?.split?.theirPct,
        };
        if (split.minePct == null || split.theirPct == null) {
          throw new Error("Split percentages unknown — ask the human");
        }
        const s = splitStroops(total, split);
        amounts = [s.mine, s.theirs];
      } else {
        throw new Error("Provide recipient amounts, or totalAmount + 2 recipients with pct");
      }
      const account = await server.loadAccount(args.sourceAccount);
      const builder = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
      });
      args.recipients.forEach((r, i) => {
        builder.addOperation(
          Operation.payment({ destination: r.address, asset, amount: amounts[i] }),
        );
      });
      const memo = args.memo ?? (invoice?.memo ? `TalkPay: ${invoice.memo}` : null);
      if (memo) builder.addMemo(Memo.text(memo.slice(0, 28)));
      const tx = builder.setTimeout(300).build();
      return {
        unsignedXdr: tx.toXDR(),
        network: "stellar:testnet",
        asset: assetCode,
        totalAmount: total ?? null,
        payments: args.recipients.map((r, i) => ({
          to: r.address,
          amount: amounts[i],
          asset: assetCode,
        })),
        memo,
        warning:
          "UNSIGNED. A human must review amounts/destinations and sign in their own wallet. TalkPay never holds keys.",
        quoteHint:
          assetCode === "XLM" && invoice?.currency === "USD"
            ? await fetchXlmQuote(invoice.amount).catch(() => null)
            : null,
      };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // notification
  try {
    let result;
    if (method === "initialize") {
      result = {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "talkpay", version: "0.2.0" },
      };
    } else if (method === "ping") {
      result = {};
    } else if (method === "tools/list") {
      result = { tools: TOOLS };
    } else if (method === "tools/call") {
      const data = await callTool(params.name, params.arguments || {});
      result = {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        structuredContent: data,
      };
    } else {
      throw new Error(`Method not found: ${method}`);
    }
    send({ jsonrpc: "2.0", id, result });
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: `Error: ${err.message}` }],
        isError: true,
      },
    });
  }
});
