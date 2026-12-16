import { NextResponse } from "next/server";
import { checkAdmin, adminDenialMessage } from "../../../../lib/admin";
import { adminDb, isAdminConfigured } from "../../../../lib/firebase-admin";
import { visibleFulfilment, ORDERS_COLLECTION, type StoredOrder } from "../../../../lib/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export async function GET(request: Request) {
  if (!isAdminConfigured()) return NextResponse.json({ error: "Server not configured." }, { status: 503 });
  const access = await checkAdmin(request);
  if (!access.ok) return NextResponse.json({ error: adminDenialMessage(access) }, { status: 403 });

  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const payment = url.searchParams.get("payment");
  const search = (url.searchParams.get("q") ?? "").trim().toLowerCase();

  const collection = adminDb().collection(ORDERS_COLLECTION);
  let query = collection.orderBy("createdAt", "desc");
  if (cursor) {
    if (cursor.includes("/") || cursor.length > 256) return NextResponse.json({ error: "Invalid cursor." }, { status: 400 });
    const anchor = await collection.doc(cursor).get();
    if (!anchor.exists || !anchor.get("createdAt")) return NextResponse.json({ error: "Refresh the list." }, { status: 400 });
    query = query.startAfter(anchor);
  }
  const limit = PAGE_SIZE;
  const matches: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  while (matches.length <= limit) {
    const page = await query.limit(100).get();
    for (const doc of page.docs) {
      const order = doc.data() as StoredOrder;
      const status = order.status === "paid" && order.paymentVerified !== true ? "pending" : order.status;
      if (order.archived || (payment && payment !== "all" && status !== payment)) continue;
      if (search && ![doc.id, order.address?.fullName, order.phone].some(v => v?.toLowerCase().includes(search))) continue;
      matches.push(doc);
    }
    if (page.size < 100) break;
    query = query.startAfter(page.docs[page.size - 1]);
  }
  const docs = matches.slice(0, limit);
  const nextCursor = matches.length > limit ? docs[limit - 1].id : null;
  const rows = docs.map((doc) => {
    const order = doc.data() as StoredOrder;
    return {
      orderId: doc.id,
      createdAt: order.createdAt,
      customer: order.address?.fullName ?? "",
      phone: order.phone ?? "",
      total: order.amounts?.total ?? 0,
      payment: order.status === "paid" && order.paymentVerified !== true
        ? "pending" : order.status,
      fulfilment: visibleFulfilment(order),
    };
  });


  return NextResponse.json({
    orders: rows,
    nextCursor,
  });
}
