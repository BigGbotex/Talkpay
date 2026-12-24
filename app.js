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
// Freighter (real wallet connect, testnet only). Address persists in
// localStorage but is only shown as connected after Freighter itself
// confirms it via getAddress() — never a fake connected state.
const LS_FREIGHTER = "talkpay-freighter-address";
let freighterAddress = null;
let freighterAvailable = null; // null=unknown, true/false after check
const freighterApi = () => window.freighterApi || null;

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
  parts = parts || { mine: null, theirs: null };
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
// --- Freighter wallet connect (real, testnet-only) -------------------------
const truncAddr = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
function setWalletStatus(html, cls = "") {
  const el = $("walletStatus");
  el.innerHTML = html;
  el.className = `wallet-status ${cls}`;
}
function renderConnectBtn() {
  const btn = $("connectBtn");
  btn.classList.toggle("connected", Boolean(freighterAddress));
  if (freighterAddress) {
    btn.innerHTML = `<i class="dot"></i> ${esc(truncAddr(freighterAddress))}`;
    btn.title = `Freighter connected (testnet): ${freighterAddress} — click to disconnect`;
  } else if (freighterAvailable === false) {
    btn.textContent = "Install Freighter";
    btn.title = "Freighter extension not detected — demo wallets below need no install";
  } else {
    btn.textContent = "▣ Connect Wallet";
    btn.title = "Connect Freighter (Stellar testnet)";
  }
  $("freighterPayBtn").disabled = !freighterAddress;
}
async function freighterNetworkOk(api) {
  const details = await api.getNetworkDetails();
  if (details?.error) throw new Error(details.error.message || "Could not read Freighter network");
  const pass = details?.networkPassphrase;
  const net = details?.network;
  return { ok: pass === Networks.TESTNET || net === "TESTNET", network: net || pass || "unknown" };
}
function warnWrongNetwork(network) {
  setWalletStatus(
    `⚠️ <strong>Freighter is on ${esc(network)}, TalkPay demo is testnet-only.</strong> ` +
      `Open Freighter → network selector → switch to <strong>Testnet</strong>, then reconnect. Nothing was signed.`,
    "warn",
  );
  document.getElementById("settlement").scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
}
async function checkFreighter() {
  const api = freighterApi();
  if (!api?.isConnected) { freighterAvailable = false; renderConnectBtn(); return; }
  try {
    const { isConnected, error } = await api.isConnected();
    freighterAvailable = Boolean(isConnected) && !error;
  } catch { freighterAvailable = false; }
  if (freighterAvailable && localStorage.getItem(LS_FREIGHTER)) {
    try {
      const { address, error } = await api.getAddress();
      if (!error && address && address === localStorage.getItem(LS_FREIGHTER)) {
        freighterAddress = address;
        setWalletStatus(`✅ Freighter connected: <code>${esc(address)}</code> (testnet). You can pay the atomic split from your own wallet below.`, "ok");
      } else {
        localStorage.removeItem(LS_FREIGHTER);
      }
    } catch { localStorage.removeItem(LS_FREIGHTER); }
  }
  renderConnectBtn();
}
async function connectFreighter() {
  const api = freighterApi();
  // Re-check live: extension may have been injected after page load, so a
  // stale freighterAvailable===false must not block a real connect attempt.
  if (!api?.requestAccess) {
    setWalletStatus(
      `Freighter extension no dey this browser. <a href="https://www.freighter.app/" target="_blank" rel="noopener">Install Freighter</a> ` +
        `to pay from your own testnet wallet — or use the Friendbot demo wallets below, no install needed.`,
      "warn",
    );
    document.getElementById("settlement").scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
    return;
  }
  const btn = $("connectBtn");
  btn.disabled = true;
  btn.textContent = "Connecting…";
  try {
    const { isConnected, error: connErr } = await api.isConnected();
    if (connErr || !isConnected) {
      freighterAvailable = false;
      setWalletStatus(`Freighter extension no dey this browser. <a href="https://www.freighter.app/" target="_blank" rel="noopener">Install Freighter</a> — or use the demo wallets below.`, "warn");
      return;
    }
    const { address, error } = await api.requestAccess();
    if (error) throw new Error(error.message || "Freighter access was declined");
    if (!address) throw new Error("Freighter returned no address — unlock it and try again");
    const net = await freighterNetworkOk(api);
    freighterAddress = address;
    localStorage.setItem(LS_FREIGHTER, address);
    if (!net.ok) { warnWrongNetwork(net.network); return; }
    setWalletStatus(`✅ Freighter connected: <code>${esc(address)}</code> (testnet). Pay the atomic split from your own wallet with “Pay with Freighter” below.`, "ok");
    document.getElementById("settlement").scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
  } catch (err) {
    setWalletStatus(`Connect failed: ${esc(err.message)}. Demo wallets below still work.`, "warn");
  } finally {
    btn.disabled = false;
    renderConnectBtn();
  }
}
function disconnectFreighter() {
  freighterAddress = null;
  localStorage.removeItem(LS_FREIGHTER);
  setWalletStatus("Freighter disconnected from TalkPay (local state cleared; revoke site access inside Freighter if you want). Demo wallets still work.", "");
  renderConnectBtn();
}
$("connectBtn").addEventListener("click", () => {
  if (freighterAddress) disconnectFreighter();
  else connectFreighter();
});


