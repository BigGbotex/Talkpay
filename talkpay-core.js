/**
 * TalkPay shared core — used by the web app, CLI demo, and MCP server.
 * Pure helpers + Horizon read calls. No keys are ever handled here:
 * signing always happens in the payer's own wallet (production) or with
 * fresh Friendbot-funded testnet demo keys (demo only).
 */

export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";

/**
 * Circle USDC issuer on Stellar TESTNET.
 * Verified 2026-12-23 against Circle docs
 * (developers.circle.com/stablecoins/quickstarts/transfer-usdc-stellar)
 * and Stellar x402 docs (developers.stellar.org). Mainnet issuer differs;
 * TalkPay demo code is testnet-only and must never reuse this on mainnet.
 */
export const USDC_TESTNET_ISSUER =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
export const USDC_TESTNET_SAC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

/** Build a SEP-7 payment request link. USDC links carry asset_code+issuer. */
export function buildSep7Link({ destination, amount, asset = "XLM", memo, msg }) {
  const params = new URLSearchParams();
  params.set("destination", destination);
  if (amount != null && amount !== "") params.set("amount", String(amount));
  if (asset === "USDC") {
    params.set("asset_code", "USDC");
    params.set("asset_issuer", USDC_TESTNET_ISSUER);
  }
  if (memo) {
    params.set("memo", String(memo).slice(0, 28));
    params.set("memo_type", "MEMO_TEXT");
  }
  params.set("msg", msg || "TalkPay invoice");
  return `stellar:pay?${params.toString()}`;
}

/**
 * Per-invoice muxed (M...) address from a base G... account + invoice id.
 * Memo-less reconciliation: the invoice id rides inside the address.
 * `sdk` is @stellar/stellar-sdk (browser global or npm import).
 */
export function muxedAddress(sdk, baseAccount, invoiceId) {
  const mux = sdk.encodeMuxedAccount(baseAccount, String(invoiceId));
  return sdk.encodeMuxedAccountToAddress(mux);
}

/** Invoice lifecycle state from expected vs actually-paid (same asset). */
export function invoiceStatus(expected, paid) {
  const e = Number(expected);
  const p = Number(paid);
  if (!(e > 0)) return "unpaid";
  if (p <= 0) return "unpaid";
  if (p < e - 1e-7) return "partial";
  if (p > e + 1e-7) return "overpaid";
  return "paid";
}

/** WhatsApp share link with a Pidgin template — how freelancers invoice. */
export function whatsappShareLink({ recipient, amount, currency, memo, payLink }) {
  const lines = [
    `Hello ${recipient || "boss"}, na TalkPay invoice be this 🙏`,
    `Amount: ${amount} ${currency}${memo ? ` for ${memo}` : ""}.`,
    `Abeg pay am here (Stellar): ${payLink}`,
    `Once e land, receipt go show on-chain. Thank you!`,
  ];
  return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
}

/**
 * Asset-exact verification of Horizon payment operations against an
 * expected list [{to, amount, asset}] where asset is "XLM" or "USDC".
 * Returns {ok, checks:[{expected, found}]} — never trusts the pitch.
 */
export function verifyPaymentOps(ops, expected) {
  const payments = (ops || []).filter((op) => op.type === "payment");
  const checks = expected.map((exp) => {
    const found = payments.find((op) => {
      const assetOk =
        exp.asset === "USDC"
          ? op.asset_code === "USDC" && op.asset_issuer === USDC_TESTNET_ISSUER
          : op.asset_type === "native";
      const toOk = op.to === exp.to || op.to_muxed === exp.to;
      const amountOk = Math.abs(Number(op.amount) - Number(exp.amount)) < 1e-7;
      return assetOk && toOk && amountOk;
    });
    return { expected: exp, found: found || null };
  });
  return { ok: checks.every((c) => c.found), checks };
}

/**
 * Sourced XLM conversion quote for a USD amount, from the Stellar
 * testnet order book (best bid, USDC/XLM). This is a quote for demo
 * settlement labelling — testnet liquidity is thin, so we surface the
 * source, rate, and timestamp instead of pretending precision.
 */
export async function fetchXlmQuote(amountUsd, fetchFn = fetch) {
  const url =
    `${HORIZON_TESTNET}/order_book?selling_asset_type=credit_alphanum4` +
    `&selling_asset_code=USDC&selling_asset_issuer=${USDC_TESTNET_ISSUER}` +
    `&buying_asset_type=native&limit=1`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Horizon order_book HTTP ${res.status}`);
  const book = await res.json();
  const bid = book.bids && book.bids[0];
  if (!bid) throw new Error("No USDC/XLM bids on testnet order book");
  const xlmPerUsd = Number(bid.price); // XLM per 1 USDC at best bid
  const xlmAmount = Math.round(amountUsd * xlmPerUsd * 1e7) / 1e7;
  return {
    amountUsd,
    xlmPerUsd,
    xlmAmount,
    source: "Stellar testnet Horizon order_book, best bid USDC/XLM",
    quotedAt: new Date().toISOString(),
  };
}

/** Sum payments to a destination (optionally muxed id / memo) from Horizon. */
export async function sumPaymentsTo({
  baseAccount,
  muxedId = null,
  memo = null,
  asset = "XLM",
  fetchFn = fetch,
}) {
  const url = `${HORIZON_TESTNET}/accounts/${baseAccount}/payments?limit=100&order=desc`;
  const res = await fetchFn(url);
  if (res.status === 404) return { total: 0, payments: [] };
  if (!res.ok) throw new Error(`Horizon payments HTTP ${res.status}`);
  const page = await res.json();
  const records = page._embedded?.records || [];
  const matching = records.filter((op) => {
    if (op.type !== "payment") return false;
    const assetOk =
      asset === "USDC"
        ? op.asset_code === "USDC" && op.asset_issuer === USDC_TESTNET_ISSUER
        : op.asset_type === "native";
    if (!assetOk) return false;
    if (muxedId != null) {
      return String(op.to_muxed_id ?? "") === String(muxedId);
    }
    return true;
  });
  // Memo filtering needs the parent tx; only applied when caller asks and
  // records carry it (Horizon payment records do not include memo by
  // default, so memo matching is done by check_payment via tx lookup).
  void memo;
  const total = matching.reduce((s, op) => s + Number(op.amount), 0);
  return { total: Math.round(total * 1e7) / 1e7, payments: matching };
}
