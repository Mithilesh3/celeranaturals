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
const payment = { id: "pay_test", order_id: "order_test", amount: 12500, currency: "INR", captured: true, status: "captured" };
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

process.env.RAZORPAY_WEBHOOK_SECRET = "fixture-only";
const signed = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update("body").digest("hex");
assert(razorpay.verifyWebhookSignature("body", signed));
assert(!razorpay.verifyWebhookSignature("edited", signed));
const order = { status: "created", paymentMethod: "razorpay", amounts: { total: payment.amount },
  razorpayOrderId: payment.order_id, fulfilment: "pending", fulfilmentHistory: [] };
const settle = (o, p = payment) => rules.settlement(o, p, payment.id, payment.order_id);
const paid = { ...order, ...settle(order).update };
assert.equal(paid.fulfilment, "confirmed");
assert.equal(paid.paymentVerified, true);
assert.equal(paid.fulfilmentHistory.length, 1);
assert.equal(settle(paid).update, null);
assert.equal(settle({ ...paid, fulfilment: "delivered" }).update, null);
assert.equal(settle({ ...order, archived: true }), null);
assert.equal(settle({ ...order, status: "cancelled" }), null);
assert.equal(settle({ ...order, fulfilment: "cancelled" }).update.fulfilment, undefined);
assert.equal(settle({ ...paid, paymentVerified: false }, { ...payment, status: "authorized" }), null);
for (const status of ["created", "failed", "authorized", "cancelled"]) {
  const result = settle(order, { ...payment, captured: false, status });
  assert.equal(result.update.fulfilment, undefined);
  assert(!result.update.paymentVerified);
}
assert.equal(settle(order, { ...payment, captured: false }), null);
assert.equal(settle(order, { ...payment, amount_refunded: 1 }), null);

function load(path, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  const exports = {};
  Function("exports", "require", code)(exports, key => dependencies[key] ?? {});
  return exports;
}
const stages = load("lib/fulfilment.ts");
const orders = load("lib/orders.ts", {"./fulfilment": stages});
let stored = order;
const db = { collection: () => ({ doc: () => ({}) }), runTransaction: fn => fn({
  get: async () => ({ exists: true, data: () => stored }),
  update: (_, patch) => { stored = { ...stored, ...patch }; },
}) };
const admin = load("app/api/admin/orders/[orderId]/route.ts", {
  "next/server": { NextResponse: Response },
  "firebase-admin/firestore": { FieldValue: { arrayUnion: event => [...stored.fulfilmentHistory, event] } },
  "../../../../../lib/orders": orders, "../../../../../lib/fulfilment": stages,
  "../../../../../lib/admin": { checkAdmin: async () => ({ ok: true, user: { uid: "staff" } }) },
  "../../../../../lib/firebase-admin": { adminDb: () => db, isAdminConfigured: () => true },
});
const patch = body => admin.PATCH({ json: async () => body }, { params: { orderId: "example" } });
for (const body of [{stage:"confirmed"}, {fulfilment:"confirmed"}, {stage:"preparing"}, {stage:"delivered"}]) {
  assert.equal((await patch(body)).status, 409);
}
assert.equal((await patch({fulfilment:"cancelled"})).status, 200);
stored = paid;
assert.equal(orders.toCustomerOrder(stored).fulfilment, "confirmed");
assert.equal((await patch({stage:"preparing", courier:"Blue Dart", trackingNumber:"AB123456"})).status, 200);
assert.equal(orders.toCustomerOrder(stored).tracking.number, "AB123456");
assert.equal(orders.toCustomerOrder(stored).fulfilment, "processing");
assert.equal((await patch({stage:"delivered"})).status, 200);
assert.deepEqual(orders.toCustomerOrder(stored).timeline.map(e => e.status), ["confirmed","processing","delivered"]);
assert.equal(stored.status,"paid");
console.log("Automatic confirmation, manual guards, tracking and profile synchronization passed");

const directory = load("app/api/admin/customers/route.ts", {
  "next/server": { NextResponse: Response },
  "../../../../lib/firebase-admin": { isAdminConfigured: () => true },
  "../../../../lib/admin": { checkAdmin: async () => ({ok:true}) },
  "../../../../lib/customers-server": { listCustomers: async () => ({customers:[
    {orderCount:0, paidOrderCount:0, pendingCount:0},
    {orderCount:2, paidOrderCount:1, pendingCount:1},
    {orderCount:2, paidOrderCount:2, pendingCount:0},
  ]}) },
});
for (const [filter,count] of Object.entries({all:3,registered:1,purchasing:2,repeat:1,pending:1})) {
  const response = await directory.GET({url:"https://example.invalid/?filter="+filter});
  assert.equal((await response.json()).total,count);
}
console.log("All five customer filters passed");
