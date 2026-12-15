import { NextResponse } from "next/server";
import { checkAdmin, adminDenialMessage } from "../../../../lib/admin";
import { currentFulfilment } from "../../../../lib/fulfilment";
import { adminDb, isAdminConfigured } from "../../../../lib/firebase-admin";
import { ORDERS_COLLECTION, type Order } from "../../../../lib/orders";
import { NEWSLETTER_COLLECTION } from "../../../../lib/newsletter";
import { countCustomers } from "../../../../lib/customers-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAdminConfigured()) return NextResponse.json({ error: "Server not configured." }, { status: 503 });
  const access = await checkAdmin(request);
  if (!access.ok) return NextResponse.json({ error: adminDenialMessage(access) }, { status: 403 });
  const admin = access.user;

  const db = adminDb();
  const startOfDayIST = new Date();
  // IST is UTC+5:30; shift, truncate, shift back to get "today" in local terms.
  startOfDayIST.setUTCHours(startOfDayIST.getUTCHours() + 5, startOfDayIST.getUTCMinutes() + 30);
  startOfDayIST.setUTCHours(0, 0, 0, 0);
  startOfDayIST.setUTCHours(startOfDayIST.getUTCHours() - 5, startOfDayIST.getUTCMinutes() - 30);
  const todayIso = startOfDayIST.toISOString();

  // Counted server-side with aggregation queries rather than downloading docs.
  const orders = db.collection(ORDERS_COLLECTION);
  const [total, today, paid, subscribers, customers, archived] = await Promise.all([
    orders.count().get(),
    orders.where("createdAt", ">=", todayIso).count().get(),
    orders.where("status", "==", "paid").where("paymentVerified", "==", true).count().get(),
    db.collection(NEWSLETTER_COLLECTION).where("status", "==", "subscribed").count().get(),
    countCustomers().catch(() => 0),
    orders.where("archived", "==", true).select("createdAt", "status", "paymentVerified").get(),
  ]);

  // Fulfilment buckets need the field, and legacy docs have none, so this reads
  // verified payments and fully discounted orders awaiting delivery.
  const paidDocs = await orders.where("status", "==", "paid").where("paymentVerified", "==", true).limit(500 + archived.size).get();
  const freeDocs = await orders.where("status", "==", "free").limit(500 + archived.size).get();
  const activePaid = [...paidDocs.docs, ...freeDocs.docs].filter(doc => doc.get("archived") !== true);
  let awaitingPacking = 0;
  let awaitingShipment = 0;
  for (const doc of activePaid.slice(0, 500)) {
    const stage = currentFulfilment((doc.data() as Order & { fulfilment?: string }).fulfilment);
    if (stage === "pending" || stage === "confirmed" || stage === "processing") awaitingPacking++;
    if (stage === "packed") awaitingShipment++;
  }

  return NextResponse.json({
    totalOrders: total.data().count - archived.size,
    ordersToday: today.data().count - archived.docs.filter(doc => doc.get("createdAt") >= todayIso).length,
    paidOrders: paid.data().count - archived.docs.filter(doc => doc.get("status") === "paid" && doc.get("paymentVerified") === true).length,
    awaitingPacking,
    awaitingShipment,
    subscribers: subscribers.data().count,
    // Flagged so the UI can say the buckets are computed from a capped scan.
    fulfilmentSampleCapped: activePaid.length > 500,
    // Real registered accounts from Firebase Auth, excluding staff logins.
    // Anonymous visitors are not counted: no analytics is configured.
    customers,
  });
}
