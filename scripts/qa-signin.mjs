/**
 * Shared throwaway-account sign-in for account-page QA scripts.
 *
 * Mints a Firebase custom token for a disposable user and exchanges it through
 * the app's own client SDK, so pages render from genuine auth state — nothing
 * is faked and no auth check is bypassed. Callers must call cleanup() in a
 * finally block; it deletes the Firestore document and the auth user.
 */
import { readFileSync } from "node:fs";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { evaluate, goto, sleep } from "./cdp.mjs";

export function loadEnv() {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[m[1]] ??= v;
  }
}

/**
 * @param {object} cdp connected page session
 * @param {string} base origin under test
 * @param {string} prefix uid/email prefix, so parallel scripts cannot collide
 */
export async function signInThrowaway(cdp, base, prefix = "qa") {
  loadEnv();
  if (!getApps().length) {
    initializeApp({ credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
    }) });
  }
  const auth = getAuth();
  const stamp = Date.now();
  const user = await auth.createUser({
    uid: `${prefix}-${stamp}`,
    displayName: "Priyanka Raghunathan",
    email: `${prefix}-${stamp}@example.invalid`,
    password: `Pw!${stamp}`,
  });
  const customToken = await auth.createCustomToken(user.uid);

  await goto(cdp, undefined, `${base}/`, { waitMs: 1800 });
  const result = await evaluate(cdp, undefined, `(async () => {
    const { initializeApp, getApps, getApp } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js');
    const { getAuth, signInWithCustomToken, setPersistence, browserLocalPersistence } =
      await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js');
    const app = getApps().length ? getApp() : initializeApp({
      apiKey: ${JSON.stringify(process.env.NEXT_PUBLIC_FIREBASE_API_KEY)},
      authDomain: ${JSON.stringify(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN)},
      projectId: ${JSON.stringify(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID)},
      appId: ${JSON.stringify(process.env.NEXT_PUBLIC_FIREBASE_APP_ID)},
    });
    const a = getAuth(app);
    await setPersistence(a, browserLocalPersistence);
    await signInWithCustomToken(a, ${JSON.stringify(customToken)});
    return 'signed-in';
  })()`);
  await sleep(1200);

  return {
    user,
    ok: result === "signed-in",
    async cleanup() {
      await getFirestore().recursiveDelete(getFirestore().collection("users").doc(user.uid)).catch(() => {});
      await auth.deleteUser(user.uid).catch(() => {});
    },
  };
}
