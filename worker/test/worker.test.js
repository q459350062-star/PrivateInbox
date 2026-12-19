import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../src/index.js";

function makeDb() {
  const state = { inserted: [], login: new Map(), sessions: new Map(), failSessionLookup: false, failSessionInsert: false };
  return {
    state,
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async first() {
          if (sql.includes("SELECT attempts, window_start")) {
            const v = state.login.get(values[0]);
            return v || null;
          }
          if (sql.includes("SELECT sid FROM inbox_sessions")) {
            if (state.failSessionLookup) throw new Error("D1 unavailable");
            const expiry = state.sessions.get(values[0]);
            return expiry && expiry > values[1] ? { sid: values[0] } : null;
          }
          if (sql.includes("SELECT phone_number FROM inbox_numbers")) {
            return values[0] === "+15551234567" ? { phone_number: values[0] } : null;
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM inbox_messages")) return { results: state.inserted.map((row, i) => ({
            id: i + 1, message_id: row[0], to: row[1], from: row[2], body: row[3],
            received_at: "2026-12-19 00:00:00"
          })) };
          if (sql.includes("FROM inbox_numbers")) return { results: [{ phone_number: "+15551234567", label: "Primary", created_at: "2026-12-01 00:00:00" }] };
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO login_limits")) {
            const old = state.login.get(values[0]);
            state.login.set(values[0], old ? { attempts: old.attempts + 1, window_start: old.window_start } : { attempts: 1, window_start: Math.floor(Date.now()/1000) });
          }
          if (sql.includes("DELETE FROM login_limits WHERE ip")) state.login.delete(values[0]);
          if (sql.includes("INSERT INTO inbox_sessions")) {
            if (state.failSessionInsert) throw new Error("D1 unavailable");
            state.sessions.set(values[0], values[1]);
          }
          if (sql.includes("DELETE FROM inbox_sessions WHERE sid")) state.sessions.delete(values[0]);
          if (sql.includes("INSERT INTO inbox_messages") && !state.inserted.some(row => row[0] === values[0])) state.inserted.push(values);
          return { success: true };
        }
      };
      return statement;
    }
  };
}

const env = () => ({
  DB: makeDb(),
  INBOX_PASSWORD: "correct-horse-battery-staple",
  SESSION_SECRET: "0123456789abcdef0123456789abcdef",
  SIGNALWIRE_SIGNING_KEY: "unit-test-signing-key",
  SIGNALWIRE_WEBHOOK_URL: "https://inbox.example.workers.dev/webhooks/signalwire",
  MESSAGE_ENCRYPTION_KEY_HEX: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  ASSETS: { fetch: async () => new Response("static asset") }
});

test("health endpoint is public", async () => {
  const response = await worker.fetch(new Request("https://inbox.example/health"), env());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("private APIs reject unauthenticated requests", async () => {
  const response = await worker.fetch(new Request("https://inbox.example/api/messages"), env());
  assert.equal(response.status, 401);
});

test("login issues session and CSRF cookies", async () => {
  const bindings = env();
  const request = new Request("https://inbox.example/api/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "192.0.2.10" },
    body: "password=correct-horse-battery-staple"
  });
  const response = await worker.fetch(request, bindings);
  assert.equal(response.status, 200);
  const cookies = response.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.match(cookies[0], /HttpOnly/);
  assert.match(cookies[1], /inbox_csrf=/);
});

test("webhook rejects invalid signatures", async () => {
  const bindings = env();
  const body = new URLSearchParams({
    MessageSid: "SM-test-1", To: "+15551234567", From: "+15557654321", Body: "Code 123456"
  }).toString();
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": "wrong" },
    body
  }), bindings);
  assert.equal(response.status, 403);
  assert.equal(bindings.DB.state.inserted.length, 0);
});

test("webhook validates provider signature and stores registered number", async () => {
  const bindings = env();
  const params = new URLSearchParams({
    MessageSid: "SM-test-2", To: "+15551234567", From: "+15557654321", Body: "Code 654321"
  });
  const sorted = [...params.entries()].sort((a,b) => a[0].localeCompare(b[0])).map(([k,v]) => k+v).join("");
  const signature = createHmac("sha1", bindings.SIGNALWIRE_SIGNING_KEY)
    .update(bindings.SIGNALWIRE_WEBHOOK_URL + sorted).digest("base64");
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": signature },
    body: params.toString()
  }), bindings);
  assert.equal(response.status, 200);
  assert.equal(bindings.DB.state.inserted.length, 1);
  assert.equal(bindings.DB.state.inserted[0][0], "SM-test-2");
  assert.match(bindings.DB.state.inserted[0][3], /^v1\./);
  assert.equal(bindings.DB.state.inserted[0][3].includes("654321"), false);
});

