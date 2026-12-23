/**
 * TalkPay invoice parser — rule-based, English + Nigerian Pidgin.
 *
 * Honest scope: this is a deterministic parser, not an LLM. It handles the
 * sentence shapes freelancers actually type ("Invoice Amara $50 for logo,
 * split 70/30 with Tunde", "Abeg charge Tunde 20 dollars for video work").
 * Anything it cannot find is returned as null so the UI/agent can ask —
 * it never guesses a recipient or amount silently. Accuracy is measured
 * against scripts/eval-corpus.json (see scripts/run-eval.mjs).
 */

const STOP_NAMES = new Set([
  "me", "am", "her", "him", "them", "us", "for", "the", "a", "an",
  "somebody", "someone", "anybody", "client", "customer", "person",
  "my", "your", "this", "that", "please", "abeg", "who", "wetin",
]);

function titleCase(word) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * Parse an invoice instruction.
 * @param {string} input free text, English or Nigerian Pidgin
 * @returns {{recipient: string|null, amount: number|null, currency: string,
 *   memo: string|null, split: {with: string, minePct: number, theirPct: number}|null,
 *   confidence: string[]}}
 */
export function parseInvoice(input) {
  const text = String(input || "").trim();
  const lower = text.toLowerCase();
  const found = [];

  // --- Amount + currency ---
  // Explicit assets first ("50 USDC", "$50 USDC"), then $/dollars, then naira.
  // Supports "50k" (= 50,000) for naira-style amounts.
  let amount = null;
  let currency = "USD";
  const num = "([\\d,]+(?:\\.\\d+)?)(k)?";
  const amountPatterns = [
    { re: new RegExp(`${num}\\s*(?:usdc)\\b`, "i"), cur: "USDC" },
    { re: new RegExp(`${num}\\s*(?:xlm|lumens?)\\b`, "i"), cur: "XLM" },
    { re: new RegExp(`\\$\\s*${num}`, "i"), cur: "USD" },
    { re: new RegExp(`${num}\\s*(?:dollars?|usd|bucks)\\b`, "i"), cur: "USD" },
    { re: new RegExp(`(?:₦|ngn\\s*)${num}`, "i"), cur: "NGN" },
    { re: new RegExp(`${num}\\s*(?:naira)\\b`, "i"), cur: "NGN" },
    { re: new RegExp(`\\bnaira\\s+${num}`, "i"), cur: "NGN" },
  ];
  for (const { re, cur } of amountPatterns) {
    const m = text.match(re);
    if (m) {
      amount = parseFloat(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1);
      currency = cur;
      found.push("amount");
      break;
    }
  }

  if (amount == null) {
    const WORDS = { ten:10, twenty:20, thirty:30, forty:40, fifty:50, sixty:60,
      seventy:70, eighty:80, ninety:90, hundred:100 };
    const wm = lower.match(/\b(one\s+)?(ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\s+(dollars?|usd|usdc|xlm|naira)\b/);
    if (wm) {
      amount = WORDS[wm[2]];
      currency = wm[3] === "usdc" ? "USDC" : wm[3] === "xlm" ? "XLM" : wm[3] === "naira" ? "NGN" : "USD";
      found.push("amount");
    }
  }

  // --- Split ---
  // "split 70/30 with Tunde", "share am 60/40 with Bola", "70-30 with Chidi",
  // "give Tunde 30%", "Tunde go take 30 percent" (mine = remainder).
  let split = null;
  const splitPatterns = [
    /(?:split|share(?:\s+am)?|divide(?:\s+am)?)\s+(?:am\s+)?(\d{1,3})\s*[/\-]\s*(\d{1,3})\s+(?:with|give|for)\s+([A-Za-z]+)/i,
    /(\d{1,3})\s*[/\-]\s*(\d{1,3})\s+(?:split\s+)?(?:with|give)\s+([A-Za-z]+)/i,
  ];
  for (const re of splitPatterns) {
    const m = text.match(re);
    if (m) {
      const minePct = parseInt(m[1], 10);
      const theirPct = parseInt(m[2], 10);
      if (minePct + theirPct === 100 && !STOP_NAMES.has(m[3].toLowerCase())) {
        split = { with: titleCase(m[3]), minePct, theirPct };
        found.push("split");
      }
      break;
    }
  }
  if (!split) {
    const pctPatterns = [
      /\bgive\s+([A-Za-z]+)\s+(\d{1,3})\s*(?:%|percent)/i,
      /\b([A-Za-z]+)\s+(?:go\s+)?(?:take|collect|get)\s+(\d{1,3})\s*(?:%|percent)/i,
    ];
    for (const re of pctPatterns) {
      const m = text.match(re);
      if (m && !STOP_NAMES.has(m[1].toLowerCase())) {
        const theirPct = parseInt(m[2], 10);
        if (theirPct > 0 && theirPct < 100) {
          split = { with: titleCase(m[1]), minePct: 100 - theirPct, theirPct };
          found.push("split");
        }
        break;
      }
    }
  }

  // --- Recipient ---
  let recipient = null;
  const recipientPatterns = [
    /\b(?:send\s+(?:an?\s+)?invoice\s+to|invoice\s+for)\s+([A-Za-z]+)/i,
    /\b(?:invoice|charge|bill)\s+([A-Za-z]+)/i,
    /\bcollect\s+(?:[\d,$₦][\d,.\w$₦]*\s+(?:(?:dollars?|usd|usdc|xlm|naira)\s+)?)?(?:money\s+)?from\s+([A-Za-z]+)/i,
    /\bmake\s+([A-Za-z]+)\s+pay\b/i, // Pidgin: "make Amara pay $50"
    /\b([A-Za-z]+)\s+suppose\s+pay\b/i,
    /\b([A-Za-z]+)\s+go\s+pay\b/i, // Pidgin: "Amara go pay $50"
    /\b([A-Za-z]+)\s+owes?\s+(?:me|us)\b/i,
  ];
  for (const re of recipientPatterns) {
    const m = text.match(re);
    if (m && !STOP_NAMES.has(m[1].toLowerCase())) {
      recipient = titleCase(m[1]);
      found.push("recipient");
      break;
    }
  }

  // --- Memo / purpose: "for logo", "for video work", "na for design" ---
  let memo = null;
  const memoMatch = lower.match(
    /\bfor\s+(?:the\s+|my\s+)?([a-z][a-z0-9 ]*?)(?:,|\.|$|\bsplit\b|\bshare\b|\bdivide\b|\bgive\b|\babeg\b)/i,
  );
  if (memoMatch) {
    const cleaned = memoMatch[1].trim().replace(/\s+/g, " ");
    if (cleaned && cleaned.length <= 28 && !/^\d/.test(cleaned)) {
      memo = cleaned;
      found.push("memo");
    }
  }

  return { recipient, amount, currency, memo, split, confidence: found };
}

/**
 * Stroop-exact split of a total amount (in whole units, up to 7dp).
 * Remainder rule: the collaborator share is floored to the stroop and
 * "mine" (the invoice issuer) absorbs the remainder, so the two shares
 * always sum exactly to the total. Returns decimal strings at 7dp.
 */
export function splitStroops(amount, split) {
  if (!split || amount == null) return null;
  const total = BigInt(Math.round(Number(amount) * 1e7));
  const theirs = (total * BigInt(split.theirPct)) / 100n; // floor
  const mine = total - theirs; // remainder to issuer
  const fmt = (s) => {
    const neg = s < 0n;
    const abs = neg ? -s : s;
    return `${neg ? "-" : ""}${abs / 10000000n}.${String(abs % 10000000n).padStart(7, "0")}`;
  };
  return { mine: fmt(mine), theirs: fmt(theirs), total: fmt(total) };
}

/** Split an amount by percentage (numeric convenience wrapper). */
export function splitAmounts(amount, split) {
  if (amount == null) return null;
  if (!split) return { mine: Number(amount), theirs: 0 };
  const s = splitStroops(amount, split);
  if (!s) return null;
  return { mine: Number(s.mine), theirs: Number(s.theirs) };
}
