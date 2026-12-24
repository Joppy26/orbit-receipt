// End-to-end smoke test on Stellar TESTNET.
// Creates fresh throwaway accounts, funds them with Friendbot, starts the
// real HTTP server, creates a payment request, pays it via the demo payer,
// and asserts the Horizon-verified receipt. Also checks mismatch handling.
// Run: npm test   (needs internet access to Horizon testnet + Friendbot)
import assert from "node:assert/strict";
import { Keypair, fundWithFriendbot, verifyReceipt } from "../src/stellar.js";

const recipient = Keypair.random();
const payer = Keypair.random();
console.log("recipient", recipient.publicKey());
console.log("payer    ", payer.publicKey());

await fundWithFriendbot(recipient.publicKey());
await fundWithFriendbot(payer.publicKey());
console.log("friendbot funding ok");

process.env.DEMO_RECIPIENT_PUBLIC_KEY = recipient.publicKey();
process.env.DEMO_PAYER_SECRET = payer.secret();
const { createApp } = await import("../src/server.js");
const server = createApp();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
console.log("server   ", base);

try {
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.network, "testnet");

  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /OrbitReceipt/);

  // Bad input is rejected, not silently accepted.
  const bad = await fetch(`${base}/api/requests`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ destination: "not-a-key", amount: "2.5" }),
  });
  assert.equal(bad.status, 400);

  const created = await fetch(`${base}/api/requests`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      destination: recipient.publicKey(),
      amount: "2.5",
      note: "smoke test tip",
    }),
  });
  assert.equal(created.status, 201);
  const request = await created.json();
  assert.equal(request.memo, request.id);
  assert.match(request.paymentUri, /^web\+stellar:pay\?/);
  console.log("request  ", request.id, request.amount, "XLM memo", request.memo);

  const paid = await fetch(`${base}/api/requests/${request.id}/pay-demo`, {
    method: "POST",
  });
  assert.equal(paid.status, 200);
  const { payment, receipt } = await paid.json();
  console.log("tx hash  ", payment.hash);
  console.log("ledger   ", payment.ledger);
  console.log("explorer ", payment.explorerUrl);

  assert.equal(receipt.verified, true, JSON.stringify(receipt, null, 2));
  assert.equal(receipt.to, recipient.publicKey());
  assert.equal(receipt.from, payer.publicKey());
  assert.equal(receipt.amount, "2.5");
  assert.equal(receipt.memo, request.memo);
  assert.equal(receipt.successful, true);
  assert.ok(receipt.ledger > 0);

  // Independent re-verification straight from Horizon.
  const again = await verifyReceipt(payment.hash, {
    to: recipient.publicKey(),
    amount: "2.5",
    memo: request.memo,
  });
  assert.equal(again.verified, true);

  // Wrong memo / wrong amount must NOT verify.
  const wrongMemo = await verifyReceipt(payment.hash, { memo: "tip-00000000" });
  assert.equal(wrongMemo.verified, false);
  assert.match(wrongMemo.error, /memo mismatch/);
  const wrongAmount = await verifyReceipt(payment.hash, { amount: "9.9" });
  assert.equal(wrongAmount.verified, false);
  assert.match(wrongAmount.error, /amount mismatch/);

  // Unknown hash is a clean 404-style result, not a crash.
  const missing = await verifyReceipt("0".repeat(64), {});
  assert.equal(missing.found, false);

  // Shareable receipt page renders verified state.
  const page = await (
    await fetch(
      `${base}/receipt/${payment.hash}?to=${recipient.publicKey()}&amount=2.5&memo=${request.memo}`,
    )
  ).text();
  assert.match(page, /Payment verified/);
  assert.match(page, new RegExp(payment.hash));

  console.log("\nSMOKE PASS");
  console.log(JSON.stringify({
    recipient: recipient.publicKey(),
    payer: payer.publicKey(),
    requestId: request.id,
    amount: request.amount,
    memo: request.memo,
    txHash: payment.hash,
    ledger: payment.ledger,
    explorerUrl: payment.explorerUrl,
  }, null, 2));
} finally {
  server.close();
}
