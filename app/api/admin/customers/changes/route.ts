import { checkAdmin } from "../../../../../lib/admin";
import { adminDb } from "../../../../../lib/firebase-admin";
import { ORDERS_COLLECTION } from "../../../../../lib/orders";

export const dynamic = "force-dynamic";

// Hold a single authenticated request until the newest order changes. No customer
// data crosses this endpoint. A short timeout also releases disconnected clients.
export async function GET(request: Request) {
  if (!(await checkAdmin(request)).ok) return new Response(null, { status: 403 });
  const previous = new URL(request.url).searchParams.get("version");
  const query = adminDb().collection(ORDERS_COLLECTION).orderBy("updatedAt", "desc").limit(1);
  return new Promise<Response>((resolve) => {
    let unsubscribe = () => {};
    const finish = (response: Response) => {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", stop);
      unsubscribe();
      resolve(response);
    };
    const stop = () => finish(new Response(null, { status: 204 }));
    const timer = setTimeout(stop, 22000);
    request.signal.addEventListener("abort", stop, { once: true });
    unsubscribe = query.onSnapshot(snapshot => {
      const time = snapshot.docs[0]?.updateTime;
      const version = time ? `${time.seconds}-${time.nanoseconds}` : "empty";
      if (version !== previous) finish(Response.json({ version }));
    }, () => finish(new Response(null, { status: 503 })));
  });
}
