// Targeted, credential-free tests of the same payment decision helpers used by
// the verification endpoint and webhook handler. No network or Firestore I/O.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

async function importTypeScript(path) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
}

const rules = await importTypeScript("../lib/payment-reconciliation.ts");
const razorpay = await importTypeScript("../lib/razorpay.ts");
const payment = { id: "pay_test", order_id: "order_test", amount: 12500, currency: "INR", status: "captured" };
const decision = (status, overrides = {}) => rules.decidePayment({ ...payment, status, ...overrides }, payment.id, payment.order_id, payment.amount);

assert.equal(decision("captured"), "paid", "successful captured payment");
assert.equal(decision("failed"), "failed", "failed payment");
assert.equal(decision("cancelled"), "pending", "cancelled/unknown payment cannot be paid");
assert.equal(decision("authorized"), "pending", "authorized but uncaptured payment");
assert.equal(decision("created"), "pending", "pending payment");
assert.equal(decision("captured", { id: "pay_other" }), "mismatch", "wrong payment ID");
assert.equal(decision("captured", { order_id: "order_other" }), "mismatch", "wrong order ID");
assert.equal(decision("captured", { amount: 12501 }), "mismatch", "wrong amount");
assert.equal(decision("captured", { currency: "USD" }), "mismatch", "wrong currency");

process.env.RAZORPAY_KEY_SECRET = "scenario-only-secret";
assert.equal(razorpay.verifyPaymentSignature("order_test", "pay_test", "invalid"), false, "invalid signature");
const { createHmac } = await import("node:crypto");
const validSignature = createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update("order_test|pay_test").digest("hex");
assert.equal(razorpay.verifyPaymentSignature("order_test", "pay_test", validSignature), true, "valid signature");

assert.equal(rules.isDuplicatePaidCallback("paid", "pay_test", "pay_test"), true, "duplicate captured callback is idempotent");
assert.equal(rules.isDuplicatePaidCallback("paid", "pay_old", "pay_test"), false, "different payment is not the same callback");
assert.equal(rules.isDuplicatePaidCallback("pending", "pay_test", "pay_test"), false, "pending is not settled");
console.log("payment reconciliation scenarios passed: capture, failure, cancellation, pending, signature, mismatch, duplicate");