// --- Voice input (Web Speech API, en-NG; browser-dependent, no fake state) --
let recognition = null;
let listening = false;
function setVoiceStatus(html, cls = "") {
  const el = $("voiceStatus");
  el.innerHTML = html;
  el.className = `wallet-status ${cls}`;
}
$("micBtn").addEventListener("click", () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    setVoiceStatus("🎙 Voice input no dey this browser — use Chrome or Edge make you fit talk am. Typing still works full-time.", "warn");
    return;
  }
  if (listening && recognition) { recognition.stop(); return; }
  recognition = new SR();
  recognition.lang = "en-NG";
  recognition.interimResults = true;
  recognition.continuous = false;
  let finalText = "";
  recognition.onstart = () => {
    listening = true;
    $("micBtn").classList.add("listening");
    $("micBtn").textContent = "⏹";
    setVoiceStatus("🎙 Dey listen… talk your invoice, e.g. “Invoice Amara fifty dollars for logo, split seventy thirty with Tunde”.", "ok");
  };
  recognition.onresult = (event) => {
    let interim = "";
    for (const result of event.results) {
      if (result.isFinal) finalText += result[0].transcript;
      else interim += result[0].transcript;
    }
    $("instruction").value = (finalText + interim).trim();
  };
  recognition.onerror = (event) => {
    const msg = event.error === "not-allowed" || event.error === "service-not-allowed"
      ? "Microphone permission denied — allow mic access for this site, or type am instead."
      : event.error === "no-speech"
        ? "I no hear anything — try again, talk clear near the mic."
        : `Voice input error (${event.error}) — typing still works.`;
    setVoiceStatus(`🎙 ${msg}`, "warn");
  };
  recognition.onend = () => {
    listening = false;
    $("micBtn").classList.remove("listening");
    $("micBtn").textContent = "🎙";
    if (finalText.trim()) {
      $("instruction").value = finalText.trim();
      setVoiceStatus(`✅ Heard: “${esc(finalText.trim())}” — parsing am now.`, "ok");
      doParse();
    }
  };
  try { recognition.start(); }
  catch { setVoiceStatus("🎙 Voice input could not start — typing still works.", "warn"); }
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
  else if (invoice.currency === "USD") $("asset").value = "XLM";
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

// Shared atomic-split preparation for demo-wallet AND Freighter payment.
// Destinations: issuer = destination field (or demo issuer), collaborator =
// demo collaborator wallet. Split without a collaborator address is an
// honest error, never a guessed address.
async function prepareSplitPayment(sourceAddress) {
  const amount = Number($("amount").value.trim());
  const assetCode = $("asset").value;
  const memo = ($("memo").value.trim() || "TalkPay: invoice").slice(0, 28);
  if (!(amount > 0)) throw new Error("Check the amount first — e must pass 0.");
  const issuer = $("destination").value.trim() || demoMe?.publicKey();
  if (!/^G[A-Z2-7]{55}$/.test(issuer || "")) {
    throw new Error("Enter your Stellar address (issuer) above, or generate demo wallets to fill it in.");
  }
  const split = lastInvoice?.split;
  if (split && !demoCollaborator) {
    throw new Error(`This invoice splits with ${split.with}, but no collaborator address yet — generate demo wallets (creates one) so both shares land atomically.`);
  }
  let totalUnits = amount;
  let quoteNote = "";
  if (assetCode === "XLM" && (lastInvoice?.currency === "USD" || lastInvoice?.currency === "USDC")) {
    const quote = await fetchXlmQuote(amount);
    totalUnits = quote.xlmAmount;
    quoteNote =
      `<dt>Quote</dt><dd>$${amount} = ${quote.xlmAmount} XLM @ ${quote.xlmPerUsd} XLM/USD ` +
      `(${esc(quote.source)}, ${esc(quote.quotedAt)}) — XLM fallback, labelled</dd>`;
  }
  let sourceAccount;
  try {
    sourceAccount = await server.loadAccount(sourceAddress);
  } catch {
    throw new Error(`Payer account ${truncAddr(sourceAddress)} not found on testnet — fund it with testnet XLM first (Friendbot).`);
  }
  if (assetCode === "USDC") {
    const line = sourceAccount.balances.find(
      (b) => b.asset_code === "USDC" && b.asset_issuer === USDC_TESTNET_ISSUER,
    );
    const bal = line ? Number(line.balance) : 0;
    if (bal < amount) {
      throw new Error(
        `Payer holds ${bal} testnet USDC (need ${amount})${line ? "" : " and has no USDC trustline"}. ` +
        `Fund at faucet.circle.com, or switch settlement asset to XLM for the quoted fallback. No fake USDC here.`,
      );
    }
  }
  const asset = assetCode === "USDC" ? USDC : Asset.native();
  let payments;
  if (split) {
    const shares = splitStroops(totalUnits, split);
    payments = [
      { to: issuer, amount: shares.mine, asset: assetCode, label: `Me ${split.minePct}%` },
      { to: demoCollaborator.publicKey(), amount: shares.theirs, asset: assetCode, label: `${split.with} ${split.theirPct}%` },
    ];
  } else {
    payments = [{ to: issuer, amount: String(totalUnits), asset: assetCode, label: "Issuer" }];
  }
  const builder = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  });
  payments.forEach((pay) =>
    builder.addOperation(Operation.payment({ destination: pay.to, asset, amount: pay.amount })),
  );
  builder.addMemo(Memo.text(memo));
  return { tx: builder.setTimeout(120).build(), payments, assetCode, quoteNote };
}

