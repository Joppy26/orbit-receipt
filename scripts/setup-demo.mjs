// Creates throwaway Stellar TESTNET demo accounts, funds them with
// Friendbot, and writes secrets to .env.local (gitignored).
// Prints public keys only. Never run this with mainnet keys.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, fundWithFriendbot, getBalance } from "../src/stellar.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const recipient = Keypair.random();
const payer = Keypair.random();

console.log("Funding demo recipient and payer on Stellar testnet (Friendbot)...");
await fundWithFriendbot(recipient.publicKey());
await fundWithFriendbot(payer.publicKey());

writeFileSync(
  join(root, ".env.local"),
  [
    "# Throwaway Stellar TESTNET demo keys. Gitignored. No real funds.",
    `DEMO_RECIPIENT_PUBLIC_KEY=${recipient.publicKey()}`,
    `DEMO_RECIPIENT_SECRET=${recipient.secret()}`,
    `DEMO_PAYER_PUBLIC_KEY=${payer.publicKey()}`,
    `DEMO_PAYER_SECRET=${payer.secret()}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);

console.log(`Demo recipient: ${recipient.publicKey()} (${await getBalance(recipient.publicKey())} XLM testnet)`);
console.log(`Demo payer:     ${payer.publicKey()} (${await getBalance(payer.publicKey())} XLM testnet)`);
console.log("Secrets written to .env.local (gitignored, mode 600).");
console.log("Next: npm start, then open http://127.0.0.1:3000");
