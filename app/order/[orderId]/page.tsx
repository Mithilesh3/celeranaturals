"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "../../components/auth-context";
import { getFirebaseAuth } from "../../components/firebase";
import { STATUS_LABEL, formatIST, type CustomerOrder } from "../../../lib/orders";
import { OrderSummaryCard, maskPhone, type SummaryLine } from "../../components/order-summary";
import { DeliveryTracking, DeliveryAddressCard, type EstimateWindow } from "../../components/delivery-tracking";
import { useCatalog } from "../../components/catalog-context";

/**
 * Fetched through an authenticated API route rather than server-rendered.
 * There is no server-side session (auth lives in the Firebase client SDK), so
 * server-rendering the document would put another user's order into the HTML
 * before any ownership check could run. The API returns 404 for a non-owner,
 * so nothing is ever rendered. No payment details appear in the URL.
 */
export default function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = use(params);
  const { user, initializing, openAuth } = useAuth();
  const { byId } = useCatalog();
  const [revision, refresh] = useState(0);
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [estimate, setEstimate] = useState<EstimateWindow>(null);
  const [state, setState] = useState<"loading" | "ready" | "notfound" | "error">("loading");

  useEffect(() => {
    if (initializing) return;
    if (!user) { openAuth({ returnTo: `/order/${orderId}` }); setState("loading"); return; }
    let cancelled = false;
    (async () => {
      try {
        const token = await getFirebaseAuth().currentUser?.getIdToken();
        const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          cache: "no-store",
        });
        if (cancelled) return;
        if (response.status === 404) { setState("notfound"); return; }
        if (!response.ok) { setState("error"); return; }
        const data = await response.json();
        if (!data?.order || !Array.isArray(data.order.items) || !data.order.amounts ||
            !data.order.address || typeof data.order.orderId !== "string" ||
            !["free", "created", "pending", "paid", "failed", "cancelled"].includes(data.order.status)) {
          setState("error"); return;
        }
        if (cancelled) return;
        if (revision === 0 && ["created", "pending", "failed"].includes(data.order.status) && token) {
          void fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
            method: "POST", headers: { Authorization: `Bearer ${token}` },
          }).then(response => { if (response.ok && !cancelled) refresh(n => n + 1); }).catch(() => {});
        }
        setOrder(data.order as CustomerOrder);
        setEstimate((data.estimate ?? null) as EstimateWindow);
        setState("ready");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => { cancelled = true; };
  }, [initializing, user, orderId, openAuth, revision]);

  useEffect(() => {
    const update = () => refresh(n => n + 1);
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, []);

  if (state === "loading") {
    return <main className="store-page site-redesign order-page"><div className="store-container"><div className="store-empty-state"><p>Loading your order…</p></div></div></main>;
  }
  if (state === "notfound") {
    return (
      <main className="store-page site-redesign order-page"><div className="store-container">
        <section className="store-empty-state"><h2>Order not found</h2><p>This order does not exist, or it belongs to a different account.</p><Link className="store-button store-button-primary" href="/account">Go to your orders</Link></section>
      </div></main>
    );
  }
  if (state === "error" || !order) {
    return (
      <main className="store-page site-redesign order-page"><div className="store-container">
        <section className="store-empty-state"><h2>Could not load this order</h2><p>Please refresh the page or check your orders in your account.</p><Link className="store-button store-button-secondary" href="/account">Go to your orders</Link></section>
      </div></main>
    );
  }

  const paid = order.status === "paid";
  const confirmed = order.fulfilment !== "cancelled" && order.fulfilment !== "pending" && (paid || order.status === "free");
  const failed = order.fulfilment === "cancelled" || order.status === "failed" || order.status === "cancelled";
  // Images are looked up for presentation only; names and prices stay snapshotted.
  const summaryLines: SummaryLine[] = order.items.map((item) => ({
    id: item.id,
    name: item.name,
    qty: item.qty,
    lineTotal: item.lineTotal,
    image: byId.get(item.id)?.image,
  }));

  return (
    <main className="store-page site-redesign order-page">
      <div className="store-container">
        <section className={`order-hero order-hero--${confirmed ? "paid" : failed ? "failed" : "pending"}`}>
          <span className="order-hero__mark" aria-hidden="true">{confirmed ? "✓" : failed ? "!" : "…"}</span>
          <h1>{order.fulfilment === "cancelled" ? "Order cancelled" : confirmed ? "Order confirmed" : paid ? "Payment received — awaiting confirmation" : STATUS_LABEL[order.status]}</h1>
          <p>
            {order.fulfilment === "cancelled" ? "This order was cancelled." : order.status === "free" ? "Your coupon covered the full order. No payment was required." : paid ? "Thank you. We have received your payment."
              : failed ? "Payment was not confirmed. Check your account before retrying."
              : "Payment has not yet been verified. Check this order before retrying."}
          </p>
          <div className="order-hero__facts">
            <span><small>Order number</small><strong>{order.orderId}</strong></span>
            <span><small>Status</small><strong className={`status-badge status-badge--${order.status}`}>{STATUS_LABEL[order.status]}</strong></span>
          </div>
        </section>

        <div className="order-grid">
          <OrderSummaryCard
            items={summaryLines}
            amounts={order.amounts}
            totalLabel={paid ? "Total paid" : "Total"}
            couponLabel={order.coupon ? `${order.coupon.code} applied` : undefined}
          />

          <div className="order-grid__stack">
            <DeliveryAddressCard address={order.address} phone={maskPhone(order.phone)} edited={order.addressEdited} />

            <section className="panel" aria-labelledby="order-meta">
              <h2 id="order-meta" className="panel__heading">Order details</h2>
              <dl className="detail-list">
                <div><dt>Order date</dt><dd>{formatIST(order.createdAt)}</dd></div>
                <div><dt>Items</dt><dd>{order.items.reduce((sum, item) => sum + item.qty, 0)}</dd></div>
                <div><dt>Payment method</dt><dd>{order.paymentMethod === "coupon" ? "Coupon" : order.paymentMethod === "cod" ? "Cash on delivery" : "Razorpay"}</dd></div>
                {/* Payment and fulfilment are independent; both are shown. */}
                <div><dt>Payment status</dt><dd><span className={`status-badge status-badge--${order.status}`}>{STATUS_LABEL[order.status]}</span></dd></div>
              </dl>
            </section>
          </div>
        </div>

        <DeliveryTracking
          fulfilment={order.fulfilment}
          timeline={order.timeline}
          tracking={order.tracking}
          estimate={estimate}
          estimatedDeliveryDate={order.estimatedDeliveryDate}
          updatedAt={order.updatedAt}
        />

        <div className="order-actions">
          <Link className="store-button store-button-primary" href="/shop">Continue shopping</Link>
          <Link className="store-button store-button-secondary" href="/account">View my orders</Link>
        </div>
      </div>
    </main>
  );
}
