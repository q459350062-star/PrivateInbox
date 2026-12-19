const SESSION_SECONDS = 604800;
const MAX_LOGIN_BODY = 8192;
const MAX_WEBHOOK_BODY = 65536;

function json(data, status = 200, headers = {}) {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers: h });
}
function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function decode64url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  s += "=".repeat((4 - s.length % 4) % 4);
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
async function sign(keyText, message, hash = "SHA-256") {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(keyText),
    { name: "HMAC", hash }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}
function equal(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function maskPhoneNumber(value) {
  const phone = String(value ?? "");
  if (!phone) return "";
  return "••••" + phone.slice(-4);
}
function encryptionKey(env) {
  const hex = env.MESSAGE_ENCRYPTION_KEY_HEX;
  if (typeof hex !== "string" || !/^[a-f0-9]{64}$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/.{2}/g), byte => parseInt(byte, 16));
}
async function encryptMessage(plainText, env) {
  const raw = encryptionKey(env);
  if (!raw) throw new Error("Message encryption is not configured");
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(plainText)
  ));
  return "v1." + b64url(iv) + "." + b64url(encrypted);
}
async function decryptMessage(value, env) {
  const raw = encryptionKey(env);
  if (!raw || typeof value !== "string" || !value.startsWith("v1."))
    throw new Error("Encrypted message or key unavailable");
  const parts = value.split(".");
  if (parts.length !== 3) throw new Error("Invalid encrypted message");
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode64url(parts[1]) }, key, decode64url(parts[2])
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(plain);
}
function getCookies(request) {
  const out = {};
  for (const p of (request.headers.get("cookie") || "").split(";")) {
    const i = p.indexOf("=");
    if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return out;
}
async function sessionToken(csrf, sid, secret) {
  const payload = b64url(new TextEncoder().encode(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS, csrf, sid
  })));
  return payload + "." + b64url(await sign(secret, payload));
}
async function getSession(request, env) {
  const token = getCookies(request).inbox_session || "";
  const i = token.lastIndexOf(".");
  if (i < 1) return null;
  const part = token.slice(0, i);
  if (!equal(token.slice(i + 1), b64url(await sign(env.SESSION_SECRET, part)))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(decode64url(part)));
    if (!(data.exp > Date.now() / 1000) || typeof data.csrf !== "string" || typeof data.sid !== "string") return null;
    const active = await env.DB.prepare("SELECT sid FROM inbox_sessions WHERE sid=? AND expires_at>?").bind(data.sid, Math.floor(Date.now()/1000)).first();
    return active ? data : null;
  } catch { return null; }
}
async function auth(request, env, csrfRequired = false) {
  if (typeof env.SESSION_SECRET !== "string" || new TextEncoder().encode(env.SESSION_SECRET).length < 32)
    return json({ error: "Authentication is not configured" }, 503);
  const s = await getSession(request, env);
  if (!s) return json({ error: "Authentication required" }, 401);
  if (csrfRequired) {
    const c = getCookies(request).inbox_csrf || "";
    const h = request.headers.get("x-csrf-token") || "";
    if (!equal(c, h) || !equal(s.csrf, c)) return json({ error: "CSRF check failed" }, 403);
  }
  return null;
}
async function readBody(request, max, type) {
  const mediaType = (request.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== type)
    return { error: json({ error: "Unsupported content type" }, 415) };
  if (Number(request.headers.get("content-length") || 0) > max)
    return { error: json({ error: "Request body too large" }, 413) };
  const reader = request.body && request.body.getReader();
  if (!reader) return { text: "" };
  const chunks = [];
  let size = 0;
  while (true) {
    const r = await reader.read();
    if (r.done) break;
    size += r.value.byteLength;
    if (size > max) return { error: json({ error: "Request body too large" }, 413) };
    chunks.push(r.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }; }
  catch { return { error: json({ error: "Invalid UTF-8" }, 400) }; }
}
async function login(request, env) {
  if (typeof env.INBOX_PASSWORD !== "string" || env.INBOX_PASSWORD.length < 16 ||
      typeof env.SESSION_SECRET !== "string" || new TextEncoder().encode(env.SESSION_SECRET).length < 32)
    return json({ error: "Authentication is not configured" }, 503);
  const body = await readBody(request, MAX_LOGIN_BODY, "application/x-www-form-urlencoded");
  if (body.error) return body.error;
  const p = new URLSearchParams(body.text);
  if ([...p.keys()].length !== 1 || !p.has("password")) return json({ error: "Invalid login form" }, 400);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const current = await env.DB.prepare("SELECT attempts, window_start FROM login_limits WHERE ip=?").bind(ip).first();
  if (current && current.window_start >= Math.floor(Date.now()/1000)-900 && current.attempts >= 5)
    return json({ error: "Too many login attempts" }, 429);
  if (!equal(p.get("password") || "", env.INBOX_PASSWORD)) {
    await env.DB.prepare(
      "INSERT INTO login_limits (ip,window_start,attempts) VALUES (?,unixepoch(),1) " +
      "ON CONFLICT(ip) DO UPDATE SET attempts=CASE WHEN login_limits.window_start < unixepoch()-900 " +
      "THEN 1 ELSE login_limits.attempts+1 END, window_start=CASE WHEN login_limits.window_start < unixepoch()-900 " +
      "THEN unixepoch() ELSE login_limits.window_start END"
    ).bind(ip).run();
    await env.DB.prepare("DELETE FROM login_limits WHERE window_start < unixepoch()-86400").run();
    return json({ error: "Invalid password" }, 401);
  }
  await env.DB.prepare("DELETE FROM login_limits WHERE ip=?").bind(ip).run();
  await env.DB.prepare("DELETE FROM login_limits WHERE window_start < unixepoch()-86400").run();
  const csrf = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const sid = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await env.DB.prepare("INSERT INTO inbox_sessions (sid,expires_at) VALUES (?,?)").bind(sid, expiresAt).run();
  const token = await sessionToken(csrf, sid, env.SESSION_SECRET);
  const headers = new Headers();
  headers.append("Set-Cookie", "inbox_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + SESSION_SECONDS);
  headers.append("Set-Cookie", "inbox_csrf=" + csrf + "; Path=/; Secure; SameSite=Strict; Max-Age=" + SESSION_SECONDS);
  return json({ authenticated: true }, 200, headers);
}
async function verifySignalWire(request, env, form) {
  const signature = request.headers.get("x-signalwire-signature") || request.headers.get("x-twilio-signature") || "";
  if (!signature) return false;
  const entries = [...form.entries()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const data = entries.map(([k, v]) => k + v).join("");
  const digest = await sign(env.SIGNALWIRE_SIGNING_KEY, env.SIGNALWIRE_WEBHOOK_URL + data, "SHA-1");
  let binary = "";
  for (const b of digest) binary += String.fromCharCode(b);
  return equal(signature, btoa(binary));
}
async function webhook(request, env) {
  if (typeof env.SIGNALWIRE_SIGNING_KEY !== "string" || !env.SIGNALWIRE_SIGNING_KEY ||
      typeof env.SIGNALWIRE_WEBHOOK_URL !== "string" || !env.SIGNALWIRE_WEBHOOK_URL ||
      !encryptionKey(env))
    return json({ error: "Webhook or message encryption is not configured" }, 503);
  const body = await readBody(request, MAX_WEBHOOK_BODY, "application/x-www-form-urlencoded");
  if (body.error) return body.error;
  const form = new URLSearchParams(body.text);
  if (["MessageSid", "To", "From", "Body"].some(key => form.getAll(key).length !== 1))
    return json({ error: "Duplicate or missing message fields" }, 400);
  if (!await verifySignalWire(request, env, form)) return json({ error: "Invalid provider signature" }, 403);
  const id = (form.get("MessageSid") || "").trim();
  const to = (form.get("To") || "").trim();
  const from = (form.get("From") || "").trim();
  const text = form.get("Body") || "";
  if (!id || !to || !from || !text) return json({ error: "Missing message fields" }, 400);
  const number = await env.DB.prepare("SELECT phone_number FROM inbox_numbers WHERE phone_number=?").bind(to).first();
  if (!number) return json({ error: "Unregistered destination number" }, 403);
  const encryptedBody = await encryptMessage(text, env);
  await env.DB.prepare("INSERT INTO inbox_messages (provider_message_id,inbox_number,from_number,body) " +
    "VALUES (?,?,?,?) ON CONFLICT(provider_message_id) DO NOTHING").bind(id,to,from,encryptedBody).run();
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
}
async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "GET" && path === "/health") return json({ status: "ok" });
  if (request.method === "POST" && path === "/api/login") return login(request, env);
  if (request.method === "POST" && path === "/webhooks/signalwire") return webhook(request, env);
  if (request.method === "GET" && path === "/api/session") {
    const e = await auth(request, env); return e || json({ authenticated: true });
  }
  if (request.method === "GET" && path === "/api/numbers") {
    const e = await auth(request, env); if (e) return e;
    const r = await env.DB.prepare("SELECT phone_number,label,created_at FROM inbox_numbers ORDER BY created_at").all();
    return json(r.results.map(n => ({ ...n, phone_number: maskPhoneNumber(n.phone_number) })));
  }
  if (request.method === "GET" && path === "/api/diagnostics") {
    const e = await auth(request, env); if (e) return e;
    const r = await env.DB.prepare(
      "SELECT n.phone_number,n.label,COUNT(m.id) AS received_messages," +
      "MAX(m.received_at) AS last_successful_sms_at " +
      "FROM inbox_numbers n LEFT JOIN inbox_messages m ON m.inbox_number=n.phone_number " +
      "GROUP BY n.phone_number,n.label ORDER BY n.created_at"
    ).all();
    return json({
      checked_at: new Date().toISOString(),
      webhook_configured: Boolean(env.SIGNALWIRE_SIGNING_KEY && env.SIGNALWIRE_WEBHOOK_URL),
      numbers: r.results.map(n => ({
        ...n,
        phone_number: maskPhoneNumber(n.phone_number),
        inbound_sms_observed: Number(n.received_messages) > 0,
        sms_capability: Number(n.received_messages) > 0 ? "observed" : "unknown",
        provider_status: "unknown",
        number_type: "unknown",
        platform_eligibility: "unknown"
      }))
    });
  }
  if (request.method === "GET" && path === "/api/messages") {
    const e = await auth(request, env); if (e) return e;
    const n = Number(url.searchParams.get("limit") || 100);
    const limit = Math.max(1, Math.min(Number.isFinite(n) ? n : 100, 200));
    const before = Number(url.searchParams.get("before") || 0);
    const sql = "SELECT id,provider_message_id AS message_id,inbox_number AS 'to',from_number AS 'from',body,received_at FROM inbox_messages ";
    const stmt = before > 0
      ? env.DB.prepare(sql + "WHERE id < ? ORDER BY id DESC LIMIT ?").bind(before,limit)
      : env.DB.prepare(sql + "ORDER BY id DESC LIMIT ?").bind(limit);
    const r = await stmt.all();
    try {
      const messages = await Promise.all(r.results.map(async row => ({
        ...row,
        to: maskPhoneNumber(row.to),
        from: maskPhoneNumber(row.from),
        body: await decryptMessage(row.body, env)
      })));
      return json(messages);
    } catch {
      return json({ error: "Message decryption unavailable; legacy plaintext requires migration" }, 503);
    }
  }
  if (request.method === "POST" && path === "/api/logout") {
    const e = await auth(request, env, true); if (e) return e;
    const session = await getSession(request, env);
    if (session) await env.DB.prepare("DELETE FROM inbox_sessions WHERE sid=?").bind(session.sid).run();
    const h = new Headers();
    h.append("Set-Cookie", "inbox_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0");
    h.append("Set-Cookie", "inbox_csrf=; Path=/; Secure; SameSite=Strict; Max-Age=0");
    return json({ logged_out: true }, 200, h);
  }
  if (path.startsWith("/api/") || path.startsWith("/webhooks/")) return json({ error: "Not found" }, 404);
  return env.ASSETS.fetch(request);
}
export default {
  async fetch(request, env) {
    try {
      const response = await route(request, env);
      const h = new Headers(response.headers);
      h.set("X-Content-Type-Options", "nosniff");
      h.set("X-Frame-Options", "DENY");
      h.set("Referrer-Policy", "no-referrer");
      h.set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
      h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      if (new URL(request.url).pathname.startsWith("/api/")) {
        h.set("Cache-Control", "no-store"); h.set("Pragma", "no-cache");
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: h });
    } catch {
      return json({ error: "Internal server error" }, 500, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(env.DB.prepare("DELETE FROM inbox_messages WHERE received_at < datetime('now','-30 days')").run());
    ctx.waitUntil(env.DB.prepare("DELETE FROM login_limits WHERE window_start < unixepoch()-86400").run());
    ctx.waitUntil(env.DB.prepare("DELETE FROM inbox_sessions WHERE expires_at < unixepoch()").run());
  }
};
