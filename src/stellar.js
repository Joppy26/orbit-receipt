import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

export const HORIZON_URL =
  process.env.HORIZON_URL || "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const EXPLORER_TX = (hash) =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;

const server = new Horizon.Server(HORIZON_URL);

export function isValidPublicKey(value) {
  return typeof value === "string" && StrKey.isValidEd25519PublicKey(value);
}

/** Validate an XLM amount string: positive, max 7 decimal places, sane cap. */
export function parseAmount(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,7})?$/.test(text)) return null;
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0 || num > 1000) return null;
  // Normalize "2.5000000" -> "2.5" so Horizon string comparison is stable.
  return String(num);
}

export function amountsEqual(a, b) {
  const pa = parseAmount(a);
  const pb = parseAmount(b);
  return pa !== null && pb !== null && Number(pa) === Number(pb);
}

/** Fund a fresh testnet account with Friendbot. Throws with a readable message. */
export async function fundWithFriendbot(publicKey) {
  const res = await fetch(
    `${FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`,
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Friendbot failed for ${publicKey} (HTTP ${res.status}). ${body.slice(0, 200)}`,
    );
  }
  return res.json().catch(() => ({}));
}

export async function accountExists(publicKey) {
  try {
    await server.loadAccount(publicKey);
    return true;
  } catch (err) {
    if (err?.response?.status === 404) return false;
    throw err;
  }
}

export async function getBalance(publicKey) {
  try {
    const account = await server.loadAccount(publicKey);
    const native = account.balances.find((b) => b.asset_type === "native");
    return native ? native.balance : "0";
  } catch (err) {
    if (err?.response?.status === 404) return null; // unfunded
    throw err;
  }
}

/**
 * Send a native XLM payment on testnet with a text memo.
 * If the destination account does not exist yet and amount >= 1 XLM,
 * falls back to createAccount so first-time creators can still be paid.
 */
export async function sendPayment({ secret, destination, amount, memo }) {
  if (!isValidPublicKey(destination)) {
    throw new Error("Destination is not a valid Stellar public key.");
  }
  const parsed = parseAmount(amount);
  if (!parsed) throw new Error("Amount must be a positive XLM amount.");
  if (memo && Buffer.byteLength(memo, "utf8") > 28) {
    throw new Error("Memo text must be at most 28 bytes.");
  }
  const payer = Keypair.fromSecret(secret);
  let source;
  try {
    source = await server.loadAccount(payer.publicKey());
  } catch (err) {
    if (err?.response?.status === 404) {
      throw new Error(
        "Payer account is not funded on testnet. Run `npm run setup` first.",
      );
    }
    throw err;
  }

  const destExists = await accountExists(destination);
  let operation;
  if (destExists) {
    operation = Operation.payment({
      destination,
      asset: Asset.native(),
      amount: parsed,
    });
  } else if (Number(parsed) >= 1) {
    operation = Operation.createAccount({
      destination,
      startingBalance: parsed,
    });
  } else {
    throw new Error(
      "Recipient account is not funded yet and amount is below the 1 XLM account minimum. Fund the recipient with Friendbot or raise the amount.",
    );
  }

  const builder = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  }).addOperation(operation);
  if (memo) builder.addMemo(Memo.text(memo));
  const tx = builder.setTimeout(60).build();
  tx.sign(payer);

  try {
    const result = await server.submitTransaction(tx);
    return {
      hash: result.hash,
      ledger: result.ledger,
      from: payer.publicKey(),
      to: destination,
      amount: parsed,
      memo: memo || "",
      explorerUrl: EXPLORER_TX(result.hash),
    };
  } catch (err) {
    const codes = err?.response?.data?.extras?.result_codes;
    const detail = codes
      ? `${codes.transaction || ""} ${(codes.operations || []).join(", ")}`.trim()
      : err.message;
    throw new Error(`Testnet payment failed: ${detail}`);
  }
}

async function horizonJson(path) {
  const res = await fetch(`${HORIZON_URL}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon HTTP ${res.status} for ${path}`);
  return res.json();
}

/**
 * Fetch a transaction from Horizon and check it against an expected
 * payment request. Returns a receipt object; `verified` is true only
 * when every supplied expectation matches an on-chain payment operation.
 */
export async function verifyReceipt(hash, expected = {}) {
  if (!/^[0-9a-f]{64}$/i.test(String(hash || ""))) {
    return { found: false, verified: false, error: "Invalid transaction hash." };
  }
  const tx = await horizonJson(`/transactions/${hash}`);
  if (!tx) {
    return {
      found: false,
      verified: false,
      error: "Transaction not found on Stellar testnet Horizon.",
    };
  }
  const opsPage = await horizonJson(`/transactions/${hash}/operations?limit=50`);
  const operations = opsPage?._embedded?.records || [];
  const payment = operations.find(
    (op) =>
      (op.type === "payment" && op.asset_type === "native") ||
      op.type === "create_account",
  );
  if (!payment) {
    return {
      found: true,
      verified: false,
      hash: tx.hash,
      ledger: tx.ledger,
      error: "Transaction contains no native XLM payment operation.",
      explorerUrl: EXPLORER_TX(tx.hash),
    };
  }

  const receipt = {
    found: true,
    hash: tx.hash,
    ledger: tx.ledger,
    createdAt: tx.created_at,
    successful: tx.successful,
    from: payment.from || payment.funder || tx.source_account,
    to: payment.to || payment.account,
    amount: parseAmount(payment.amount || payment.starting_balance),
    asset: "XLM",
    memo: tx.memo_type === "text" ? tx.memo || "" : "",
    memoType: tx.memo_type,
    operationType: payment.type,
    explorerUrl: EXPLORER_TX(tx.hash),
    horizonUrl: `${HORIZON_URL}/transactions/${tx.hash}`,
  };

  const checks = [];
  const check = (name, expectedValue, actualValue, pass) =>
    checks.push({ name, expected: expectedValue, actual: actualValue, pass });

  check("successful", true, receipt.successful, receipt.successful === true);
  if (expected.to) check("recipient", expected.to, receipt.to, receipt.to === expected.to);
  if (expected.amount) {
    check(
      "amount",
      parseAmount(expected.amount),
      receipt.amount,
      amountsEqual(expected.amount, receipt.amount),
    );
  }
  if (expected.memo !== undefined && expected.memo !== null && expected.memo !== "") {
    check("memo", expected.memo, receipt.memo, receipt.memo === expected.memo);
  }
  if (expected.from) check("sender", expected.from, receipt.from, receipt.from === expected.from);

  receipt.checks = checks;
  receipt.verified = checks.every((c) => c.pass);
  if (!receipt.verified) {
    receipt.error =
      "Payment found on-chain, but it does not match this request: " +
      checks.filter((c) => !c.pass).map((c) => c.name).join(", ") +
      " mismatch.";
  }
  return receipt;
}

/** SEP-0007 payment URI a wallet can open to pay this request. */
export function paymentUri({ destination, amount, memo, message }) {
  const params = new URLSearchParams({
    destination,
    amount: parseAmount(amount) || String(amount),
    memo: memo || "",
    memo_type: "MEMO_TEXT",
    msg: (message || "OrbitReceipt payment request").slice(0, 300),
    network_passphrase: Networks.TESTNET,
  });
  return `web+stellar:pay?${params.toString()}`;
}

export { Keypair };