test("number and message APIs mask full phone numbers", async () => {
  const bindings = env();
  const login = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  const cookies = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const numbers = await worker.fetch(new Request("https://inbox.example/api/numbers", { headers: { cookie: cookies } }), bindings);
  assert.equal(numbers.status, 200);
  assert.equal((await numbers.json())[0].phone_number, "••••4567");
  const diagnostics = await worker.fetch(new Request("https://inbox.example/api/diagnostics", { headers: { cookie: cookies } }), bindings);
  assert.equal((await diagnostics.json()).numbers[0].phone_number, "••••4567");
});

test("messages are encrypted at rest and decrypted only through authenticated API", async () => {
  const bindings = env();
  const login = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  const cookies = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const params = new URLSearchParams({
    MessageSid: "SM-encrypted", To: "+15551234567", From: "+15557654321", Body: "Your code is 918273"
  });
  const entries = [...params.entries()].sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const signature = createHmac("sha1", bindings.SIGNALWIRE_SIGNING_KEY)
    .update(bindings.SIGNALWIRE_WEBHOOK_URL + entries.map(([k,v]) => k+v).join("")).digest("base64");
  const hook = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": signature },
    body: params.toString()
  }), bindings);
  assert.equal(hook.status, 200);
  const stored = bindings.DB.state.inserted[0][3];
  assert.match(stored, /^v1\./);
  assert.equal(stored.includes("918273"), false);
  const inbox = await worker.fetch(new Request("https://inbox.example/api/messages", { headers: { cookie: cookies } }), bindings);
  assert.equal(inbox.status, 200);
  const displayed = (await inbox.json())[0];
  assert.equal(displayed.body, "Your code is 918273");
  assert.equal(displayed.to, "••••4567");
  assert.equal(displayed.from, "••••4321");
});

test("webhook fails closed without a message encryption key", async () => {
  const bindings = env();
  bindings.MESSAGE_ENCRYPTION_KEY_HEX = "";
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "MessageSid=x&To=%2B15551234567&From=%2B15557654321&Body=code"
  }), bindings);
  assert.equal(response.status, 503);
  assert.equal(bindings.DB.state.inserted.length, 0);
});

test("repeated form fields are included in signature in original duplicate order", async () => {
  const bindings = env();
  const body = "MessageSid=SM-repeat&To=%2B15551234567&From=%2B15557654321&Body=first&Extra=first&Extra=second";
  const form = new URLSearchParams(body);
  const entries = [...form.entries()].sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const signature = createHmac("sha1", bindings.SIGNALWIRE_SIGNING_KEY)
    .update(bindings.SIGNALWIRE_WEBHOOK_URL + entries.map(([k,v]) => k+v).join("")).digest("base64");
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": signature },
    body
  }), bindings);
  assert.equal(response.status, 200);
  assert.equal(bindings.DB.state.inserted.length, 1);
  assert.match(bindings.DB.state.inserted[0][3], /^v1\./);
  assert.notEqual(bindings.DB.state.inserted[0][3], "first");
});

test("replayed MessageSid does not create a second stored message", async () => {
  const bindings = env();
  const params = new URLSearchParams({
    MessageSid: "SM-replay", To: "+15551234567", From: "+15557654321", Body: "Code 777888"
  });
  const entries = [...params.entries()].sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const signature = createHmac("sha1", bindings.SIGNALWIRE_SIGNING_KEY)
    .update(bindings.SIGNALWIRE_WEBHOOK_URL + entries.map(([k,v]) => k+v).join("")).digest("base64");
  const makeRequest = () => new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": signature },
    body: params.toString()
  });
  assert.equal((await worker.fetch(makeRequest(), bindings)).status, 200);
  assert.equal((await worker.fetch(makeRequest(), bindings)).status, 200);
  assert.equal(bindings.DB.state.inserted.length, 1);
});


test("login rate limit blocks the sixth failed attempt in the same window", async () => {
  const bindings = env();
  const attempt = () => worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "192.0.2.55" },
    body: "password=wrong"
  }), bindings);
  for (let i = 0; i < 5; i++) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});

test("login rejects unsupported content types and oversized bodies", async () => {
  const bindings = env();
  const wrongType = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}"
  }), bindings);
  assert.equal(wrongType.status, 415);
  const oversized = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": "9000" },
    body: "password=x"
  }), bindings);
  assert.equal(oversized.status, 413);
});

test("responses include baseline browser security headers", async () => {
  const response = await worker.fetch(new Request("https://inbox.example/health"), env());
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
});

test("diagnostics API requires an authenticated session", async () => {
  const response = await worker.fetch(new Request("https://inbox.example/api/diagnostics"), env());
  assert.equal(response.status, 401);
});

test("webhook rejects missing message fields after signature validation", async () => {
  const bindings = env();
  const params = new URLSearchParams({ MessageSid: "SM-missing", To: "+15551234567", From: "+15557654321" });
  const entries = [...params.entries()].sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const signature = createHmac("sha1", bindings.SIGNALWIRE_SIGNING_KEY)
    .update(bindings.SIGNALWIRE_WEBHOOK_URL + entries.map(([k,v]) => k+v).join("")).digest("base64");
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": signature },
    body: params.toString()
  }), bindings);
  assert.equal(response.status, 400);
  assert.equal(bindings.DB.state.inserted.length, 0);
});

