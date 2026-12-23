/**
 * TalkPay — browser app. Type am like you talk am.
 *
 * Flow: Pidgin/English instruction -> parsed invoice -> SEP-7 payment
 * request (link + QR + WhatsApp share, per-invoice muxed M... address)
 * -> optional testnet settlement with in-browser demo wallets (atomic
 * split: one tx, one payment op per recipient) -> receipt verified
 * op-by-op, asset-exact, back from Horizon. Invoices persist in
 * localStorage with unpaid/partial/paid status polled from Horizon.
 *
 * Safety: demo keys are generated fresh in the browser, funded by
 * Friendbot with worthless testnet XLM, never leave the page. No
 * mainnet keys, no custody. Production hands the SEP-7 link to the
 * payer's own wallet.
 */
import { parseInvoice, splitAmounts, splitStroops } from "./parser.js";
import {
  USDC_TESTNET_ISSUER,
  buildSep7Link,
  fetchXlmQuote,
  invoiceStatus,
  muxedAddress,
  sumPaymentsTo,
  verifyPaymentOps,
  whatsappShareLink,
} from "./talkpay-core.js";

const sdk = window.StellarSdk;
const { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } = sdk;

const server = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", USDC_TESTNET_ISSUER);
const $ = (id) => document.getElementById(id);
const LS_KEY = "talkpay-invoices";

let demoPayer = null;
let demoMe = null;
let demoCollaborator = null;
let lastInvoice = null;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

// --- Live preview + step tracker (driven by real parser output) ----------
function setStep(n) {
  document.querySelectorAll(".steps li").forEach((li) => {
    const s = Number(li.dataset.step);
    li.classList.toggle("done", s <= n);
    li.querySelector(".step-dot").textContent = s <= n ? "✓" : String(s);
  });
}
function fmtAmt(v, cur) {
  if (v == null) return "—";
  const n = Number(v);
  const num = Number.isInteger(n) ? n.toLocaleString("en-US") : String(n);
  return cur === "NGN" ? `₦${num}` : `${num} ${cur}`;
}
function titleCase(s) {
  return String(s ?? "").replace(/\b\w/g, (c) => c.toUpperCase());
}
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function countUp(el, target, cur) {
  if (target == null || reducedMotion) { el.textContent = fmtAmt(target, cur); return; }
  const from = Number(el.dataset.v || 0);
  const t0 = performance.now();
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / 650);
    const eased = 1 - Math.pow(1 - k, 3);
    const v = from + (Number(target) - from) * eased;
    el.textContent = fmtAmt(Number.isInteger(Number(target)) ? Math.round(v) : v.toFixed(2), cur);
    if (k < 1) requestAnimationFrame(tick);
    else el.dataset.v = String(target);
  };
  requestAnimationFrame(tick);
}
function updatePreview(invoice, parts) {
  const cur = invoice.currency ?? "USD";
  countUp($("pvTotal"), invoice.amount, cur);
  const pv = document.getElementById("preview");
  pv.classList.remove("flash"); void pv.offsetWidth; pv.classList.add("flash");
  $("pvPurpose").textContent =
    [titleCase(invoice.memo), invoice.recipient].filter(Boolean).join(" · ") || "Invoice";
  const minePct = invoice.split ? invoice.split.minePct : 100;
  $("pvMinePct").textContent = `${minePct}%`;
  countUp($("pvMineAmt"), parts.mine, cur);
  $("pvMineBar").style.width = `${minePct}%`;
  $("pvFrom").textContent = invoice.recipient ? `${invoice.recipient} (Payer)` : "— not found yet";
  if (invoice.split) {
    $("pvTheirsWrap").style.display = "";
    $("pvTheirPct").textContent = `${invoice.split.theirPct}%`;
    $("pvTheirName").textContent = invoice.split.with;
    countUp($("pvTheirAmt"), parts.theirs, cur);
    $("pvTheirBar").style.width = `${invoice.split.theirPct}%`;
    $("pvSplit").textContent =
      `You (${minePct}% / ${fmtAmt(parts.mine, cur)}) · ` +
      `${invoice.split.with} (${invoice.split.theirPct}% / ${fmtAmt(parts.theirs, cur)})`;
  } else {
    $("pvTheirsWrap").style.display = "none";
    $("pvSplit").textContent = `You (100% / ${fmtAmt(parts.mine, cur)}) — no split`;
  }
  $("pvFoot").textContent =
    invoice.amount != null
      ? "Atomic settlement ready · verified back from Horizon after payment"
      : "Type an amount make TalkPay see am — no guessing";
}
$("connectBtn").addEventListener("click", () => {
  document.getElementById("settlement").scrollIntoView({ behavior: "smooth" });
  $("connectNote").innerHTML =
    "<strong>Honest demo:</strong> no real wallet connect here — generate Friendbot-funded " +
    "testnet demo wallets below. In production the payer approves the SEP-7 link in their own wallet; TalkPay never holds keys.";
});

