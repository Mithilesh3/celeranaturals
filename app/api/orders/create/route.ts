import { createHash } from "node:crypto";
import { inventory, InventoryConflict } from "../../../../lib/inventory";
import { NextResponse } from "next/server";
import { revalidateCatalog, getProductsByIds, stockShortfalls } from "../../../../lib/catalog-server";
import { effectivePrice } from "../../../../lib/catalog";
import { requireUser } from "../../../../lib/auth-server";
import { adminDb, isAdminConfigured, missingAdminKeys } from "../../../../lib/firebase-admin";
import { createRazorpayOrder, isRazorpayConfigured, razorpayKeyId, razorpaySecretIsPublic } from "../../../../lib/razorpay";
import { buildAmounts, rupeesToPaise } from "../../../../lib/money";
import { ORDERS_COLLECTION, normalizeAddress, validateAddress, type Order, type OrderAddress, type OrderItem, type StoredOrder } from "../../../../lib/orders";
import { USERS_COLLECTION } from "../../../../lib/saved-addresses";
import { FREE_ORDER_LIMIT, applyCoupon } from "../../../../lib/coupons";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CartLine = { id: string; qty: number };

export async function POST(request: Request) {
  // Refuse to run if the secret was given a NEXT_PUBLIC name, because Next
  // would inline it into the browser bundle.
  if (razorpaySecretIsPublic()) {
    return NextResponse.json({
      error: "Server misconfigured: RAZORPAY_KEY_SECRET must not use a NEXT_PUBLIC_ prefix. Rename it and regenerate the key.",
    }, { status: 503 });
  }
  if (!isAdminConfigured() || !isRazorpayConfigured()) {
    const missing = [
      ...missingAdminKeys(),
      ...(!razorpayKeyId() ? ["RAZORPAY_KEY_ID"] : []),
      ...(!process.env.RAZORPAY_KEY_SECRET ? ["RAZORPAY_KEY_SECRET"] : []),
    ];
    // Names only — never values.
    return NextResponse.json({
      error: `Payments are not configured on this server. Missing in .env.local: ${missing.join(", ")}. Restart the dev server after adding them.`,
    }, { status: 503 });
  }

  const user = await requireUser(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });

  let body: { items?: CartLine[]; address?: Partial<OrderAddress>; expectedTotal?: number; couponCode?: string; preview?: boolean; requestId?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Malformed request." }, { status: 400 }); }

  const lines = Array.isArray(body?.items) ? body.items : [];
  if (!lines.length) return NextResponse.json({ error: "Your cart is empty." }, { status: 400 });

  if (lines.length > 50 || new Set(lines.map(line => line?.id)).size !== lines.length) {
    return NextResponse.json({ error: "Please refresh your cart." }, { status: 400 });
  }

  // Coerced to exactly the known keys before validation, so neither extra
  // fields nor oversized strings can reach the stored snapshot.
  const address = normalizeAddress(body.address);
  const addressProblems = validateAddress(address);
  if (body.preview !== true && addressProblems.length) return NextResponse.json({ error: addressProblems.join(" ") }, { status: 400 });

  // Quantities are validated before any catalogue lookup.
  const wanted: Array<{ id: string; qty: number }> = [];
  for (const line of lines) {
    const qty = line?.qty;
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 50) {
      return NextResponse.json({ error: "Invalid quantity." }, { status: 400 });
    }
    if (typeof line.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(line.id)) {
      return NextResponse.json({ error: "A product in your cart is no longer available." }, { status: 400 });
    }
    wanted.push({ id: line.id, qty });
  }

  const db = adminDb();
  if (body.preview !== true && (typeof body.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(body.requestId))) {
    return NextResponse.json({ error: "Refresh checkout and try again." }, { status: 400 });
  }
  const requestId = body.requestId;
  const requestKey = createHash("sha256").update(JSON.stringify([user.uid, body.requestId])).digest("hex");
  const fingerprint = createHash("sha256").update(JSON.stringify([wanted, address, body.couponCode, body.expectedTotal])).digest("hex");
  const attempt = db.collection("checkoutAttempts").doc(requestKey);
  const previous = body.preview === true ? null : await attempt.get();
  if (previous?.exists) {
    if (previous.get("fingerprint") !== fingerprint) return NextResponse.json({ error: "Checkout changed. Refresh and retry." }, { status: 409 });
    return NextResponse.json(previous.get("response"));
  }

  // Prices and stock come from the Firestore catalogue — the same records the
  // admin panel writes — read live and uncached. Any price the browser sends is
  // a claim to be checked, never an input.
  let found: Awaited<ReturnType<typeof getProductsByIds>>;
  try {
    found = await getProductsByIds(wanted.map((line) => line.id));
  } catch {
    return NextResponse.json({ error: "Could not load the product catalogue. Please try again." }, { status: 503 });
  }

  const unavailable = stockShortfalls(wanted, found);
  if (unavailable.length) return NextResponse.json({ error: unavailable[0] }, { status: 400 });

  const items: OrderItem[] = [];
  for (const line of wanted) {
    const product = found.get(line.id);
    if (!product) return NextResponse.json({ error: "Product unavailable." }, { status: 409 });
    const unitPrice = rupeesToPaise(effectivePrice(product));
    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) return NextResponse.json({ error: "Invalid product price." }, { status: 409 });
    // Name and SKU are snapshotted here; editing the product later cannot
    // change what this order says was bought or what it cost.
    items.push({
      id: product.id,
      name: product.name,
      sku: product.sku || null,
      qty: line.qty,
      unitPrice,
      lineTotal: unitPrice * line.qty,
    });
  }

  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);

  // The browser sends a code, never an amount. The discount is looked up and
  // recomputed here, so a forged request cannot invent a reduction.
  let applied: Order["coupon"] = null;
  if (typeof body.couponCode === "string" && body.couponCode.trim()) {
    const result = applyCoupon(body.couponCode, subtotal);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    applied = { code: result.coupon.code, label: result.coupon.label, discount: result.discount };
  }

  const amounts = buildAmounts(subtotal, applied?.discount ?? 0);

  // If the client disagrees about the price, stop rather than silently charging
  // a different amount than the customer was shown.
  if (typeof body.expectedTotal === "number" && body.expectedTotal !== amounts.total) {
    return NextResponse.json({ error: "Prices have changed. Please review your cart and try again." }, { status: 409 });
  }

  const ref = db.collection(ORDERS_COLLECTION).doc();
  const now = new Date().toISOString();

  const free = applied?.code === "CELERA100" && amounts.total === 0 && subtotal > 0 && applied.discount === subtotal;
  const campaign = db.collection("couponRedemptions").doc("CELERA100");
  const exhausted = () => NextResponse.json({ error: "This coupon has reached its redemption limit." }, { status: 409 });
  if (body.preview === true) {
    if (!applied) return NextResponse.json({ error: "Enter a coupon code." }, { status: 400 });
    if (free && ((await campaign.get()).get("uses") ?? 0) >= FREE_ORDER_LIMIT) return exhausted();
    return NextResponse.json({ amounts, coupon: applied });
  }
  if (!requestId || (amounts.total <= 0 && !free)) return NextResponse.json({ error: "Invalid order total." }, { status: 400 });
  let razorpayOrderId: string | null = null;
  if (!free) {
    try {
      const rzp = await createRazorpayOrder(amounts.total, ref.id);
      razorpayOrderId = rzp.id;
    } catch {
      return NextResponse.json({ error: "Could not reach the payment provider. Please try again." }, { status: 502 });
    }
  }

  const order: StoredOrder = {
    orderId: ref.id,
    userId: user.uid,
    items,
    amounts,
    coupon: applied,
    address,
    phone: user.phoneNumber ?? address.phone ?? "",
    inventoryState: free ? "sold" : "reserved",
    status: free ? "free" : "created",
    paymentMethod: free ? "coupon" : "razorpay",
    razorpayOrderId,
    razorpayPaymentId: null,
    // Fulfilment starts explicitly, independent of payment. Older orders have
    // no such field and are read as "pending" by currentFulfilment.
    fulfilment: free ? "confirmed" : "pending",
    fulfilmentHistory: free ? [{ status: "confirmed", at: now, byUid: "Coupon checkout", byEmail: null, byPhone: null }] : [],
    createdAt: now,
    updatedAt: now,
  };
  // Derive identity from the verified token. Delivery contacts are never credentials.
  const customer = db.collection(USERS_COLLECTION).doc(user.uid);
  const checkout = { checkout: { orderId: ref.id, placedAt: now, deliveryName: address.fullName, deliveryPhone: address.phone } };
  const response = free ? { orderId: ref.id, amount: 0, status: "free" } :
    { orderId: ref.id, razorpayOrderId, amount: amounts.total, currency: "INR", keyId: razorpayKeyId() };
  if (free && body.expectedTotal !== 0) return NextResponse.json({ error: "Apply the coupon again." }, { status: 400 });
  try {
    const saved = await db.runTransaction(async tx => {
      const existing = await tx.get(attempt);
      if (existing.exists) {
        if (existing.get("fingerprint") !== fingerprint) throw new InventoryConflict();
        return existing.get("response");
      }
      const claim = campaign.collection("requests").doc(requestId);
      const uses = free ? (await tx.get(campaign)).get("uses") ?? 0 : 0;
      if (free && (!Number.isSafeInteger(uses) || uses < 0 || uses >= FREE_ORDER_LIMIT || (await tx.get(claim)).exists)) return null;
      await inventory(tx, ref, order, free ? "sell" : "reserve");
      tx.create(ref, order);
      tx.set(customer, checkout, { merge: true });
      tx.create(attempt, { fingerprint, response, at: now });
      if (free) {
        tx.create(claim, { uid: user.uid, orderId: ref.id, at: now });
        tx.set(campaign, { uses: uses + 1 }, { merge: true });
      }
      return response;
    });
    if (!saved) return exhausted();
    await revalidateCatalog();
    return NextResponse.json(saved);
  } catch (error) {
    if (error instanceof InventoryConflict) return NextResponse.json({ error: "Stock or prices changed. Review your cart." }, { status: 409 });
    return NextResponse.json({ error: "Could not save checkout. Please retry." }, { status: 503 });
  }
}
