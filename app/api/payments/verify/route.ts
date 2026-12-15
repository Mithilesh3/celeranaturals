import { NextResponse } from "next/server";
import { requireUser } from "../../../../lib/auth-server";
import { adminDb, isAdminConfigured } from "../../../../lib/firebase-admin";
import { fetchRazorpayPayment, isRazorpayConfigured, verifyPaymentSignature } from "../../../../lib/razorpay";
import { ORDERS_COLLECTION, type Order } from "../../../../lib/orders";
import { decidePayment } from "../../../../lib/payment-reconciliation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isAdminConfigured() || !isRazorpayConfigured()) {
    return NextResponse.json({ error: "Payments are not configured on this server." }, { status: 503 });
  }

  const user = await requireUser(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  let body: { orderId?: string; razorpay_order_id?: string; razorpay_payment_id?: string; razorpay_signature?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Malformed request." }, { status: 400 }); }

  const { orderId, razorpay_order_id: rzpOrderId, razorpay_payment_id: rzpPaymentId, razorpay_signature: signature } = body;
  if (typeof orderId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(orderId) ||
      typeof rzpOrderId !== "string" || !rzpOrderId || typeof rzpPaymentId !== "string" || !rzpPaymentId ||
      typeof signature !== "string" || !signature) {
    return NextResponse.json({ error: "Missing payment details." }, { status: 400 });
  }

  // Validate the signature and the provider's live record before touching the
  // order. A well-formed callback can still be authorized, pending, or forged.
  if (!verifyPaymentSignature(rzpOrderId, rzpPaymentId, signature)) {
    return NextResponse.json({ error: "Payment verification failed." }, { status: 400 });
  }
  let payment;
  try {
    payment = await fetchRazorpayPayment(rzpPaymentId);
  } catch {
    return NextResponse.json({ error: "Could not confirm payment with Razorpay. Please check your orders shortly." }, { status: 503 });
  }
  if (payment.id !== rzpPaymentId || payment.order_id !== rzpOrderId) {
    return NextResponse.json({ error: "Payment does not match this Razorpay order." }, { status: 400 });
  }

  const db = adminDb();
  const ref = db.collection(ORDERS_COLLECTION).doc(orderId);

  // The whole decision happens in a transaction so a replayed callback (or two
  // tabs finishing at once) cannot double-process the same payment.
  try {
    const outcome = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) return { http: 404 as const, error: "Order not found." };

      const order = snapshot.data() as Order;
      if (order.userId !== user.uid) return { http: 404 as const, error: "Order not found." };
      if (order.razorpayOrderId !== rzpOrderId) {
        return { http: 400 as const, error: "Payment does not belong to this order." };
      }
      const orderDecision = decidePayment(payment, rzpPaymentId, rzpOrderId, order.amounts?.total);
      if (orderDecision === "mismatch") {
        return { http: 400 as const, error: "Payment amount or currency does not match this order." };
      }

      // Idempotency: already settled, so report the existing outcome unchanged.
      if (order.status === "paid") {
        if (order.razorpayPaymentId !== rzpPaymentId) {
          return { http: 409 as const, error: "This order was already paid by another payment." };
        }
        tx.update(ref, { paymentVerified: true, paymentVerifiedAt: new Date().toISOString() });
        return { http: 200 as const, orderId, status: "paid" as const };
      }

      // Only a server-confirmed capture is paid. Authorized and created remain
      // pending; actual provider failures are recorded as failed.
      if (orderDecision !== "paid") {
        const failed = orderDecision === "failed";
        tx.update(ref, {
          status: failed ? "failed" : "pending",
          ...(failed ? { razorpayPaymentId: rzpPaymentId } : {}),
          updatedAt: new Date().toISOString(),
        });
        return {
          http: 200 as const,
          orderId,
          status: (failed ? "failed" : "pending") as "failed" | "pending",
        };
      }

      tx.update(ref, {
        status: "paid",
        razorpayPaymentId: rzpPaymentId,
        paymentVerified: true,
        paymentVerifiedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      return { http: 200 as const, orderId, status: "paid" as const };
    });

    if ("error" in outcome) return NextResponse.json({ error: outcome.error }, { status: outcome.http });
    return NextResponse.json({ orderId: outcome.orderId, status: outcome.status });
  } catch {
    return NextResponse.json({ error: "Could not verify the payment. Please check your orders before retrying." }, { status: 500 });
  }
}
