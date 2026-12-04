import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes, scryptSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { io } from "socket.io-client";

let serverProcess;
let serviceUrl;
let temporaryDirectory;
const hasBuiltFrontend = existsSync(join(process.cwd(), "dist", "index.html"));
const adminId = "test-admin-user";
const otherId = "test-other-user";

function encodedPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString("base64url")}.${scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("base64url")}`;
}

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

before(async () => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), "inchat-security-"));
  const port = await unusedPort();
  serviceUrl = `http://127.0.0.1:${port}`;
  const database = new DatabaseSync(join(temporaryDirectory, "inchat.sqlite"));
  database.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      password_hash TEXT,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )
  `);
  const createdAt = new Date().toISOString();
  const insertUser = database.prepare("INSERT INTO users (id, email, name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  insertUser.run(adminId, "admin@example.test", "Admin", encodedPassword("admin-secret-password"), 1, createdAt);
  insertUser.run(otherId, "other@example.test", "Other", encodedPassword("other-secret-password"), 0, createdAt);
  database.close();
  serverProcess = spawn(process.execPath, ["server.mjs"], {
    cwd: process.cwd(),
    stdio: "ignore",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      INCHAT_PORT: String(port),
      INCHAT_DB_PATH: join(temporaryDirectory, "inchat.sqlite"),
      INCHAT_UPLOAD_DIR: join(temporaryDirectory, "uploads"),
      INCHAT_ADMIN_EMAILS: "admin@example.test,unclaimed-admin@example.test",
      INCHAT_ADMIN_SETUP_TOKEN: "admin-setup-secret",
      INCHAT_ALLOWED_ORIGINS: "https://chat.example.vercel.app",
      INCHAT_COOKIE_SAME_SITE: "None",
      INCHAT_SUPABASE_URL: "",
      INCHAT_SUPABASE_PUBLISHABLE_KEY: "",
      RESEND_API_KEY: "",
      INCHAT_EMAIL_FROM: "",
      INCHAT_PUBLIC_URL: "",
    },
  });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (serverProcess.exitCode !== null) throw new Error(`INChat test server exited with code ${serverProcess.exitCode}.`);
    try {
      const response = await fetch(`${serviceUrl}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("INChat test server did not start.");
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null && serverProcess.signalCode === null) {
    await new Promise((resolve) => {
      serverProcess.once("exit", resolve);
      serverProcess.kill();
    });
  }
  if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("requires a password session and restricts user identity and global storage actions", async () => {
  const unauthenticated = await fetch(`${serviceUrl}/api/bootstrap?userId=arbitrary`);
  assert.equal(unauthenticated.status, 401);

  const login = async (name, email, password, setupToken = "") => {
    const response = await fetch(`${serviceUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password, adminSetupToken: setupToken }),
    });
    const result = await response.json();
    return { status: response.status, user: result.user, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "", setCookie: response.headers.get("set-cookie") ?? "", error: result.error };
  };

  const signupWithoutToken = await fetch(`${serviceUrl}/api/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Admin", email: "unclaimed-admin@example.test", password: "admin-secret-password" }),
  });
  assert.equal(signupWithoutToken.status, 403);
  const signupWithWrongToken = await fetch(`${serviceUrl}/api/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Admin", email: "unclaimed-admin@example.test", password: "admin-secret-password", adminSetupToken: "incorrect-setup-token" }),
  });
  assert.equal(signupWithWrongToken.status, 403);
  const signupWithSetupToken = await fetch(`${serviceUrl}/api/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Admin", email: "unclaimed-admin@example.test", password: "admin-secret-password", adminSetupToken: "admin-setup-secret" }),
  });
  assert.equal(signupWithSetupToken.status, 503);
  const signupWithoutMailConfig = await fetch(`${serviceUrl}/api/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: serviceUrl },
    body: JSON.stringify({ name: "New user", email: "new@example.test", password: "new-user-secret-password" }),
  });
  assert.equal(signupWithoutMailConfig.status, 503);
  const resetWithoutMailConfig = await fetch(`${serviceUrl}/api/password-reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.test" }),
  });
  assert.equal(resetWithoutMailConfig.status, 503);
  const throttleResponses = await Promise.all(Array.from({ length: 4 }, () => fetch(`${serviceUrl}/api/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Throttle", email: "throttle@example.test", password: "throttle-secret-password" }),
  })));
  assert.deepEqual(throttleResponses.map((response) => response.status), [503, 503, 503, 429]);
  const loginAccount = async (name, email, password, setupToken = "") => {
    const result = await login(name, email, password, setupToken);
    assert.equal(result.status, 200, result.error);
    assert.match(result.setCookie, /;\s*SameSite=None;/);
    assert.match(result.setCookie, /;\s*Secure(?:;|$)/);
    return { user: result.user, cookie: result.cookie, setCookie: result.setCookie };
  };

  const admin = await loginAccount("Admin", "admin@example.test", "admin-secret-password");
  assert.equal(admin.user.isAdmin, true);
  assert.match(admin.cookie, /^inchat_session=/);
  assert.match(admin.setCookie, /HttpOnly; SameSite=None; Max-Age=/);
  assert.match(admin.setCookie, /; Secure/);
  const incorrectPassword = await fetch(`${serviceUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Admin", email: "admin@example.test", password: "incorrect-password" }),
  });
  assert.equal(incorrectPassword.status, 401);
  const other = await loginAccount("Other", "other@example.test", "other-secret-password");
  assert.equal(other.user.isAdmin, false);

  const spoofedIdentity = await fetch(`${serviceUrl}/api/bootstrap?userId=${encodeURIComponent(other.user.id)}`, {
    headers: { Cookie: admin.cookie },
  });
  assert.equal(spoofedIdentity.status, 403);

  const personalData = await fetch(`${serviceUrl}/api/bootstrap?userId=${encodeURIComponent(other.user.id)}`, {
    headers: { Cookie: other.cookie },
  });
  assert.equal(personalData.status, 200);
  const personalBootstrap = await personalData.json();
  assert.equal(personalBootstrap.storage.users, 1);
  assert.equal(personalBootstrap.storage.databaseBytes, 0);

  const deniedClear = await fetch(`${serviceUrl}/api/storage`, {
    method: "DELETE",
    headers: { Cookie: other.cookie },
  });
  assert.equal(deniedClear.status, 403);

  const allowedClear = await fetch(`${serviceUrl}/api/storage`, {
    method: "DELETE",
    headers: { Cookie: admin.cookie },
  });
  assert.equal(allowedClear.status, 200);
  assert.equal((await allowedClear.json()).cleared, true);

  const signedOut = await fetch(`${serviceUrl}/api/logout`, {
    method: "POST",
    headers: { Cookie: admin.cookie },
  });
  assert.equal(signedOut.status, 200);
  const revokedSession = await fetch(`${serviceUrl}/api/bootstrap?userId=${encodeURIComponent(admin.user.id)}`, {
    headers: { Cookie: admin.cookie },
  });
  assert.equal(revokedSession.status, 401);
});