// --- 1. Parse -------------------------------------------------------------
function doParse() {
  const invoice = parseInvoice($("instruction").value);
  lastInvoice = invoice;
  const parts = splitAmounts(invoice.amount, invoice.split);
  updatePreview(invoice, parts);
  setStep(1);
  $("parsed").innerHTML = `
    <dl class="kv">
      <dt>Payer</dt><dd>${esc(invoice.recipient ?? "— not found, type it below")}</dd>
      <dt>Amount</dt><dd>${invoice.amount != null ? `${invoice.amount} ${esc(invoice.currency)}` : "— not found"}</dd>
      <dt>Purpose</dt><dd>${esc(invoice.memo ?? "—")}</dd>
      ${invoice.split ? `<dt>Split</dt><dd>Me ${invoice.split.minePct}% (${parts.mine}) · ${esc(invoice.split.with)} ${invoice.split.theirPct}% (${parts.theirs}) — atomic, one tx</dd>` : ""}
      <dt>Understood</dt><dd>${esc(invoice.confidence.join(", ") || "nothing yet — try an example")}</dd>
    </dl>`;
  if (invoice.recipient) $("recipientName").value = invoice.recipient;
  if (invoice.amount != null) $("amount").value = invoice.amount;
  if (invoice.currency === "USDC") $("asset").value = "USDC";
  $("memo").value = `TalkPay: ${invoice.memo ?? "invoice"}`.slice(0, 28);
}
$("parseBtn").addEventListener("click", doParse);
document.querySelectorAll(".chip").forEach((chip) =>
  chip.addEventListener("click", () => {
    $("instruction").value = chip.dataset.example;
    doParse();
  }),
);