async function showReceipt(result, payments, assetCode, quoteNote, via) {
  const fetched = await server.transactions().transaction(result.hash).call();
  const ops = await server.operations().forTransaction(result.hash).call();
  const verification = verifyPaymentOps(ops.records, payments);
  setStep(verification.ok ? 4 : 3);
  $("receipt").innerHTML = `
    <p class="ok">✅ Paid &amp; verified on Stellar testnet (atomic, one tx, via ${esc(via)})</p>
    <dl class="kv">
      ${quoteNote}
      ${payments.map((p) => `<dt>${esc(p.label)}</dt><dd>${esc(p.amount)} ${assetCode} → <code>${esc(p.to)}</code></dd>`).join("")}
      <dt>Memo</dt><dd>${esc(fetched.memo ?? "—")}</dd>
      <dt>Verification</dt><dd>asset-exact op check: ${verification.ok ? "PASS" : "FAIL"}</dd>
      <dt>Tx hash</dt><dd><code>${esc(result.hash)}</code></dd>
      <dt>Explorer</dt><dd><a href="https://stellar.expert/explorer/testnet/tx/${esc(result.hash)}" target="_blank" rel="noopener">View on Stellar Expert (testnet)</a></dd>
    </dl>`;
  refreshInvoices().catch(() => {});
}
const errDetail = (err) =>
  err?.response?.data?.extras?.result_codes
    ? JSON.stringify(err.response.data.extras.result_codes)
    : err.message;

$("payBtn").addEventListener("click", async () => {
  if (!demoPayer) { alert("Generate demo wallets first."); return; }
  $("payBtn").disabled = true;
  $("receipt").textContent = "Preparing atomic split payment…";
  try {
    const { tx, payments, assetCode, quoteNote } = await prepareSplitPayment(demoPayer.publicKey());
    tx.sign(demoPayer);
    const result = await server.submitTransaction(tx);
    await showReceipt(result, payments, assetCode, quoteNote, "demo wallet");
  } catch (err) {
    $("receipt").textContent = `Payment failed: ${errDetail(err)}`;
  } finally {
    $("payBtn").disabled = false;
  }
});

$("freighterPayBtn").addEventListener("click", async () => {
  const api = freighterApi();
  if (!freighterAddress || !api?.signTransaction) {
    setWalletStatus("Connect Freighter first (nav button, testnet). Demo wallets below also work.", "warn");
    return;
  }
  $("freighterPayBtn").disabled = true;
  $("receipt").textContent = "Preparing atomic split for Freighter…";
  try {
    const net = await freighterNetworkOk(api);
    if (!net.ok) { warnWrongNetwork(net.network); $("receipt").textContent = "Payment not signed — Freighter network is not Testnet."; return; }
    const { tx, payments, assetCode, quoteNote } = await prepareSplitPayment(freighterAddress);
    $("receipt").textContent = "Approve the atomic split in Freighter…";
    const { signedTxXdr, error } = await api.signTransaction(tx.toXDR(), {
      networkPassphrase: Networks.TESTNET,
      address: freighterAddress,
    });
    if (error) throw new Error(error.message || "Freighter signing was declined");
    if (!signedTxXdr) throw new Error("Freighter returned no signed transaction");
    const signed = TransactionBuilder.fromXDR(signedTxXdr, Networks.TESTNET);
    const result = await server.submitTransaction(signed);
    await showReceipt(result, payments, assetCode, quoteNote, "Freighter");
  } catch (err) {
    $("receipt").textContent = `Freighter payment failed: ${errDetail(err)}`;
  } finally {
    $("freighterPayBtn").disabled = !freighterAddress;
  }
});

doParse();
renderInvoices();
checkFreighter();
