// READ-ONLY reconciliation inventory. Never updates Firestore or prints secrets,
// customer data, amounts, or addresses. Run with `node scripts/audit-paid-orders.mjs`.
import { readFileSync } from "node:fs";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  process.env[match[1]] ??= value;
}

if (!getApps().length) {
  initializeApp({ credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
  }) });
}

const db = getFirestore();
const paid = db.collection("orders").where("status", "==", "paid");
let cursor;
let total = 0;
let verified = 0;
let unverified = [];
for (;;) {
  let query = paid.limit(500);
  if (cursor) query = query.startAfter(cursor);
  const page = await query.get();
  if (page.empty) break;
  for (const doc of page.docs) {
    total++;
    const data = doc.data();
    if (data.paymentVerified === true) verified++;
    else unverified.push({ orderId: doc.id, data });
  }
  cursor = page.docs.at(-1);
  if (page.size < 500) break;
}

const summary = { paidRecords: total, markedVerified: verified, needingReconciliation: unverified.length };
const allOrders = await db.collection("orders").limit(5000).get();
const malformed = { missingItems: 0, missingAmounts: 0, missingAddress: 0, invalidStatus: 0, invalidFulfilmentHistory: 0 };
for (const doc of allOrders.docs) {
  const order = doc.data();
  if (!Array.isArray(order.items) || !order.items.length) malformed.missingItems++;
  if (!order.amounts || !["subtotal", "discount", "shipping", "tax", "total"].every((key) => Number.isFinite(order.amounts[key]))) malformed.missingAmounts++;
  if (!order.address || typeof order.address !== "object") malformed.missingAddress++;
  if (!["created", "pending", "paid", "failed", "cancelled"].includes(order.status)) malformed.invalidStatus++;
  if (order.fulfilmentHistory !== undefined && !Array.isArray(order.fulfilmentHistory)) malformed.invalidFulfilmentHistory++;
}
summary.ordersScanned = allOrders.size;
summary.orderScanCapped = allOrders.size === 5000;
summary.malformedOrderFields = malformed;
const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
const secret = process.env.RAZORPAY_KEY_SECRET;
if (keyId && secret) {
  summary.credentialMode = keyId.startsWith("rzp_test_") ? "test" : keyId.startsWith("rzp_live_") ? "live" : "unrecognized";
  summary.providerReview = { capturedAndMatching: 0, failed: 0, pendingOrAuthorized: 0, mismatched: 0, unavailable: 0 };
  for (const { data } of unverified) {
    if (!data.razorpayPaymentId) { summary.providerReview.unavailable++; continue; }
    try {
      const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(data.razorpayPaymentId)}`, {
        headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}` }, cache: "no-store",
      });
      if (!response.ok) { summary.providerReview.unavailable++; continue; }
      const payment = await response.json();
      if (payment.order_id !== data.razorpayOrderId || payment.amount !== data.amounts?.total || payment.currency !== "INR") {
        summary.providerReview.mismatched++;
      } else if (payment.status === "captured") summary.providerReview.capturedAndMatching++;
      else if (payment.status === "failed") summary.providerReview.failed++;
      else summary.providerReview.pendingOrAuthorized++;
    } catch { summary.providerReview.unavailable++; }
  }
} else {
  summary.providerReview = "not run: Razorpay credentials are not configured";
}
console.log(JSON.stringify(summary, null, 2));
