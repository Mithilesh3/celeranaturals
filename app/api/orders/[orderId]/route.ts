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
  let snapshot;
  try {
    snapshot = await adminDb().collection(ORDERS_COLLECTION).doc(orderId).get();
  } catch {
    return NextResponse.json({ error: "Could not load this order." }, { status: 500 });
  }
  if (!snapshot.exists) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const stored = snapshot.data() as StoredOrder;
  // Another user's order is indistinguishable from one that does not exist.
  if (stored.userId !== user.uid) return NextResponse.json({ error: "Not found." }, { status: 404 });

  let order;
  try {
    const validStatuses = ["created", "pending", "paid", "failed", "cancelled"];
    const amounts = stored.amounts as unknown as Record<string, unknown> | undefined;
    const itemList = stored.items as unknown;
    const amountKeys = ["subtotal", "discount", "shipping", "tax", "total"];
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
    paid: order.status === "paid",
    fulfilment: order.fulfilment,
    shippedAt: order.tracking?.at ?? null,
  });

  return NextResponse.json({ order, estimate });
}
