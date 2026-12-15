/** Pure rules shared by checkout verification and the webhook handler. */
export type PaymentCheck = {
  id?: unknown;
  order_id?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
  captured?: unknown;
  amount_refunded?: unknown;
};

export type PaymentDecision = "paid" | "failed" | "pending" | "mismatch";

export function decidePayment(
  payment: PaymentCheck,
  expectedPaymentId: string,
  expectedOrderId: string,
  expectedAmount: number,
): PaymentDecision {
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0 || !expectedPaymentId || !expectedOrderId ||
      payment.id !== expectedPaymentId || payment.order_id !== expectedOrderId ||
      payment.amount !== expectedAmount || payment.currency !== "INR") return "mismatch";
  if (payment.status === "captured" && payment.captured === true && (payment.amount_refunded ?? 0) === 0) return "paid";
  if (payment.status === "captured" || payment.status === "refunded") return "mismatch";
  if (payment.status === "failed") return "failed";
  // Includes created, authorized, cancelled, and unknown provider states.
  return "pending";
}

export function isDuplicatePaidCallback(status: unknown, savedPaymentId: unknown, incomingPaymentId: string): boolean {
  return status === "paid" && savedPaymentId === incomingPaymentId;
}

import type { StoredOrder } from "./orders";

// Both callers authenticate the source before this transaction-local decision.
export function settlement(order: StoredOrder, payment: PaymentCheck, id: string, gatewayOrder: string) {
  if (order.archived || order.paymentMethod !== "razorpay" || order.razorpayOrderId !== gatewayOrder ||
      order.status === "cancelled") return null;
  const status = decidePayment(payment, id, gatewayOrder, order.amounts?.total);
  if (status === "mismatch") return null;
  if (order.status === "paid") {
    if (order.razorpayPaymentId !== id || status !== "paid") return null;
    if (order.paymentVerified && order.fulfilment && order.fulfilment !== "pending") return { status, update: null };
  }
  if (status !== "paid" && (order.razorpayPaymentId === id && order.status === status ||
      order.status === "pending" && order.razorpayPaymentId && order.razorpayPaymentId !== id)) {
    return { status, update: null };
  }
  const at = new Date().toISOString();
  const confirm = status === "paid" && (!order.fulfilment || order.fulfilment === "pending");
  return { status, update: {
    status, razorpayPaymentId: id, updatedAt: at,
    ...(status === "paid" ? { paymentVerified: true, paymentVerifiedAt: order.paymentVerifiedAt || at } : {}),
    ...(confirm ? { fulfilment: "confirmed", fulfilmentHistory: [
      ...(order.fulfilmentHistory ?? []),
      { status: "confirmed", at, byUid: "Razorpay verification", byEmail: null, byPhone: null },
    ] } : {}),
  } };
}
