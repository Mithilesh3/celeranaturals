import { NextResponse } from "next/server";
import { checkAdmin, adminDenialMessage } from "../../../../lib/admin";
import { adminDb, isAdminConfigured } from "../../../../lib/firebase-admin";
import { NEWSLETTER_COLLECTION } from "../../../../lib/newsletter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;
const EXPORT_CAP = 5_000;

type SubscriberRow = { email: string; status: string; source: string; createdAt: string | null };

function toRow(data: FirebaseFirestore.DocumentData): SubscriberRow {
  const created = data.createdAt;
  return {
    email: String(data.email ?? ""),
    status: String(data.status ?? "subscribed"),
    source: String(data.source ?? ""),
    // Firestore Timestamp -> ISO, tolerating docs written before the field existed.
    createdAt: created && typeof created.toDate === "function" ? created.toDate().toISOString() : null,
  };
}

const csvCell = (value: string) => `"${value.replace(/^([\s]*[=+@-])/, "'$1").replace(/"/g, '""')}"`;

export async function GET(request: Request) {
  if (!isAdminConfigured()) return NextResponse.json({ error: "Server not configured." }, { status: 503 });
  const access = await checkAdmin(request);
  if (!access.ok) return NextResponse.json({ error: adminDenialMessage(access) }, { status: 403 });

  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  const status = url.searchParams.get("status");
  const search = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const cursor = url.searchParams.get("cursor");

  const collection = adminDb().collection(NEWSLETTER_COLLECTION);
  let query = collection.orderBy("createdAt", "desc");
  if (cursor) {
    if (cursor.includes("/") || cursor.length > 256) return NextResponse.json({ error: "Invalid cursor." }, { status: 400 });
    const anchor = await collection.doc(cursor).get();
    if (!anchor.exists || !anchor.get("createdAt")) return NextResponse.json({ error: "Refresh the list." }, { status: 400 });
    query = query.startAfter(anchor);
  }
  const limit = format === "csv" ? EXPORT_CAP : PAGE_SIZE;
  const matches: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  while (matches.length <= limit) {
    const page = await query.limit(100).get();
    for (const doc of page.docs) {
      const row = toRow(doc.data());
      if (status && status !== "all" && row.status !== status) continue;
      if (search && !row.email.toLowerCase().includes(search)) continue;
      matches.push(doc);
    }
    if (page.size < 100) break;
    query = query.startAfter(page.docs[page.size - 1]);
  }
  const docs = matches.slice(0, limit);
  const nextCursor = matches.length > limit ? docs[limit - 1].id : null;
  const rows = docs.map(doc => toRow(doc.data()));
  if (format === "csv") {
    const csv = [
      "email,status,source,subscribed_at",
      ...rows.map((r) => [r.email, r.status, r.source, r.createdAt ?? ""].map(csvCell).join(",")),
    ].join("\r\n");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="newsletter-subscribers.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return NextResponse.json({
    subscribers: rows,
    nextCursor,
  });
}
