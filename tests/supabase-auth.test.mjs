import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let apiProcess;
let apiUrl;
let authServer;
let temporaryDirectory;
const publishableKey = "test-publishable-key";
const adminToken = "test-admin-setup-secret";
const adminAccessToken = "test-admin-access-token-long-enough";
const unverifiedAccessToken = "test-unverified-access-token-long";
const adminEmail = "supabase-admin@example.test";
const adminSupabaseId = "11111111-1111-4111-8111-111111111111";

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  if (!server?.listening) return;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

before(async () => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), "inchat-supabase-auth-"));
  authServer = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url !== "/auth/v1/user" || request.headers.apikey !== publishableKey) {
      response.writeHead(401).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    if (token === adminAccessToken) {
      response.writeHead(200).end(JSON.stringify({
        id: adminSupabaseId,
        email: adminEmail,
        email_confirmed_at: new Date().toISOString(),
        user_metadata: { name: "Supabase Administrator" },
      }));
      return;
    }
    if (token === unverifiedAccessToken) {
      response.writeHead(200).end(JSON.stringify({
        id: "22222222-2222-4222-8222-222222222222",
        email: "unverified@example.test",
        email_confirmed_at: null,
        user_metadata: {},
      }));
      return;
    }
    response.writeHead(401).end(JSON.stringify({ error: "unauthorized" }));
  });
  const authUrl = await listen(authServer);
  const portServer = createServer();
  await new Promise((resolve, reject) => {
    portServer.once("error", reject);
    portServer.listen(0, "127.0.0.1", resolve);
  });
  const apiPort = portServer.address().port;
  await close(portServer);
  apiUrl = `http://127.0.0.1:${apiPort}`;

  apiProcess = spawn(process.execPath, ["server.mjs"], {
    cwd: process.cwd(),
    stdio: "ignore",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(apiPort),
      INCHAT_PORT: String(apiPort),
      INCHAT_DB_PATH: join(temporaryDirectory, "inchat.sqlite"),
      INCHAT_UPLOAD_DIR: join(temporaryDirectory, "uploads"),
      INCHAT_SUPABASE_URL: authUrl,
      INCHAT_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      INCHAT_ADMIN_EMAILS: adminEmail,
      INCHAT_ADMIN_SETUP_TOKEN: adminToken,
      INCHAT_ALLOWED_ORIGINS: "",
      INCHAT_COOKIE_SAME_SITE: "Lax",
      RESEND_API_KEY: "",
      INCHAT_EMAIL_FROM: "",
      INCHAT_PUBLIC_URL: "",
    },
  });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (apiProcess.exitCode !== null) throw new Error(`INChat API exited with code ${apiProcess.exitCode}.`);
    try {
      if ((await fetch(`${apiUrl}/api/health`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("INChat API did not start.");
});

after(async () => {
  if (apiProcess && apiProcess.exitCode === null && apiProcess.signalCode === null) {
    await new Promise((resolve) => {
      apiProcess.once("exit", resolve);
      apiProcess.kill();
    });
  }
  await close(authServer);
  if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("validates Supabase tokens, requires verified email, and issues a protected session", async () => {
  const legacyLogin = await fetch(`${apiUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail, password: "legacy-password" }),
  });
  assert.equal(legacyLogin.status, 410);

  const invalidSession = await fetch(`${apiUrl}/api/supabase/session`, {
    method: "POST",
    headers: { Authorization: "Bearer invalid-access-token-long-enough" },
  });
  assert.equal(invalidSession.status, 401);

  const unverifiedSession = await fetch(`${apiUrl}/api/supabase/session`, {
    method: "POST",
    headers: { Authorization: `Bearer ${unverifiedAccessToken}` },
  });
  assert.equal(unverifiedSession.status, 403);

  const invalidClaim = await fetch(`${apiUrl}/api/supabase/admin-claims`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail, adminSetupToken: "wrong-setup-token" }),
  });
  assert.equal(invalidClaim.status, 403);

  const claim = await fetch(`${apiUrl}/api/supabase/admin-claims`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail, adminSetupToken: adminToken }),
  });
  assert.equal(claim.status, 202);

  const login = await fetch(`${apiUrl}/api/supabase/session`, {
    method: "POST",
    headers: { Authorization: `Bearer ${adminAccessToken}` },
  });
  assert.equal(login.status, 200);
  const loginResult = await login.json();
  assert.equal(loginResult.user.email, adminEmail);
  assert.equal(loginResult.user.name, "Supabase Administrator");
  assert.equal(loginResult.user.isAdmin, true);
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie ?? "", /HttpOnly/i);
  assert.match(cookie ?? "", /Secure/i);

  const bootstrap = await fetch(`${apiUrl}/api/bootstrap?userId=${encodeURIComponent(loginResult.user.id)}`, {
    headers: { Cookie: cookie?.split(";")[0] ?? "" },
  });
  assert.equal(bootstrap.status, 200);
});
