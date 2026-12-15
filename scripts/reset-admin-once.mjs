import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { isDeepStrictEqual } from "node:util";
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const email = "admin@gmail.com";
const uid = "q8xUfvHJigUFCv3Xd8jI8VkjO1y2";
const projectId = "celeranaturals-12f1e";
const env = process.env;

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2 ||
      env.FIREBASE_AUTH_EMULATOR_HOST || env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== projectId ||
      (env.FIREBASE_PROJECT_ID || projectId) !== projectId ||
      !env.ADMIN_EMAILS?.split(",").some(entry => entry.trim().toLowerCase() === email)) {
    console.error("Expected an interactive terminal and the Celera admin configuration.");
    process.exitCode = 1;
    return;
  }
  const auth = getAuth(initializeApp({ projectId, credential: cert({
    projectId, clientEmail: env.FIREBASE_CLIENT_EMAIL,
    privateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
  }) }));
  const before = await auth.getUserByEmail(email);
  if (before.uid !== uid || before.disabled || !before.providerData.some(p => p.providerId === "password")) {
    throw new Error();
  }
  console.log("Reset " + email + " in " + projectId + ". Input is hidden. Ctrl+C cancels.");
  const reader = createInterface({
    input: process.stdin, terminal: true, historySize: 0,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
  });
  reader.on("SIGINT", () => { reader.close(); process.exit(1); });
  let password;
  try {
    while (true) {
      process.stdout.write("New password (at least 16 characters): ");
      password = await reader.question("");
      console.log();
      if (password.length < 16 || !password.trim()) {
        console.log("Please use at least 16 characters, including a non-space character.");
        continue;
      }
      process.stdout.write("Confirm new password: ");
      const confirmation = await reader.question("");
      console.log();
      if (password === confirmation) break;
      console.log("The entries did not match. Please enter both again.");
    }
  } finally {
    reader.close();
  }
  const current = await auth.getUser(uid);
  if (current.email !== email || current.disabled) throw new Error();
  const updated = await auth.updateUser(uid, { password });
  password = undefined;
  console.log("Firebase accepted the password change.");
  if (updated.uid !== uid || updated.email !== email ||
      !isDeepStrictEqual(current.customClaims, updated.customClaims)) {
    console.error("Account details changed. Review Firebase Authentication.");
    process.exitCode = 1;
    return;
  }
  console.log("UID, email and custom claims preserved. Sign in again at /admin.");
}

main().catch(error => {
  console.error("Reset could not be confirmed.", /^auth\/[a-z-]+$/.test(error?.code) ? error.code : "Check configuration and connectivity.");
  process.exitCode = 1;
});
