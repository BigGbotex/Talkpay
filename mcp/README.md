# TalkPay MCP server

Agent-callable Pidgin invoicing on Stellar testnet. **Never holds keys,
never signs** — it parses, builds payment requests, prepares *unsigned*
atomic split transactions for human review, and verifies payments
read-only via Horizon.

## Run

```bash
npm install
npm run mcp        # stdio JSON-RPC server
npm run test:mcp   # smoke test: initialize, tools/list, real tool calls
```

MCP client config (e.g. Claude Desktop / Cursor):

```json
{
  "mcpServers": {
    "talkpay": {
      "command": "node",
      "args": ["/absolute/path/to/talkpay/mcp/server.mjs"]
    }
  }
}
```

## Tools

| Tool | What it does |
|---|---|
| `parse_invoice` | English/Pidgin instruction → structured invoice (nulls = ask, never guess) |
| `create_payment_request` | SEP-7 link + QR payload, optional muxed M… invoice address, WhatsApp share link |
| `check_payment` | Horizon verification by tx hash (asset-exact) or destination+muxed id (unpaid/partial/paid/overpaid) |
| `prepare_atomic_split` | Unsigned XDR: one tx, payment op per recipient, stroop-exact split |

## Sample transcript (real output, trimmed)

```
→ initialize
← {"serverInfo":{"name":"talkpay","version":"0.2.0"}, ...}

→ tools/call parse_invoice
  {"instruction":"Abeg charge Tunde 20 dollars for video work"}
← {"invoice":{"recipient":"Tunde","amount":20,"currency":"USD",
    "memo":"video work","split":null,...}}

→ tools/call create_payment_request
  {"instruction":"Invoice Amara $50 for logo, split 70/30 with Tunde",
   "destination":"G...issuer...", "invoiceId":"12345"}
← {"destination":"MBBD47IF... (muxed M... address)",
    "sep7Link":"stellar:pay?destination=M...&amount=50&asset_code=USDC
      &asset_issuer=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
      &memo=TalkPay%3A+logo&memo_type=MEMO_TEXT&msg=TalkPay+invoice",
    "whatsappShareLink":"https://wa.me/?text=Hello%20Amara%2C%20na%20TalkPay..."}

→ tools/call prepare_atomic_split
  {"sourceAccount":"G...payer...",
   "instruction":"Invoice Amara $50 for logo, split 70/30 with Tunde",
   "recipients":[{"address":"G...me..."},{"address":"G...tunde..."}]}
← {"unsignedXdr":"AAAAAgAAAABCPn0F8uyvv+wZKyFaPxvp...",
    "payments":[{"amount":"35.0000000"},{"amount":"15.0000000"}],
    "warning":"UNSIGNED. A human must review and sign in their own wallet."}

→ tools/call check_payment
  {"txHash":"e5beead5af03820266e57376ccbf37ad7bdbf81bb9695c37a2f2e2755d17a079"}
← {"successful":true,"memo":"TalkPay: logo","payments":[
    {"amount":"312.9134925","asset":"XLM",...},
    {"amount":"134.1057825","asset":"XLM",...}]}
```

This is the "Agents got wallets" track, inverted: instead of another
x402 paywall (the Ideas tab warns those are saturated), TalkPay makes
freelancer invoices that **humans and AI agents can both create and pay**.