// --- Invoice store (localStorage) -----------------------------------------
function loadInvoices() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "[]");
  } catch {
    return [];
  }
}
function saveInvoice(inv) {
  const all = loadInvoices().filter((i) => i.id !== inv.id);
  all.unshift(inv);
  localStorage.setItem(LS_KEY, JSON.stringify(all.slice(0, 50)));
  renderInvoices();
}
function renderInvoices(statuses = {}) {
  const all = loadInvoices();
  $("invoiceList").innerHTML = all.length
    ? `<dl class="kv">${all
        .map(
          (i) => `<dt>#${esc(i.id)}</dt><dd>${esc(i.amount)} ${esc(i.asset)} · ${esc(i.payer || "")} · <strong>${esc(statuses[i.id] ?? i.status ?? "unpaid")}</strong><br><code>${esc(i.muxed)}</code></dd>`,
        )
        .join("")}</dl>`
    : `<p class="muted">No invoices yet — generate a payment request above.</p>`;
}
async function refreshInvoices() {
  const all = loadInvoices();
  const statuses = {};
  for (const inv of all) {
    try {
      const { total } = await sumPaymentsTo({
        baseAccount: inv.baseAccount,
        muxedId: inv.id,
        asset: inv.asset,
      });
      statuses[inv.id] = `${invoiceStatus(inv.amount, total)} (${total}/${inv.amount} ${inv.asset})`;
      inv.status = invoiceStatus(inv.amount, total);
    } catch {
      statuses[inv.id] = "status check failed";
    }
  }
  localStorage.setItem(LS_KEY, JSON.stringify(all));
  renderInvoices(statuses);
}
$("refreshInvoices").addEventListener("click", refreshInvoices);
setInterval(() => {
  if (loadInvoices().length) refreshInvoices().catch(() => {});
}, 15000);

// --- 2. SEP-7 payment request ---------------------------------------------
function doRequest() {
  const base = $("destination").value.trim();
  const amount = $("amount").value.trim();
  const asset = $("asset").value;
  const memo = $("memo").value.trim().slice(0, 28);
  if (!/^G[A-Z2-7]{55}$/.test(base)) {
    alert("Enter a valid Stellar address (starts with G, 56 chars) — or generate demo wallets below and I'll fill it in.");
    return;
  }
  if (!amount || Number(amount) <= 0) {
    alert("Enter an amount greater than 0.");
    return;
  }
  const invoiceId = String(Date.now());
  const muxed = muxedAddress(sdk, base, invoiceId);
  const link = buildSep7Link({
    destination: muxed,
    amount,
    asset,
    memo,
    msg: "TalkPay invoice",
  });
  $("payLink").href = link;
  $("payLink").textContent = link;
  $("muxedInfo").innerHTML =
    `Invoice #${invoiceId} · muxed address <code>${esc(muxed)}</code> ` +
    `(asset: ${asset}${asset === "USDC" ? ", Circle testnet issuer" : ""})`;
  $("whatsappLink").href = whatsappShareLink({
    recipient: $("recipientName").value.trim(),
    amount,
    currency: asset,
    memo: lastInvoice?.memo,
    payLink: link,
  });
  $("qr").innerHTML = "";
  new window.QRCode($("qr"), { text: link, width: 180, height: 180 });
  $("requestOut").hidden = false;
  setStep(2);
  saveInvoice({
    id: invoiceId,
    baseAccount: base,
    muxed,
    amount: Number(amount),
    asset,
    payer: $("recipientName").value.trim(),
    status: "unpaid",
    createdAt: new Date().toISOString(),
  });
}
$("requestBtn").addEventListener("click", doRequest);

// --- 3. Demo wallets, trustlines, atomic settlement ------------------------
async function fund(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`Friendbot HTTP ${res.status}`);
}

async function submit(keypair, ops, memo) {
  const account = await server.loadAccount(keypair.publicKey());
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  });
  ops.forEach((op) => builder.addOperation(op));
  if (memo) builder.addMemo(Memo.text(memo.slice(0, 28)));
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  return server.submitTransaction(tx);
}

$("walletBtn").addEventListener("click", async () => {
  $("walletBtn").disabled = true;
  $("wallets").textContent = "Generating + funding testnet wallets via Friendbot…";
  try {
    demoPayer = Keypair.random();
    demoMe = Keypair.random();
    demoCollaborator = Keypair.random();
    await fund(demoPayer.publicKey());
    await fund(demoMe.publicKey());
    await fund(demoCollaborator.publicKey());
    $("destination").value = demoMe.publicKey();
    $("wallets").innerHTML = `
      <dl class="kv">
        <dt>Payer (demo)</dt><dd><code>${demoPayer.publicKey()}</code></dd>
        <dt>Me / issuer (demo)</dt><dd><code>${demoMe.publicKey()}</code></dd>
        <dt>Collaborator (demo)</dt><dd><code>${demoCollaborator.publicKey()}</code></dd>
      </dl>
      <p class="muted">Funded with testnet XLM. Secret keys stay in this tab's memory only.</p>`;
    $("payBtn").disabled = false;
    $("trustBtn").disabled = false;
  } catch (err) {
    $("wallets").textContent = `Could not fund demo wallets: ${err.message}. Check connection and retry.`;
  } finally {
    $("walletBtn").disabled = false;
  }
});

$("trustBtn").addEventListener("click", async () => {
  if (!demoPayer) return;
  $("trustBtn").disabled = true;
  $("receipt").textContent = "Adding Circle testnet USDC trustlines…";
  try {
    const hashes = [];
    for (const kp of [demoPayer, demoMe, demoCollaborator]) {
      const r = await submit(kp, [Operation.changeTrust({ asset: USDC })]);
      hashes.push(r.hash);
    }
    $("receipt").innerHTML =
      `<p class="ok">✅ USDC trustlines added</p>` +
      hashes.map((h) => `<p><code>${esc(h)}</code></p>`).join("") +
      `<p class="muted">Fund the payer with testnet USDC at faucet.circle.com to settle in USDC; otherwise XLM quote fallback applies.</p>`;
  } catch (err) {
    $("receipt").textContent = `Trustline failed: ${err.message}`;
  } finally {
    $("trustBtn").disabled = false;
  }
});