test("webhook rejects a signed message for an unregistered number", async () => {
  const bindings = env();
  const params = new URLSearchParams({
    MessageSid: "SM-unregistered", To: "+15550000000", From: "+15557654321", Body: "Test"
  });
  const entries = [...params.entries()].sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const signature = createHmac("sha1", bindings.SIGNALWIRE_SIGNING_KEY)
    .update(bindings.SIGNALWIRE_WEBHOOK_URL + entries.map(([k,v]) => k+v).join("")).digest("base64");
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": signature },
    body: params.toString()
  }), bindings);
  assert.equal(response.status, 403);
  assert.equal(bindings.DB.state.inserted.length, 0);
});


test("webhook rejects duplicate required fields", async () => {
  const bindings = env();
  const body = "MessageSid=SM-dup&To=%2B15551234567&From=%2B15557654321&Body=first&Body=second";
  const form = new URLSearchParams(body);
  const entries = [...form.entries()].sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const signature = createHmac("sha1", bindings.SIGNALWIRE_SIGNING_KEY)
    .update(bindings.SIGNALWIRE_WEBHOOK_URL + entries.map(([k,v]) => k+v).join("")).digest("base64");
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-signalwire-signature": signature },
    body
  }), bindings);
  assert.equal(response.status, 400);
  assert.equal(bindings.DB.state.inserted.length, 0);
});

test("login fails closed when authentication secrets are missing", async () => {
  const bindings = env();
  bindings.SESSION_SECRET = "";
  const response = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  assert.equal(response.status, 503);
});

test("webhook fails closed when signing configuration is missing", async () => {
  const bindings = env();
  bindings.SIGNALWIRE_SIGNING_KEY = "";
  const response = await worker.fetch(new Request(bindings.SIGNALWIRE_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "MessageSid=SM-x"
  }), bindings);
  assert.equal(response.status, 503);
});


test("login rejects lookalike form content types", async () => {
  const response = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded-evil" },
    body: "password=wrong"
  }), env());
  assert.equal(response.status, 415);
});


test("authenticated diagnostics reports configuration without claiming number eligibility", async () => {
  const bindings = env();
  const login = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "192.0.2.77" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  const cookies = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const response = await worker.fetch(new Request("https://inbox.example/api/diagnostics", {
    headers: { cookie: cookies }
  }), bindings);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.webhook_configured, true);
  assert.equal(result.numbers.length, 1);
  assert.equal(result.numbers[0].phone_number, "••••4567");
  assert.equal(result.numbers[0].platform_eligibility, "unknown");
});


test("logout revokes the server-side session immediately", async () => {
  const bindings = env();
  const login = await worker.fetch(new Request("https://inbox.example/api/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=correct-horse-battery-staple" }), bindings);
  const cookies = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  assert.equal(bindings.DB.state.sessions.size, 1);
  const csrf = cookies.split("; ").find(x => x.startsWith("inbox_csrf=")).split("=")[1];
  const logout = await worker.fetch(new Request("https://inbox.example/api/logout", { method: "POST", headers: { cookie: cookies, "x-csrf-token": csrf } }), bindings);
  assert.equal(logout.status, 200);
  assert.equal(bindings.DB.state.sessions.size, 0);
  const replay = await worker.fetch(new Request("https://inbox.example/api/messages", { headers: { cookie: cookies } }), bindings);
  assert.equal(replay.status, 401);
});


test("expired server-side session is rejected even if its cookie is still valid", async () => {
  const bindings = env();
  const login = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  const cookies = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const sid = [...bindings.DB.state.sessions.keys()][0];
  bindings.DB.state.sessions.set(sid, Math.floor(Date.now() / 1000) - 1);
  const response = await worker.fetch(new Request("https://inbox.example/api/messages", {
    headers: { cookie: cookies }
  }), bindings);
  assert.equal(response.status, 401);
});

test("session lookup database failure fails closed", async () => {
  const bindings = env();
  const login = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  const cookies = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  bindings.DB.state.failSessionLookup = true;
  const response = await worker.fetch(new Request("https://inbox.example/api/messages", {
    headers: { cookie: cookies }
  }), bindings);
  assert.equal(response.status, 401);
});

test("logout rejects an invalid CSRF token and preserves the active session", async () => {
  const bindings = env();
  const login = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  const cookies = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const response = await worker.fetch(new Request("https://inbox.example/api/logout", {
    method: "POST", headers: { cookie: cookies, "x-csrf-token": "invalid" }
  }), bindings);
  assert.equal(response.status, 403);
  assert.equal(bindings.DB.state.sessions.size, 1);
});

test("login does not issue cookies when session persistence fails", async () => {
  const bindings = env();
  bindings.DB.state.failSessionInsert = true;
  const response = await worker.fetch(new Request("https://inbox.example/api/login", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "password=correct-horse-battery-staple"
  }), bindings);
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("set-cookie"), null);
});
