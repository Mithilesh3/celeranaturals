import { PRODUCTS_COLLECTION } from "./catalog";
import type { StoredOrder } from "./orders";
import { settlement, type PaymentCheck } from "./payment-reconciliation";

type Holds = Record<string, { qty: number; until: number }>;
export const HOLD_MS = 20 * 60 * 1000;
export function activeHolds(data: FirebaseFirestore.DocumentData, exclude?: string): Holds {
  const holds: Holds = data.stockHolds ?? {};
  return Object.fromEntries(Object.entries(holds).filter(([id, h]) => id !== exclude && h.until > Date.now()));
}

export function remaining(data: FirebaseFirestore.DocumentData, exclude?: string) {
  if (!Number.isSafeInteger(data.stockQty)) return 0;
  return data.stockQty - Object.values(activeHolds(data, exclude)).reduce((n, h) => n + h.qty, 0);
}

export class InventoryConflict extends Error {}

// All product reads precede all writes. Firestore retries if any stock changes.
export async function inventory(tx: FirebaseFirestore.Transaction, ref: FirebaseFirestore.DocumentReference,
  order: StoredOrder, action: "reserve" | "sell" | "release" | "return") {
  const products = ref.firestore.collection(PRODUCTS_COLLECTION);
  const lines = new Map<string, { qty: number; price: number }>();
  for (const item of order.items) {
    if (!item.id || item.id.includes("/") || !Number.isSafeInteger(item.qty) || item.qty < 1) throw new InventoryConflict();
    lines.set(item.id, { qty: (lines.get(item.id)?.qty ?? 0) + item.qty, price: item.unitPrice });
  }
  if (!lines.size) throw new InventoryConflict();
  const docs = await tx.getAll(...Array.from(lines.keys(), id => products.doc(id)));
  const updates = docs.map(doc => {
    const data = doc.data();
    const line = lines.get(doc.id);
    if (!line) throw new InventoryConflict();
    const { qty, price } = line;
    if (!data || !Number.isSafeInteger(data.stockQty)) throw new InventoryConflict();
    const stockHolds = activeHolds(data, ref.id);
    if (action === "sell" || action === "reserve") {
      if (data.published !== true || data.archived || remaining(data, ref.id) < qty ||
          ((action === "reserve" || order.paymentMethod === "coupon") && Math.round((data.salePrice ?? data.mrp) * 100) !== price)) {
        throw new InventoryConflict();
      }
      if (action === "reserve") stockHolds[ref.id] = { qty, until: Date.now() + HOLD_MS };
    }
    const stockQty = data.stockQty + (action === "return" ? qty : action === "sell" ? -qty : 0);
    return { ref: doc.ref, patch: { stockQty, stockHolds, updatedAt: new Date().toISOString() } };
  });
  for (const update of updates) tx.update(update.ref, update.patch);
}

export async function settleInventory(tx: FirebaseFirestore.Transaction, ref: FirebaseFirestore.DocumentReference,
  order: StoredOrder, payment: PaymentCheck, id: string, gateway: string) {
  const result = settlement(order, payment, id, gateway);
  if (result?.status === "paid" && order.inventoryState === "review") return "review";
  if (!result?.update) return result?.status;
  // Historical verified orders have no stock ledger. Replaying a callback
  // must never apply a new deduction to those orders.
  if (order.status === "paid" && order.paymentVerified && !order.inventoryState) {
    tx.update(ref, result.update);
    return result.status;
  }
  if (result.status === "paid" && order.fulfilment !== "cancelled" && order.inventoryState !== "sold") {
    try {
      await inventory(tx, ref, order, "sell");
    } catch (error) {
      if (!(error instanceof InventoryConflict)) throw error;
      // A late capture after expiry is real money, but cannot authorize dispatch.
      tx.update(ref, { status: "paid", paymentVerified: true, razorpayPaymentId: id,
        paymentVerifiedAt: result.update.updatedAt, updatedAt: result.update.updatedAt,
        inventoryState: "review", fulfilment: "pending" });
      return "review";
    }
    tx.update(ref, { ...result.update, inventoryState: "sold" });
  } else if (result.status === "failed" && order.inventoryState === "reserved") {
    await inventory(tx, ref, order, "release");
    tx.update(ref, { ...result.update, inventoryState: "released" });
  } else {
    tx.update(ref, result.update);
  }
  return result.status;
}
