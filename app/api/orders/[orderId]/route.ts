import { fetchRazorpayOrderPayments, fetchRazorpayPayment, razorpayKeyId } from "../../../../lib/razorpay";
import { settleInventory } from "../../../../lib/inventory";
import { revalidateCatalog } from "../../../../lib/catalog-server";
import { NextResponse } from "next/server";
import { requireUser } from "../../../../lib/auth-server";
import { adminDb, isAdminConfigured } from "../../../../lib/firebase-admin";
import { ORDERS_COLLECTION, toCustomerOrder, type StoredOrder } from "../../../../lib/orders";
import { deliveryEstimate } from "../../../../lib/delivery-estimate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  if (!isAdminConfigured()) return NextResponse.json({ error: "Not configured." }, { status: 503 });

  const user = await requireUser(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  const { orderId } = await params;
  if (typeof orderId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  let snapshot: FirebaseFirestore.DocumentSnapshot;
  try {
    snapshot = await adminDb().collection(ORDERS_COLLECTION).doc(orderId).get();
  } catch {
    return NextResponse.json({ error: "Could not load this order." }, { status: 500 });
  }
  if (!snapshot.exists) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const stored = snapshot.data() as StoredOrder;
  // Another user's order is indistinguishable from one that does not exist.
  if (stored.userId !== user.uid) return NextResponse.json({ error: "Not found." }, { status: 404 });

  let order: ReturnType<typeof toCustomerOrder>;
  try {
    const validStatuses = ["free", "created", "pending", "paid", "failed", "cancelled"];
    const amounts = stored.amounts as unknown as Record<string, unknown> | undefined;
    const itemList = stored.items as unknown;
    const amountKeys = ["subtotal", "shipping", "tax", "total"];
    if (!Array.isArray(itemList) || !itemList.length || !itemList.every((item) =>
          item && typeof item.id === "string" && typeof item.name === "string" &&
          Number.isFinite(item.qty) && Number.isFinite(item.lineTotal)) ||
        !amounts || !amountKeys.every((key) => Number.isFinite(amounts[key])) ||
        !stored.address || typeof stored.address !== "object" ||
        typeof stored.createdAt !== "string" || !validStatuses.includes(stored.status) ||
        (stored.fulfilmentHistory !== undefined && !Array.isArray(stored.fulfilmentHistory))) {
      return NextResponse.json({ error: "Order data is incomplete." }, { status: 422 });
    }
    order = toCustomerOrder(stored);
  } catch {
    return NextResponse.json({ error: "Order data is incomplete." }, { status: 422 });
  }
  // Null unless DELIVERY_ESTIMATE_DAYS is configured; the UI then says the
  // estimate is unavailable rather than guessing one.
  const estimate = deliveryEstimate({
    createdAt: order.createdAt,
    paid: order.status === "paid" || order.status === "free",
    fulfilment: order.fulfilment,
    shippedAt: order.tracking?.at ?? null,
  });

  return NextResponse.json({ order, estimate });
}

// Recover a missed callback from provider records alone. No client payment data is accepted.
export async function POST(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const user = await requireUser(request);
  const { orderId } = await params;
  if (!user || !/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) return new NextResponse(null, { status: 404 });
  if (!razorpayKeyId()?.startsWith("rzp_live_")) return new NextResponse(null, { status: 503 });
  try {
    const db = adminDb();
    const ref = db.collection(ORDERS_COLLECTION).doc(orderId);
    const order = (await ref.get()).data() as StoredOrder | undefined;
    if (!order || order.userId !== user.uid || order.archived || !order.razorpayOrderId ||
        order.paymentMethod !== "razorpay") return new NextResponse(null, { status: 404 });
    if (order.paymentVerified || order.status === "cancelled") return new NextResponse(null, { status: 204 });
    const gateway = order.razorpayOrderId;
    const attempts = await fetchRazorpayOrderPayments(gateway);
    const captured = attempts.filter(p => p.status === "captured");
    if (captured.length !== 1) return new NextResponse(null, { status: 204 });
    const id = captured[0].id;
    const payment = await fetchRazorpayPayment(id);
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data() as StoredOrder | undefined;
      if (!current || current.userId !== user.uid) return;
      await settleInventory(tx, ref, current, payment, id, gateway);
    });
    await revalidateCatalog();
    return new NextResponse(null, { status: 204 });
  } catch {
    return new NextResponse(null, { status: 503 });
  }
}
