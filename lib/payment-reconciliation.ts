/** Pure rules shared by checkout verification and the webhook handler. */
export type PaymentCheck = {
  id?: unknown;
  order_id?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
};

export type PaymentDecision = "paid" | "failed" | "pending" | "mismatch";

export function decidePayment(
  payment: PaymentCheck,
  expectedPaymentId: string,
  expectedOrderId: string,
  expectedAmount: number,
): PaymentDecision {
  if (payment.id !== expectedPaymentId || payment.order_id !== expectedOrderId ||
      payment.amount !== expectedAmount || payment.currency !== "INR") return "mismatch";
  if (payment.status === "captured") return "paid";
  if (payment.status === "failed") return "failed";
  // Includes created, authorized, cancelled, and unknown provider states.
  return "pending";
}

export function isDuplicatePaidCallback(status: unknown, savedPaymentId: unknown, incomingPaymentId: string): boolean {
  return status === "paid" && savedPaymentId === incomingPaymentId;
}
