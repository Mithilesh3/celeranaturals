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
  "../../../../../lib/catalog-server": { revalidateCatalog: async () => {} },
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
    {orderCount:0, successfulOrderCount:0, pendingCount:0},
    {orderCount:2, successfulOrderCount:1, pendingCount:1},
    {orderCount:2, successfulOrderCount:2, pendingCount:0},
  ]}) },
});
for (const [filter,count] of Object.entries({all:3,registered:1,purchasing:2,repeat:1,pending:1})) {
  const response = await directory.GET({url:"https://example.invalid/?filter="+filter});
  assert.equal((await response.json()).total,count);
}
console.log("All five customer filters passed");

const freeOrder = {
  orderId: "freeExample", userId: "staffBuyer", status: "free", paymentMethod: "coupon",
  amounts: { subtotal: 37500, discount: 37500, total: 0 }, coupon: { discount: 37500 },
  fulfilment: "confirmed", address: { fullName: "Buyer", phone: "9000000000" },
  createdAt: "2026-12-15T11:10:18.620Z",
};
const samples = [
  freeOrder,
  { ...freeOrder, orderId: "pendingExample", status: "created", paymentMethod: "razorpay" },
  { ...freeOrder, orderId: "failedExample", status: "failed", paymentMethod: "razorpay" },
  { ...freeOrder, orderId: "archivedExample", archived: true },
  { ...freeOrder, orderId: "guestExample", userId: null },
  { ...freeOrder, orderId: "regularExample", userId: "registered" },
];
const documents = samples.map(data => ({ id: data.orderId, data: () => data }));
const customerServer = load("lib/customers-server.ts", {
  "./orders": orders,
  "./customer-profile": { getCustomerProfiles: async () => new Map() },
  "./firebase-admin": {
    adminDb: () => ({collection: () => ({select: () => ({stream: () => documents})})}),
    adminAuth: () => ({listUsers: async () => ({users:[
      { uid:"staffBuyer", customClaims:{admin:true}, providerData:[] },
      { uid:"staffOnly", customClaims:{staff:true}, providerData:[] },
      { uid:"registered", providerData:[{providerId:"password"}] },
    ]})}),
  },
});
const buyers = (await customerServer.listCustomers()).customers;
assert.equal(buyers.length,3);
const buyer = buyers.find(row => row.orderCount === 3);
assert(buyer.orderOnly);
assert.deepEqual([buyer.successfulOrderCount,buyer.totalSpent,buyer.pendingCount,buyer.paidOrderCount],[1,0,1,0]);
assert.equal(buyers.filter(row => row.uid === "registered").length,1);
assert.equal(buyers.filter(row => row.uid === "order:guestExample").length,1);
console.log("Guest isolation, staff buyer, registered UID, free, failed, pending and archived orders passed");

const stock = load("lib/inventory.ts", {
  "./catalog": { PRODUCTS_COLLECTION: "products" },
  "./payment-reconciliation": rules,
});
const sku = { id: "test" };
const reference = { id: "first", firestore: { collection: () => ({ doc: () => sku }) } };
let product = { published: true, mrp: 125, stockQty: 1 };
let checkout = { ...order, items: [{ id: sku.id, qty: 1, unitPrice: 12500 }], inventoryState: "reserved" };
const tx = {
  getAll: async () => [{ ref: sku, id: sku.id, data: () => product }],
  update: (ref, patch) => {
    if (ref === sku) product = { ...product, ...patch };
    else checkout = { ...checkout, ...patch };
  },
};
await stock.inventory(tx, reference, checkout, "reserve");
assert.equal(stock.remaining(product), 0);
assert.equal(stock.remaining(product, reference.id), 1);
await assert.rejects(stock.inventory(tx, { ...reference, id: "second" }, checkout, "reserve"), stock.InventoryConflict);
const settleStock = () => stock.settleInventory(tx, reference, checkout, payment, payment.id, payment.order_id);
assert.equal(await settleStock(), "paid");
assert.equal(await settleStock(), "paid");
assert.equal(product.stockQty, 0);
assert.equal(checkout.inventoryState, "sold");
checkout = { ...order, items: checkout.items, inventoryState: "released" };
assert.equal(await settleStock(), "review");
assert.equal(await settleStock(), "review");
assert.equal(checkout.fulfilment, "pending");
assert.equal(product.stockQty, 0);
console.log("Stock reservation, duplicate settlement and late capture passed");
