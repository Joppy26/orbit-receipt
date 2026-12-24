const $ = (id) => document.getElementById(id);
let currentRequest = null;

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function renderReceipt(el, receipt, request) {
  const q = request
    ? `?to=${encodeURIComponent(request.destination)}&amount=${encodeURIComponent(request.amount)}&memo=${encodeURIComponent(request.memo)}`
    : "";
  const checks = (receipt.checks || [])
    .map((c) => `<li>${c.pass ? "PASS" : "FAIL"} ${esc(c.name)}: expected ${esc(c.expected)}, on-chain ${esc(c.actual)}</li>`)
    .join("");
  el.innerHTML = `
    <p class="${receipt.verified ? "ok" : "error"}">${receipt.verified ? "VERIFIED on Stellar testnet" : "NOT VERIFIED"}</p>
    ${receipt.error ? `<p class="error">${esc(receipt.error)}</p>` : ""}
    <table class="receipt">
      <tr><th>Amount</th><td>${esc(receipt.amount)} XLM</td></tr>
      <tr><th>From</th><td class="mono small">${esc(receipt.from)}</td></tr>
      <tr><th>To</th><td class="mono small">${esc(receipt.to)}</td></tr>
      <tr><th>Memo</th><td class="mono">${esc(receipt.memo || "(none)")}</td></tr>
      <tr><th>Ledger</th><td>${esc(receipt.ledger)}</td></tr>
      <tr><th>Tx hash</th><td class="mono small">${esc(receipt.hash)}</td></tr>
    </table>
    ${checks ? `<ul>${checks}</ul>` : ""}
    <p><a href="${esc(receipt.explorerUrl)}" target="_blank" rel="noreferrer">Stellar Expert (testnet)</a>
    · <a href="/receipt/${esc(receipt.hash)}${q}" target="_blank" rel="noreferrer">Shareable receipt page</a></p>`;
}

async function api(path, options) {
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

async function init() {
  try {
    const config = await api("/api/config");
    if (config.demoRecipient) $("destination").value = config.demoRecipient;
    $("payHint").textContent = config.demoPayerConfigured
      ? "Demo payer is a throwaway Friendbot-funded testnet account on this server."
      : "Demo payer not configured: run npm run setup, or pay the SEP-0007 link from any testnet wallet, then verify the hash below.";
  } catch { /* page still usable with manual entry */ }
}

$("create").addEventListener("click", async () => {
  $("createError").textContent = "";
  try {
    currentRequest = await api("/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        destination: $("destination").value.trim(),
        amount: $("amount").value,
        note: $("note").value.trim(),
      }),
    });
    $("requestBox").hidden = false;
    $("reqId").textContent = currentRequest.id;
    $("reqAmount").textContent = `${currentRequest.amount} XLM`;
    $("reqDest").textContent = currentRequest.destination;
    $("reqMemo").textContent = currentRequest.memo;
    $("reqUri").textContent = currentRequest.paymentUri;
    $("reqUri").href = currentRequest.paymentUri;
  } catch (err) {
    $("createError").textContent = err.message;
  }
});

$("payDemo").addEventListener("click", async () => {
  if (!currentRequest) return;
  $("payDemo").disabled = true;
  $("payDemo").textContent = "Sending testnet payment...";
  try {
    const { receipt } = await api(`/api/requests/${currentRequest.id}/pay-demo`, { method: "POST" });
    $("receiptCard").hidden = false;
    renderReceipt($("receiptBody"), receipt, currentRequest);
    $("verifyHash").value = receipt.hash;
    $("verifyMemo").value = currentRequest.memo;
  } catch (err) {
    $("receiptCard").hidden = false;
    $("receiptBody").innerHTML = `<p class="error">${esc(err.message)}</p>`;
  } finally {
    $("payDemo").disabled = false;
    $("payDemo").textContent = "2. Pay now with demo payer (testnet)";
  }
});

$("verify").addEventListener("click", async () => {
  const hash = $("verifyHash").value.trim();
  const memo = $("verifyMemo").value.trim();
  try {
    const receipt = await api(`/api/verify/${hash}${memo ? `?memo=${encodeURIComponent(memo)}` : ""}`);
    renderReceipt($("verifyBody"), receipt, null);
  } catch (err) {
    $("verifyBody").innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
});

init();
