import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import {
  EXPLORER_TX,
  getBalance,
  isValidPublicKey,
  parseAmount,
  paymentUri,
  sendPayment,
  verifyReceipt,
} from "./stellar.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Minimal .env.local loader (no dependency). Real env vars win.
const envPath = join(root, ".env.local");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const requests = new Map();

function json(res, status, body) {
  const text = JSON.stringify(body, null, 2);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(text);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function receiptHtml(receipt) {
  const rows = [
    ["Status", receipt.verified ? "VERIFIED on Stellar testnet" : "NOT VERIFIED"],
    ["Amount", receipt.amount ? `${receipt.amount} XLM` : "-"],
    ["From", receipt.from || "-"],
    ["To", receipt.to || "-"],
    ["Memo", receipt.memo || "(none)"],
    ["Ledger", receipt.ledger ?? "-"],
    ["Time (UTC)", receipt.createdAt || "-"],
    ["Tx hash", receipt.hash || "-"],
  ]
    .map(
      ([k, v]) =>
        `<tr><th>${escapeHtml(k)}</th><td class="mono">${escapeHtml(v)}</td></tr>`,
    )
    .join("");
  const checks = (receipt.checks || [])
    .map(
      (c) =>
        `<li>${c.pass ? "PASS" : "FAIL"} ${escapeHtml(c.name)}: expected ${escapeHtml(c.expected)}, on-chain ${escapeHtml(c.actual)}</li>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OrbitReceipt ${escapeHtml((receipt.hash || "").slice(0, 12))}</title>
<link rel="stylesheet" href="/styles.css"></head><body><main class="wrap">
<p class="badge">Stellar TESTNET receipt</p>
<h1>${receipt.verified ? "Payment verified" : "Payment not verified"}</h1>
${receipt.error ? `<p class="error">${escapeHtml(receipt.error)}</p>` : ""}
<table class="receipt">${rows}</table>
${checks ? `<h2>Checks</h2><ul>${checks}</ul>` : ""}
<p>${receipt.hash ? `<a href="${EXPLORER_TX(receipt.hash)}" target="_blank" rel="noreferrer">View on Stellar Expert (testnet)</a> · <a href="${escapeHtml(receipt.horizonUrl || "#")}" target="_blank" rel="noreferrer">Raw Horizon record</a>` : ""}</p>
<p><a href="/">Create another request</a></p>
</main></body></html>`;
}

export function createApp() {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const path = url.pathname;

      if (path === "/api/health") {
        return json(res, 200, {
          ok: true,
          network: "testnet",
          demoRecipient: process.env.DEMO_RECIPIENT_PUBLIC_KEY || null,
          demoPayerConfigured: Boolean(process.env.DEMO_PAYER_SECRET),
        });
      }

      if (path === "/api/config") {
        return json(res, 200, {
          network: "testnet",
          demoRecipient: process.env.DEMO_RECIPIENT_PUBLIC_KEY || "",
          demoPayerConfigured: Boolean(process.env.DEMO_PAYER_SECRET),
        });
      }

      if (path === "/api/requests" && req.method === "POST") {
        const body = await readJsonBody(req);
        const destination =
          body.destination || process.env.DEMO_RECIPIENT_PUBLIC_KEY || "";
        const amount = parseAmount(body.amount);
        const note = String(body.note || "").slice(0, 120);
        if (!isValidPublicKey(destination)) {
          return json(res, 400, {
            error:
              "destination must be a valid Stellar public key (starts with G). Run `npm run setup` for a demo recipient.",
          });
        }
        if (!amount) {
          return json(res, 400, {
            error: "amount must be a positive XLM amount, e.g. 2.5",
          });
        }
        const id = `tip-${randomBytes(4).toString("hex")}`;
        const request = {
          id,
          destination,
          amount,
          asset: "XLM",
          memo: id, // memo is the request id: that is what binds payment to request
          note,
          network: "testnet",
          createdAt: new Date().toISOString(),
          status: "open",
          paymentUri: paymentUri({
            destination,
            amount,
            memo: id,
            message: note || "OrbitReceipt tip request",
          }),
        };
        requests.set(id, request);
        return json(res, 201, request);
      }

      const reqMatch = path.match(/^\/api\/requests\/([a-z0-9-]+)$/);
      if (reqMatch && req.method === "GET") {
        const request = requests.get(reqMatch[1]);
        if (!request) return json(res, 404, { error: "Request not found." });
        const balance = await getBalance(request.destination).catch(() => null);
        return json(res, 200, { ...request, recipientBalanceXlm: balance });
      }

      const payMatch = path.match(/^\/api\/requests\/([a-z0-9-]+)\/pay-demo$/);
      if (payMatch && req.method === "POST") {
        const request = requests.get(payMatch[1]);
        if (!request) return json(res, 404, { error: "Request not found." });
        if (!process.env.DEMO_PAYER_SECRET) {
          return json(res, 400, {
            error:
              "Demo payer is not configured. Run `npm run setup`, restart, or pay the SEP-0007 URI from any testnet wallet.",
          });
        }
        const payment = await sendPayment({
          secret: process.env.DEMO_PAYER_SECRET,
          destination: request.destination,
          amount: request.amount,
          memo: request.memo,
        });
        const receipt = await verifyReceipt(payment.hash, {
          to: request.destination,
          amount: request.amount,
          memo: request.memo,
        });
        request.status = receipt.verified ? "paid" : "payment_mismatch";
        request.txHash = payment.hash;
        return json(res, 200, { request, payment, receipt });
      }

      const verifyMatch = path.match(/^\/api\/verify\/([0-9a-f]{64})$/i);
      if (verifyMatch && req.method === "GET") {
        const receipt = await verifyReceipt(verifyMatch[1], {
          to: url.searchParams.get("to") || undefined,
          amount: url.searchParams.get("amount") || undefined,
          memo: url.searchParams.get("memo") || undefined,
          from: url.searchParams.get("from") || undefined,
        });
        return json(res, receipt.found ? 200 : 404, receipt);
      }

      const receiptMatch = path.match(/^\/receipt\/([0-9a-f]{64})$/i);
      if (receiptMatch && req.method === "GET") {
        const receipt = await verifyReceipt(receiptMatch[1], {
          to: url.searchParams.get("to") || undefined,
          amount: url.searchParams.get("amount") || undefined,
          memo: url.searchParams.get("memo") || undefined,
        });
        res.writeHead(receipt.found ? 200 : 404, {
          "Content-Type": "text/html; charset=utf-8",
        });
        return res.end(receiptHtml(receipt));
      }

      // Static files
      const staticFiles = {
        "/": ["public/index.html", "text/html; charset=utf-8"],
        "/index.html": ["public/index.html", "text/html; charset=utf-8"],
        "/app.js": ["public/app.js", "text/javascript; charset=utf-8"],
        "/styles.css": ["public/styles.css", "text/css; charset=utf-8"],
      };
      if (staticFiles[path]) {
        const [file, type] = staticFiles[path];
        const content = await readFile(join(root, file));
        res.writeHead(200, { "Content-Type": type });
        return res.end(content);
      }

      return json(res, 404, { error: "Not found." });
    } catch (err) {
      return json(res, 500, { error: err.message || "Internal error." });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`OrbitReceipt (Stellar TESTNET) listening on http://127.0.0.1:${port}`);
    console.log(
      process.env.DEMO_PAYER_SECRET
        ? "Demo payer configured: one-click testnet payment enabled."
        : "Demo payer not configured: run `npm run setup` to enable one-click testnet payment.",
    );
  });
}
