# OrbitReceipt

Creator tip and invoice requests on Stellar, with receipts anyone can
re-verify from the transaction hash alone.

Built for **Stellar Hacks: Full Orbit** (DoraHacks). Runs on **Stellar
testnet** - no real funds, no mainnet keys anywhere in this project.

## The problem

A creator posts "tip me in XLM" and then has to trust screenshots, DMs, or a
block explorer tab to know who paid what, for which request. A plain transfer
has no invoice context, and a screenshot proves nothing.

## What it does

1. **Create a payment request** - recipient public key, amount in XLM, and a
   note. The app generates a request ID (for example `tip-d5f3704b`) and a
   SEP-0007 `web+stellar:pay` URI any Stellar wallet can open.
2. **Payer pays with the request ID as the memo.** That memo is what binds an
   on-chain payment to a specific request. In the demo, a throwaway
   Friendbot-funded testnet payer does this in one click; a real payer would
   use their own wallet with the SEP-0007 link.
3. **Verify on Horizon.** The app fetches the transaction and its operations
   from Horizon testnet and checks: successful, recipient, amount, memo (and
   sender if supplied). A payment with the wrong memo or wrong amount is
   reported as **not verified**, with the exact mismatch named.
4. **Shareable receipt.** `/receipt/<tx-hash>?to=...&amount=...&memo=...`
   renders a receipt page that re-checks Horizon at view time - the page
   stores no trust, the chain is the source of truth. Every receipt links to
   Stellar Expert (testnet) and the raw Horizon record.

Who it is for: streamers, open-source maintainers, and freelancers who want
an invoice/tip link plus proof of payment they can paste anywhere.

## How to run

Requires Node.js 20+ and internet access to Horizon testnet + Friendbot.

```bash
npm install
npm run setup   # creates throwaway TESTNET demo accounts, funds via Friendbot, writes .env.local
npm start       # http://127.0.0.1:3000
```

Then open http://127.0.0.1:3000, create a request, and click
"Pay now with demo payer (testnet)". You should see a VERIFIED receipt with a
real testnet transaction hash within a few seconds.

Run the end-to-end smoke test (fresh accounts, real testnet payment,
receipt assertions, wrong-memo/wrong-amount rejection):

```bash
npm test
```

## Testnet proof

Real transactions produced by this exact code on Stellar testnet
(24 Dec 2026). Verify them yourself - no trust in this README required.

| What | Value |
| --- | --- |
| Smoke test payment | 2.5 XLM, memo `tip-caf023ab`, ledger 6414524 |
| Smoke tx hash | `2079a81a28f62e3d4c9576b001acb57e5fd7835ae0a3410430706ff178c7475b` |
| Smoke explorer | https://stellar.expert/explorer/testnet/tx/2079a81a28f62e3d4c9576b001acb57e5fd7835ae0a3410430706ff178c7475b |
| Smoke Horizon | https://horizon-testnet.stellar.org/transactions/2079a81a28f62e3d4c9576b001acb57e5fd7835ae0a3410430706ff178c7475b |
| Smoke recipient | `GDRYIUJ62UMECGBLFFFNJNMPSJ4YDI54OPDSM7VBJEO2LPGZQ5YGH2YC` |
| Smoke payer | `GDLYWV5UYZSPKPPWA5BAN7EYCBDO6LJYE6LTOKEGXT234I3BB6G2GUQK` |
| Live demo payment | 1.25 XLM, memo `tip-d5f3704b`, ledger 6414543 |
| Live demo tx hash | `73d66ea677be77fc8d1d1dcb1dc40e8bc63614bef02fae0ea46491f2392b0528` |
| Live demo explorer | https://stellar.expert/explorer/testnet/tx/73d66ea677be77fc8d1d1dcb1dc40e8bc63614bef02fae0ea46491f2392b0528 |
| Live demo recipient | `GAAM44E6Y6ADWXYLJPKFTY5HYQDXPKEIW2KWGJYZBAJN6FUYY4LRCS2R` |
| Live demo payer | `GCTOGUYDADDM6D57W56IHIONEDTUVEVTDSF4JUJYHWWQ7SUMYOPUBFCE` |

Or ask the running app: `GET /api/verify/73d66ea677be77fc8d1d1dcb1dc40e8bc63614bef02fae0ea46491f2392b0528?memo=tip-d5f3704b&amount=1.25`

## API

| Route | What |
| --- | --- |
| `GET /api/health` | Network + demo configuration status |
| `POST /api/requests` | `{destination, amount, note}` -> request + SEP-0007 URI |
| `GET /api/requests/:id` | Request + recipient testnet balance |
| `POST /api/requests/:id/pay-demo` | Demo payer pays on testnet, returns verified receipt |
| `GET /api/verify/:txHash?to=&amount=&memo=&from=` | Horizon verification as JSON |
| `GET /receipt/:txHash?to=&amount=&memo=` | Shareable HTML receipt |

## Environment variables

See `.env.example`. `npm run setup` writes `.env.local` (gitignored, mode
600) with throwaway testnet keys. No secrets are committed; the demo payer
secret exists only in that local file, and the payment button disables
itself when it is absent.

| Var | Meaning |
| --- | --- |
| `PORT` | HTTP port, default 3000 |
| `HORIZON_URL` | Default `https://horizon-testnet.stellar.org` |
| `DEMO_RECIPIENT_PUBLIC_KEY` | Prefilled recipient in the UI |
| `DEMO_PAYER_SECRET` | Throwaway testnet payer secret; empty disables demo pay |

## Architecture

- `src/stellar.js` - all chain logic: amount/key validation, Friendbot
  funding, payment submission (with `createAccount` fallback for unfunded
  recipients at >= 1 XLM), Horizon receipt verification with per-field
  checks, SEP-0007 URI building. One dependency: `@stellar/stellar-sdk`.
- `src/server.js` - zero-framework Node HTTP server: JSON API, shareable
  receipt page, static UI. Requests are kept in memory.
- `public/` - vanilla HTML/CSS/JS UI, no build step.
- `scripts/setup-demo.mjs` - throwaway testnet account setup.
- `test/smoke.mjs` - end-to-end test against live testnet.

## Finished vs. not finished (honest list)

Finished and verified on testnet:
- Request creation with memo-bound request IDs and SEP-0007 pay URIs
- Real testnet XLM payment from the demo payer, submitted via Horizon
- Receipt verification from Horizon with recipient/amount/memo/sender checks
- Wrong-memo and wrong-amount payments correctly rejected as unverified
- Unfunded-recipient handling (`createAccount` at >= 1 XLM, clear error below)
- Shareable receipt page + verify-any-hash tool
- Automated end-to-end smoke test (`npm test`)

Not finished / deliberately out of scope for this hackathon build:
- Requests are in-memory only (restart clears open requests; receipts still
  verify from chain by hash)
- No user accounts, no wallet-connect signing in the browser (payers use the
  SEP-0007 link in their own wallet, or the demo payer)
- Native XLM only, no issued assets / stablecoins yet
- Testnet only - mainnet would need a real wallet flow and fee/risk review

## Safety

Testnet only. Never put a mainnet secret in `.env.local`. The demo payer is
a throwaway Friendbot account; anyone with server access could spend its
testnet balance, which is exactly why it must never hold real funds.
