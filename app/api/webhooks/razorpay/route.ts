import { NextResponse } from "next/server";
import { adminDb, isAdminConfigured } from "../../../../lib/firebase-admin";
import { fetchRazorpayPayment, verifyWebhookSignature } from "../../../../lib/razorpay";
import { ORDERS_COLLECTION, type StoredOrder } from "../../../../lib/orders";
import { settleInventory } from "../../../../lib/inventory";
import { revalidateCatalog } from "../../../../lib/catalog-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Source of truth when the browser never comes back — the customer closed the
 * tab mid-payment, or the verify call died on a flaky network. Razorpay retries
 * webhooks, so every path here must be idempotent.
 */
export async function POST(request: Request) {
  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "Not configured." }, { status: 503 });
  }
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
    return NextResponse.json({ error: "Webhook secret not configured." }, { status: 503 });
  }

  // The signature covers the exact bytes, so the raw body must be read before parsing.
  const raw = await request.text();
  const signature = request.headers.get("x-razorpay-signature") ?? "";
  if (!verifyWebhookSignature(raw, signature)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  let event: { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string } } } };
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ error: "Malformed payload." }, { status: 400 }); }

  const entity = event?.payload?.payment?.entity;
  const rzpOrderId = entity?.order_id;
  const rzpPaymentId = entity?.id;
  if (typeof rzpOrderId !== "string" || typeof rzpPaymentId !== "string" || !rzpOrderId || !rzpPaymentId) return NextResponse.json({ received: true, ignored: "no payment entity" });

  // Acknowledge unrelated events. The signed event is a prompt to reconcile,
  // while the authenticated Razorpay API is authoritative for payment state.
  if (event.event !== "payment.captured" && event.event !== "payment.failed" && event.event !== "order.paid" && event.event !== "payment.authorized") {
    return NextResponse.json({ received: true, ignored: event.event ?? "unknown" });
  }

  let payment: Awaited<ReturnType<typeof fetchRazorpayPayment>>;
  try {
    payment = await fetchRazorpayPayment(rzpPaymentId);
  } catch {
    return NextResponse.json({ error: "Could not confirm payment with Razorpay." }, { status: 503 });
  }
  if (payment.id !== rzpPaymentId || payment.order_id !== rzpOrderId) {
    return NextResponse.json({ error: "Payment does not match webhook order." }, { status: 400 });
  }

  const db = adminDb();
  const matches = await db.collection(ORDERS_COLLECTION).where("razorpayOrderId", "==", rzpOrderId).limit(2).get();
  if (matches.empty) return NextResponse.json({ received: true, ignored: "unknown order" });

  if (matches.size !== 1) return NextResponse.json({ error: "Ambiguous order." }, { status: 409 });
  const ref = matches.docs[0].ref;
  const outcome = await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return;
    const order = snapshot.data() as StoredOrder;
    const status = await settleInventory(tx, ref, order, payment, rzpPaymentId, rzpOrderId);
    return status;
  });
  await revalidateCatalog();
  if ((event.event === "payment.captured" || event.event === "order.paid") && outcome === "pending") {
    return NextResponse.json({ error: "Capture pending." }, { status: 503 });
  }
  return NextResponse.json({ received: true });
}