test("rejects requests from an unrelated browser origin", async () => {
  for (const origin of ["https://untrusted.example", "http://localhost:3001"]) {
    const response = await fetch(`${serviceUrl}/api/health`, { headers: { Origin: origin } });
    assert.equal(response.status, 403);
  }
});

test("refuses Supabase session exchange when the API provider is not configured", async () => {
  const response = await fetch(`${serviceUrl}/api/supabase/session`, {
    method: "POST",
    headers: { Authorization: "Bearer test-access-token-long-enough" },
  });
  assert.equal(response.status, 503);
});

test("allows a configured Vercel origin for credentialed API requests", async () => {
  const origin = "https://chat.example.vercel.app";
  const response = await fetch(`${serviceUrl}/api/health`, { headers: { Origin: origin } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");

  const preflight = await fetch(`${serviceUrl}/api/login`, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
  assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /authorization/i);
});

test("rejects wildcard origins in production configuration", () => {
  const configDirectory = mkdtempSync(join(tmpdir(), "inchat-origin-config-"));
  try {
    const result = spawnSync(process.execPath, ["server.mjs"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "production",
        INCHAT_DB_PATH: join(configDirectory, "inchat.sqlite"),
        INCHAT_UPLOAD_DIR: join(configDirectory, "uploads"),
        INCHAT_SUPABASE_URL: "",
        INCHAT_SUPABASE_PUBLISHABLE_KEY: "",
        INCHAT_ALLOWED_ORIGINS: "https://*.example.vercel.app",
      },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /without wildcards or paths/);
  } finally {
    rmSync(configDirectory, { recursive: true, force: true });
  }
});

test("verifies new accounts and resets passwords through mocked email delivery", async () => {
  const mailDirectory = mkdtempSync(join(tmpdir(), "inchat-mail-flow-"));
  const emailFile = join(mailDirectory, "emails.jsonl");
  const preloadFile = join(mailDirectory, "mock-resend.mjs");
  const mailPort = await unusedPort();
  const mailServiceUrl = `http://127.0.0.1:${mailPort}`;
  let mailServerOutput = "";
  writeFileSync(emailFile, "");
  writeFileSync(preloadFile, `
    import { appendFileSync } from "node:fs";
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (String(input) !== "https://api.resend.com/emails") return realFetch(input, init);
      if (new Headers(init?.headers).get("authorization") !== "Bearer test-resend-key") return new Response("", { status: 401 });
      appendFileSync(process.env.INCHAT_TEST_EMAIL_FILE, JSON.stringify(JSON.parse(init.body)) + "\\n");
      return new Response(JSON.stringify({ id: "mock-email" }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
  `);
  const mailServer = spawn(process.execPath, ["--import", pathToFileURL(preloadFile).href, "server.mjs"], {
    cwd: process.cwd(),
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(mailPort),
      INCHAT_PORT: String(mailPort),
      INCHAT_DB_PATH: join(mailDirectory, "inchat.sqlite"),
      INCHAT_UPLOAD_DIR: join(mailDirectory, "uploads"),
      INCHAT_ADMIN_EMAILS: "admin@example.test",
      INCHAT_ADMIN_SETUP_TOKEN: "admin-setup-secret",
      INCHAT_SUPABASE_URL: "",
      INCHAT_SUPABASE_PUBLISHABLE_KEY: "",
      RESEND_API_KEY: "test-resend-key",
      INCHAT_EMAIL_FROM: "INChat <no-reply@example.test>",
      INCHAT_PUBLIC_URL: "https://chat.example.test",
      INCHAT_TEST_EMAIL_FILE: emailFile,
    },
  });
  mailServer.stderr.setEncoding("utf8");
  mailServer.stderr.on("data", (chunk) => { mailServerOutput += chunk; });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (mailServer.exitCode !== null) throw new Error(`Mail-flow test server exited with code ${mailServer.exitCode}: ${mailServerOutput}`);
      try {
        const response = await fetch(`${mailServiceUrl}/api/health`);
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(ready, "mail-flow test server should start");
    const post = (path, body, origin = mailServiceUrl) => fetch(`${mailServiceUrl}/api/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(body),
    });
    const submittedSignup = await post("signup", { name: "Verified User", email: "verified@example.test", password: "verified-user-password" });
    assert.equal(submittedSignup.status, 202);
    const emailRequests = () => readFileSync(emailFile, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const verificationEmail = emailRequests()[0];
    const verificationLink = new URL(verificationEmail.text.match(/https:\/\/\S+/)[0]);
    assert.equal(verificationLink.origin, "https://chat.example.test");
    const verification = await post("verify-email", { token: verificationLink.searchParams.get("verify") });
    assert.equal(verification.status, 201);
    const verifiedUser = (await verification.json()).user;
    assert.equal(verifiedUser.email, "verified@example.test");
    const originalSession = verification.headers.get("set-cookie").split(";")[0];

    const resetRequested = await post("password-reset", { email: "verified@example.test" });
    assert.equal(resetRequested.status, 202);
    const resetEmail = emailRequests()[1];
    const resetLink = new URL(resetEmail.text.match(/https:\/\/\S+/)[0]);
    assert.equal(resetLink.origin, "https://chat.example.test");
    const unknownReset = await post("password-reset", { email: "unknown@example.test" });
    assert.equal(unknownReset.status, 202);
    assert.equal(emailRequests().length, 2);

    const resetConfirmed = await post("password-reset/confirm", {
      token: resetLink.searchParams.get("reset"),
      password: "replacement-user-password",
    });
    assert.equal(resetConfirmed.status, 200);
    const revokedSession = await fetch(`${mailServiceUrl}/api/bootstrap?userId=${verifiedUser.id}`, { headers: { Cookie: originalSession } });
    assert.equal(revokedSession.status, 401);
    const login = await post("login", { email: "verified@example.test", password: "replacement-user-password" });
    assert.equal(login.status, 200);

    const adminSignup = await post("signup", {
      name: "Admin",
      email: "admin@example.test",
      password: "admin-user-password",
      adminSetupToken: "admin-setup-secret",
    });
    assert.equal(adminSignup.status, 202);
    const adminEmail = emailRequests()[2];
    const adminVerificationLink = new URL(adminEmail.text.match(/https:\/\/\S+/)[0]);
    const adminVerification = await post("verify-email", { token: adminVerificationLink.searchParams.get("verify") });
    assert.equal(adminVerification.status, 201);
    assert.equal((await adminVerification.json()).user.isAdmin, true);

    const invalidVerifications = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await post("verify-email", { token: randomBytes(32).toString("base64url") });
      invalidVerifications.push(response.status);
    }
    assert.deepEqual(invalidVerifications, [...Array(10).fill(400), 429]);
    const invalidPasswordResets = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await post("password-reset/confirm", { token: randomBytes(32).toString("base64url"), password: "replacement-user-password" });
      invalidPasswordResets.push(response.status);
    }
    assert.deepEqual(invalidPasswordResets, [...Array(5).fill(400), 429]);
  } finally {
    if (mailServer.exitCode === null && mailServer.signalCode === null) {
      const exited = new Promise((resolve) => mailServer.once("exit", resolve));
      mailServer.kill();
      await exited;
    }
    rmSync(mailDirectory, { recursive: true, force: true });
  }
});

test("serves the built app and API from the same origin when a build is present", { skip: !hasBuiltFrontend }, async () => {
  const page = await fetch(serviceUrl);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const html = await page.text();
  assert.match(html, /<div id="root"><\/div>/);
  const assetPath = html.match(/src="([^"]+\.js)"/)?.[1];
  assert.ok(assetPath, "built app should reference a JavaScript bundle");
  const asset = await fetch(new URL(assetPath, serviceUrl));
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type"), /javascript/);
});

test("Socket.IO authenticates from the session cookie, not a query user ID", async () => {
  const login = async (name, email, password) => {
    const response = await fetch(`${serviceUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password }),
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    return { user: result.user, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  const admin = await login("Admin", "admin@example.test", "admin-secret-password");
  const other = await login("Other", "other@example.test", "other-secret-password");
  const connectRequest = await fetch(`${serviceUrl}/api/connection-requests`, {
    method: "POST",
    headers: { Cookie: admin.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ senderId: admin.user.id, recipientId: other.user.id }),
  });
  assert.equal(connectRequest.status, 201);
  const { id: requestId } = await connectRequest.json();
  const accepted = await fetch(`${serviceUrl}/api/connection-requests/${requestId}/accept`, {
    method: "POST",
    headers: { Cookie: other.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ userId: other.user.id }),
  });
  assert.equal(accepted.status, 200);

  const connectSocket = (options = {}) => new Promise((resolve, reject) => {
    const socket = io(serviceUrl, { transports: ["websocket"], forceNew: true, ...options });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
  const unauthenticatedSocket = io(serviceUrl, {
    transports: ["websocket"],
    forceNew: true,
    query: { userId: admin.user.id },
  });
  const socketError = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Unauthenticated Socket.IO request was accepted.")), 3000);
    unauthenticatedSocket.once("connect_error", (error) => {
      clearTimeout(timer);
      resolve(error);
    });
  });
  assert.match(socketError.message, /sign in/i);
  unauthenticatedSocket.close();

  const receiverSocket = await connectSocket({ extraHeaders: { Cookie: other.cookie, Origin: "https://chat.example.vercel.app" } });
  const senderSocket = await connectSocket({
    extraHeaders: { Cookie: admin.cookie, Origin: "https://chat.example.vercel.app" },
    query: { userId: other.user.id },
  });
  const typingEvent = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Authenticated typing event was not delivered.")), 3000);
    receiverSocket.once("chat:typing", (event) => {
      clearTimeout(timer);
      resolve(event);
    });
  });
  senderSocket.emit("chat:typing", { recipientId: other.user.id, typing: true });
  const event = await typingEvent;
  assert.equal(event.senderId, admin.user.id);
  senderSocket.close();
  receiverSocket.close();
});
