import type { UserRecord } from "firebase-admin/auth";
import { adminAuth, adminDb } from "./firebase-admin";
import { visibleFulfilment } from "./orders";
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
  paidOrderCount: number;
  pendingCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
};

const emptyAggregate = (): OrderAggregate => ({ pendingCount: 0, orderCount: 0, paidOrderCount: 0, totalSpent: 0, lastOrderAt: null });

/** Groups every order by its userId. The uid on an order is server-set at creation. */
export async function aggregateOrdersByUser(): Promise<{ map: Map<string, OrderAggregate>; capped: boolean }> {
  const snapshot = await adminDb()
    .collection(ORDERS_COLLECTION)
    .select("userId", "createdAt", "status", "paymentVerified", "amounts.total", "archived", "fulfilment", "paymentMethod")
    .stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;

  const map = new Map<string, OrderAggregate>();
  for await (const doc of snapshot) {
    const order = doc.data() as StoredOrder;
    if (doc.get("archived") === true || !order.userId) continue;
    const entry = map.get(order.userId) ?? emptyAggregate();
    entry.orderCount += 1;
    if (awaiting(order)) entry.pendingCount++;
    // Only verified-paid orders contribute to money figures.
    if (order.status === "paid" && order.paymentVerified === true) {
      entry.paidOrderCount += 1;
      entry.totalSpent += order.amounts?.total ?? 0;
    }
    if (!entry.lastOrderAt || order.createdAt > entry.lastOrderAt) entry.lastOrderAt = order.createdAt;
    map.set(order.userId, entry);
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
    name: record.displayName?.trim() || null,
    phone: record.phoneNumber ?? null,
    contactPhone: profile?.contactPhone ?? null,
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

function excluded(record: UserRecord, staff: Set<string>) {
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
  const seen = new Set<string>();
  const customers: CustomerSummary[] = [];
  for (const record of records) {
    seen.add(record.uid);
    // Staff logins are not customers and are left out of the directory.
    if (excluded(record, staff)) continue;
    customers.push(toSummary(record, aggregates.get(record.uid) ?? emptyAggregate(), profiles.get(record.uid)));
  }

  // Orders whose owning account no longer exists. Never merged into a live
  // customer: ownership cannot be re-verified, so they stay separate.
  const orphanOrders: OrphanOrderGroup[] = [];
  for (const [userId, aggregate] of aggregates) {
    if (seen.has(userId)) continue;
    orphanOrders.push({
      userId,
      orderCount: aggregate.orderCount,
      totalSpent: aggregate.totalSpent,
      lastOrderAt: aggregate.lastOrderAt,
    });
  }

  customers.sort((a, b) => (b.lastOrderAt ?? b.createdAt ?? "").localeCompare(a.lastOrderAt ?? a.createdAt ?? ""));
  return { customers, orphanOrders, capped: false, ordersCapped };
}

export async function countCustomers(): Promise<number> {
  const auth = adminAuth();
  const staff = adminEmails();
  let count = 0;
  let pageToken: string | undefined;

  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const record of page.users) {
      if (excluded(record, staff)) continue;
      count += 1;
    }

    pageToken = page.pageToken;
  } while (pageToken);
  return count;
}

export async function getCustomer(uid: string) {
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
  const orders = orderSnapshot.docs
    .filter(doc => doc.get("archived") !== true)
    .map((doc) => doc.data() as StoredOrder)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .map((order) => {
      aggregate.orderCount += 1;
      if (awaiting(order)) aggregate.pendingCount++;
      if (order.status === "paid" && order.paymentVerified === true) {
        aggregate.paidOrderCount += 1;
        aggregate.totalSpent += order.amounts?.total ?? 0;
      }
      if (!aggregate.lastOrderAt || order.createdAt > aggregate.lastOrderAt) aggregate.lastOrderAt = order.createdAt;
      return {
        orderId: order.orderId,
        createdAt: order.createdAt,
        total: order.amounts?.total ?? 0,
        status: order.status === "paid" && order.paymentVerified !== true ? "pending" : order.status,
        fulfilment: visibleFulfilment(order),
      };
    });

  const profile = profileSnapshot.exists ? profileSnapshot.data() : undefined;

  return {
    ...toSummary(record, aggregate, signInProfile ?? undefined),
    contactPhone: typeof profile?.contactPhone === "string" ? profile.contactPhone : null,
    // Which sign-in methods the account uses; no provider credentials.
    providers: record.providerData.map((provider) => provider.providerId),
    addresses: addressSnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    orders,
    profileHistory: (profile?.profileHistory as ProfileEvent[] | undefined) ?? [],
  };
}
