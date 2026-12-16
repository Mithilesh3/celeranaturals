import { NextResponse } from "next/server";
import { checkAdmin, adminDenialMessage } from "../../../../lib/admin";
import { currentFulfilment } from "../../../../lib/fulfilment";
import { adminDb, isAdminConfigured } from "../../../../lib/firebase-admin";
import { ORDERS_COLLECTION, couponCoversOrder, type StoredOrder } from "../../../../lib/orders";
import { NEWSLETTER_COLLECTION } from "../../../../lib/newsletter";
import { countCustomers } from "../../../../lib/customers-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAdminConfigured()) return NextResponse.json({ error: "Server not configured." }, { status: 503 });
  const access = await checkAdmin(request);
  if (!access.ok) return NextResponse.json({ error: adminDenialMessage(access) }, { status: 403 });


  const db = adminDb();
  const startOfDayIST = new Date();
  // IST is UTC+5:30; shift, truncate, shift back to get "today" in local terms.
  startOfDayIST.setUTCHours(startOfDayIST.getUTCHours() + 5, startOfDayIST.getUTCMinutes() + 30);
  startOfDayIST.setUTCHours(0, 0, 0, 0);
  startOfDayIST.setUTCHours(startOfDayIST.getUTCHours() - 5, startOfDayIST.getUTCMinutes() - 30);
  const todayIso = startOfDayIST.toISOString();

  const [orders, subscribers, customers] = await Promise.all([
    db.collection(ORDERS_COLLECTION).select("archived", "createdAt", "status", "paymentVerified",
      "fulfilment", "inventoryState", "paymentMethod", "amounts", "coupon").get(),
    db.collection(NEWSLETTER_COLLECTION).where("status", "==", "subscribed").count().get(),
    countCustomers(),
  ]);
  let totalOrders = 0, ordersToday = 0, paidOrders = 0, awaitingPacking = 0, awaitingShipment = 0;
  for (const doc of orders.docs) {
    const order = doc.data() as StoredOrder;
    if (order.archived) continue;
    totalOrders++;
    if (order.createdAt >= todayIso) ordersToday++;
    const paid = order.status === "paid" && order.paymentVerified === true;
    if (paid) paidOrders++;
    if ((!paid && !couponCoversOrder(order)) || order.inventoryState === "review") continue;
    const stage = currentFulfilment(order.fulfilment);
    if (stage === "pending" || stage === "confirmed" || stage === "processing") awaitingPacking++;
    if (stage === "packed") awaitingShipment++;
  }

  return NextResponse.json({
    totalOrders, ordersToday, paidOrders,
    awaitingPacking,
    awaitingShipment,
    subscribers: subscribers.data().count,
    fulfilmentSampleCapped: false,
    // Registered customers and distinct order contacts.
    // Anonymous visitors are not counted: no analytics is configured.
    customers,
  });
}
