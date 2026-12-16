import type { UserRecord } from "firebase-admin/auth";
import { adminAuth, adminDb } from "./firebase-admin";
import { couponCoversOrder, visibleFulfilment } from "./orders";
import { ORDERS_COLLECTION, type StoredOrder } from "./orders";
import { ADDRESSES_SUBCOLLECTION, USERS_COLLECTION } from "./saved-addresses";
import { getCustomerProfile, getCustomerProfiles, type CustomerProfileRecord } from "./customer-profile";
import type { CustomerSummary, OrphanOrderGroup, ProfileEvent } from "./customers";

/**
 * Customer directory. SERVER ONLY.
 *
 * Registered accounts come from Firebase Authentication — the actual account
 * store. Anonymous visitors are not customers and are not counted here; there
 * is no analytics integration, so visitor numbers are simply not reported.
 *
 * Spending includes only payments reconciled against Razorpay's server API.
 */

export type OrderAggregate = {
  orderCount: number;
  successfulOrderCount: number;
  latestId?: string;
  deliveryName?: string;
  deliveryPhone?: string;
  paidOrderCount: number;
  pendingCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
};

const emptyAggregate = (): OrderAggregate => ({ successfulOrderCount: 0, pendingCount: 0, orderCount: 0, paidOrderCount: 0, totalSpent: 0, lastOrderAt: null });

function addOrder(entry: OrderAggregate, order: StoredOrder, id: string) {
  entry.orderCount++;
  if (awaiting(order)) entry.pendingCount++;
  const paid = order.status === "paid" && order.paymentVerified === true;
  if (paid) {
    entry.paidOrderCount++;
    entry.totalSpent += order.amounts?.total ?? 0;
  }
  if (order.fulfilment !== "cancelled" && (paid || (couponCoversOrder(order) &&
      ["confirmed", "processing", "packed", "shipped", "delivered"].includes(order.fulfilment ?? "")))) {
    entry.successfulOrderCount++;
  }
  if (!entry.latestId || order.createdAt > (entry.lastOrderAt ?? "")) {
    entry.latestId = id;
    entry.lastOrderAt = order.createdAt ?? null;
    entry.deliveryName = order.address?.fullName;
    entry.deliveryPhone = order.address?.phone;
  }
}

// Only server-assigned UIDs associate purchases. A shipping phone is not identity proof.
function orderOnlySummary(entry: OrderAggregate): CustomerSummary {
  return {
    uid: `order:${entry.latestId}`, orderOnly: true, name: entry.deliveryName || null,
    contactPhone: entry.deliveryPhone || null, phone: null, email: null, createdAt: null,
    lastSignInAt: null, signInCount: null, firstSignInAt: null, lastSignInProvider: null,
    disabled: false, orderCount: entry.orderCount, successfulOrderCount: entry.successfulOrderCount,
    paidOrderCount: entry.paidOrderCount, pendingCount: entry.pendingCount,
    totalSpent: entry.totalSpent, lastOrderAt: entry.lastOrderAt,
  };
}

/** Groups every order by its userId. The uid on an order is server-set at creation. */
export async function aggregateOrdersByUser(): Promise<{ map: Map<string, OrderAggregate>; capped: boolean }> {
  const snapshot = await adminDb()
    .collection(ORDERS_COLLECTION)
    .select("userId", "createdAt", "status", "paymentVerified", "amounts", "coupon", "address.fullName", "address.phone", "archived", "fulfilment", "paymentMethod")
    .stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;

  const map = new Map<string, OrderAggregate>();
  for await (const doc of snapshot) {
    const order = doc.data() as StoredOrder;
    if (order.archived) continue;
    const key = order.userId ? `uid:${order.userId}` : `guest:${doc.id}`;
    const entry = map.get(key) ?? emptyAggregate();
    addOrder(entry, order, doc.id);
    map.set(key, entry);
  }
  return { map, capped: false };
}

/**
 * Maps an Auth record to the minimum a staff member needs. Password hashes,
 * salts, tokens and provider secrets on the record are deliberately not read.
 */
function toSummary(
  record: UserRecord,
  aggregate: OrderAggregate,
  profile?: CustomerProfileRecord,
): CustomerSummary {
  const toIso = (value: string | undefined) => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  };
  return {
    uid: record.uid,
    name: record.displayName?.trim() || aggregate.deliveryName || null,
    phone: record.phoneNumber ?? null,
    contactPhone: profile?.contactPhone ?? aggregate.deliveryPhone ?? null,
    pendingCount: aggregate.pendingCount,
    email: record.email ?? null,
    createdAt: toIso(record.metadata?.creationTime),
    // Firebase writes this itself on every successful authentication, and
    // leaves it empty for an account that has never signed in. Our own
    // recorded value is only a fallback, never an override.
    lastSignInAt: toIso(record.metadata?.lastSignInTime) ?? profile?.lastAuthAt ?? null,
    // Null, not 0, when we have no record: the account may well have signed in
    // before sign-in counting existed.
    signInCount: profile?.signInCount ?? null,
    firstSignInAt: profile?.firstSignInAt ?? null,
    lastSignInProvider: profile?.lastSignInProvider
      ?? record.providerData[0]?.providerId
      ?? null,
    disabled: record.disabled === true,
    orderCount: aggregate.orderCount,
    paidOrderCount: aggregate.paidOrderCount,
    successfulOrderCount: aggregate.successfulOrderCount,
    totalSpent: aggregate.totalSpent,
    lastOrderAt: aggregate.lastOrderAt,
  };
}