$("payBtn").addEventListener("click", async () => {
  const amount = Number($("amount").value.trim());
  const assetCode = $("asset").value;
  const memo = $("memo").value.trim().slice(0, 28);
  if (!demoPayer || !(amount > 0)) {
    alert("Generate demo wallets and check the amount first.");
    return;
  }
  $("payBtn").disabled = true;
  $("receipt").textContent = "Preparing atomic split payment…";
  try {
    let totalUnits = amount;
    let quoteNote = "";
    if (assetCode === "XLM" && lastInvoice?.currency === "USD") {
      const quote = await fetchXlmQuote(amount);
      totalUnits = quote.xlmAmount;
      quoteNote =
        `<dt>Quote</dt><dd>$${amount} = ${quote.xlmAmount} XLM @ ${quote.xlmPerUsd} XLM/USD ` +
        `(${esc(quote.source)}, ${esc(quote.quotedAt)})</dd>`;
    }
    if (assetCode === "USDC") {
      const account = await server.loadAccount(demoPayer.publicKey());
      const line = account.balances.find(
        (b) => b.asset_code === "USDC" && b.asset_issuer === USDC_TESTNET_ISSUER,
      );
      const bal = line ? Number(line.balance) : 0;
      if (bal < amount) {
        throw new Error(
          `Payer holds ${bal} testnet USDC (need ${amount}). Add trustlines, fund payer at faucet.circle.com, or switch settlement asset to XLM for the quoted fallback. No fake USDC here.`,
        );
      }
    }
    const asset = assetCode === "USDC" ? USDC : Asset.native();
    const split = lastInvoice?.split;
    let payments;
    if (split) {
      const shares = splitStroops(totalUnits, split);
      payments = [
        { to: demoMe.publicKey(), amount: shares.mine, asset: assetCode, label: `Me ${split.minePct}%` },
        { to: demoCollaborator.publicKey(), amount: shares.theirs, asset: assetCode, label: `${split.with} ${split.theirPct}%` },
      ];
    } else {
      payments = [{ to: demoMe.publicKey(), amount: String(totalUnits), asset: assetCode, label: "Issuer" }];
    }
    const result = await submit(
      demoPayer,
      payments.map((p) => Operation.payment({ destination: p.to, asset, amount: p.amount })),
      memo,
    );
    const fetched = await server.transactions().transaction(result.hash).call();
    const ops = await server.operations().forTransaction(result.hash).call();
    const verification = verifyPaymentOps(ops.records, payments);
    setStep(verification.ok ? 4 : 3);
    $("receipt").innerHTML = `
      <p class="ok">✅ Paid &amp; verified on Stellar testnet (atomic, one tx)</p>
      <dl class="kv">
        ${quoteNote}
        ${payments.map((p) => `<dt>${esc(p.label)}</dt><dd>${esc(p.amount)} ${assetCode} → <code>${esc(p.to)}</code></dd>`).join("")}
        <dt>Memo</dt><dd>${esc(fetched.memo ?? "—")}</dd>
        <dt>Verification</dt><dd>asset-exact op check: ${verification.ok ? "PASS" : "FAIL"}</dd>
        <dt>Tx hash</dt><dd><code>${esc(result.hash)}</code></dd>
        <dt>Explorer</dt><dd><a href="https://stellar.expert/explorer/testnet/tx/${esc(result.hash)}" target="_blank" rel="noopener">View on Stellar Expert (testnet)</a></dd>
      </dl>`;
  } catch (err) {
    const detail = err?.response?.data?.extras?.result_codes
      ? JSON.stringify(err.response.data.extras.result_codes)
      : err.message;
    $("receipt").textContent = `Payment failed: ${detail}`;
  } finally {
    $("payBtn").disabled = false;
  }
});

doParse();
renderInvoices();
