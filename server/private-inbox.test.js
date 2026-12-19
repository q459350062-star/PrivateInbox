import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

test("private inbox login, access control, and logout revocation", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "privateinbox-test-"));
  const port = await freePort();
  const password = "test-password-with-more-than-12";
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "test",
      INBOX_PASSWORD: password,
      SESSION_SECRET: "test-session-secret-that-is-long-enough-for-hkdf",
      DATABASE_PATH: path.join(directory, "test.sqlite"),
      TWILIO_ACCOUNT_SID: "",
      TWILIO_AUTH_TOKEN: "",
      TWILIO_FROM_NUMBER: "",
      TWILIO_WEBHOOK_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });

  const base = "http://127.0.0.1:" + port;
  try {
    let ready = false;
    for (let i = 0; i < 100; i += 1) {
      try {
        const response = await fetch(base + "/api/me");
        if (response.ok) { ready = true; break; }
      } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(ready, true, "server should start; output: " + output);

    const denied = await fetch(base + "/api/messages");
    assert.equal(denied.status, 401);

    const wrong = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PrivateInbox-Request": "1" },
      body: JSON.stringify({ password: "incorrect-password" }),
    });
    assert.equal(wrong.status, 401);

    const login = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PrivateInbox-Request": "1" },
      body: JSON.stringify({ password }),
    });
    assert.equal(login.status, 200);
    const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
    assert.match(cookie, /^pi_session=[a-f0-9]{64}$/);

    const inbox = await fetch(base + "/api/messages", { headers: { Cookie: cookie } });
    assert.equal(inbox.status, 200);
    assert.deepEqual((await inbox.json()).messages, []);

    const webhookWithoutSignature = await fetch(base + "/webhooks/twilio/sms", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: "+17605550123", To: "+17602271828", Body: "test", MessageSid: "SM-test" }),
    });
    assert.equal(webhookWithoutSignature.status, 403);

    const missingApi = await fetch(base + "/api/not-a-route");
    assert.equal(missingApi.status, 404);

    const unavailable = await fetch(base + "/api/send", {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", "X-PrivateInbox-Request": "1" },
      body: JSON.stringify({ to: "+17602271828", body: "test" }),
    });
    assert.equal(unavailable.status, 503);

    const logout = await fetch(base + "/api/logout", {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", "X-PrivateInbox-Request": "1" },
      body: "{}",
    });
    assert.equal(logout.status, 200);

    const revoked = await fetch(base + "/api/messages", { headers: { Cookie: cookie } });
    assert.equal(revoked.status, 401);
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", resolve);
      setTimeout(resolve, 2000);
    });
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