/** Lowercased admin allowlist, so staff accounts can be separated from customers. */
function adminEmails(): Set<string> {
  return new Set(
    [process.env.ADMIN_EMAILS, process.env.STAFF_EMAILS].join(",").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean),
  );
}

export function excluded(record: UserRecord, staff = adminEmails()) {
  const claims = record.customClaims;
  return staff.has(record.email?.trim().toLowerCase() ?? "") || claims?.admin === true ||
    claims?.staff === true || ["admin", "staff"].includes(String(claims?.role).toLowerCase()) ||
    (!record.email && !record.phoneNumber && !record.providerData.length);
}

function awaiting(order: StoredOrder) {
  return order.fulfilment !== "cancelled" && order.paymentMethod !== "cod" &&
    (order.status === "created" || order.status === "pending" || (order.status === "paid" && !order.paymentVerified));
}

export async function listCustomers(): Promise<{
  customers: CustomerSummary[];
  orphanOrders: OrphanOrderGroup[];
  capped: boolean;
  ordersCapped: boolean;
}> {
  const { map: aggregates, capped: ordersCapped } = await aggregateOrdersByUser();

  const auth = adminAuth();
  const records: UserRecord[] = [];
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    records.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);

  // One bulk read of the stored sign-in records for the accounts on this page.
  const profiles = await getCustomerProfiles(records.map((record) => record.uid));

  const staff = adminEmails();
  const customers: CustomerSummary[] = [];
  for (const record of records) {
    if (excluded(record, staff)) continue;
    const key = `uid:${record.uid}`;
    customers.push(toSummary(record, aggregates.get(key) ?? emptyAggregate(), profiles.get(record.uid)));
    aggregates.delete(key);
  }
  // Staff buyers, anonymous users and historical guest records expose order data only.
  for (const entry of aggregates.values()) customers.push(orderOnlySummary(entry));
  const orphanOrders: OrphanOrderGroup[] = [];

  customers.sort((a, b) => (b.lastOrderAt ?? b.createdAt ?? "").localeCompare(a.lastOrderAt ?? a.createdAt ?? ""));
  return { customers, orphanOrders, capped: false, ordersCapped };
}

export async function countCustomers(): Promise<number> {
  return (await listCustomers()).customers.length;
}

export async function getCustomer(uid: string) {
  if (uid.startsWith("order:")) {
    const id = uid.slice(6);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
    const collection = adminDb().collection(ORDERS_COLLECTION);
    const anchor = await collection.doc(id).get();
    if (!anchor.exists || anchor.get("archived")) return null;
    const owner = anchor.get("userId");
    const docs = owner ? (await collection.where("userId", "==", owner).get()).docs : [anchor];
    const aggregate = emptyAggregate();
    const orders = history(docs, aggregate);
    return { ...orderOnlySummary(aggregate), orders, providers: [], addresses: [], profileHistory: [] };
  }
  const auth = adminAuth();
  let record: UserRecord;
  try {
    record = await auth.getUser(uid);
  } catch {
    return null;
  }

  if (excluded(record, adminEmails())) return null;
  const db = adminDb();
  const [orderSnapshot, addressSnapshot, profileSnapshot, signInProfile] = await Promise.all([
    db.collection(ORDERS_COLLECTION).where("userId", "==", uid).get(),
    db.collection(USERS_COLLECTION).doc(uid).collection(ADDRESSES_SUBCOLLECTION).limit(20).get(),
    db.collection(USERS_COLLECTION).doc(uid).get(),
    getCustomerProfile(uid),
  ]);

  const aggregate = emptyAggregate();
  const orders = history(orderSnapshot.docs, aggregate);

  const profile = profileSnapshot.exists ? profileSnapshot.data() : undefined;

  return {
    ...toSummary(record, aggregate, signInProfile ?? undefined),
    contactPhone: typeof profile?.contactPhone === "string" ? profile.contactPhone : aggregate.deliveryPhone ?? null,
    // Which sign-in methods the account uses; no provider credentials.
    providers: record.providerData.map((provider) => provider.providerId),
    addresses: addressSnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    orders,
    profileHistory: (profile?.profileHistory as ProfileEvent[] | undefined) ?? [],
  };
}

function history(docs: FirebaseFirestore.DocumentSnapshot[], aggregate: OrderAggregate) {
  return docs
    .filter(doc => doc.get("archived") !== true)
    .map((doc) => doc.data() as StoredOrder)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .map((order) => {
      addOrder(aggregate, order, order.orderId);
      return {
        orderId: order.orderId,
        createdAt: order.createdAt,
        total: order.amounts?.total ?? 0,
        status: order.status === "paid" && order.paymentVerified !== true ? "pending" : order.status,
        fulfilment: visibleFulfilment(order),
      };
    });

}
