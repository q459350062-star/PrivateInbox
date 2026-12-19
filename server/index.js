import "dotenv/config";
import express from "express";
import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

const PORT = Number(process.env.PORT || 3000);
const PASSWORD = process.env.INBOX_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const MESSAGE_KEY = SESSION_SECRET ? Buffer.from(crypto.hkdfSync("sha256", Buffer.from(SESSION_SECRET), Buffer.alloc(0), Buffer.from("PrivateInbox message encryption v1"), 32)) : null;
const SID = process.env.TWILIO_ACCOUNT_SID || "";
const TOKEN = process.env.TWILIO_AUTH_TOKEN || "";
const FROM = process.env.TWILIO_FROM_NUMBER || "";
const WEBHOOK_URL = process.env.TWILIO_WEBHOOK_URL || "";
const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, "..", "data", "privateinbox.sqlite");
const loginAttempts = new Map();
const sendAttempts = new Map();

if (PASSWORD.length < 12) throw new Error("INBOX_PASSWORD must be at least 12 characters.");
if (SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters.");
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    provider_sid TEXT UNIQUE,
    from_number TEXT NOT NULL,
    to_number TEXT NOT NULL,
    body TEXT NOT NULL,
    direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
`);

function encryptMessage(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", MESSAGE_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(".");
}
function decryptMessage(value) {
  if (!value.startsWith("v1.")) return value;
  const [, ivText, tagText, dataText] = value.split(".");
  const decipher = crypto.createDecipheriv("aes-256-gcm", MESSAGE_KEY, Buffer.from(ivText, "base64"));
  decipher.setAuthTag(Buffer.from(tagText, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataText, "base64")), decipher.final()]).toString("utf8");
}
function readSessionToken(req) {
  return (req.headers.cookie || "").split(";").map(v => v.trim()).find(v => v.startsWith("pi_session="))?.slice(11) || "";
}
function hashSession(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
function makeSession() {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)").run(hashSession(token), Date.now() + 7 * 24 * 60 * 60 * 1000);
  return token;
}
function validSession(req) {
  const token = readSessionToken(req);
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const row = db.prepare("SELECT expires_at FROM sessions WHERE token_hash = ?").get(hashSession(token));
  if (!row) return false;
  if (row.expires_at <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashSession(token));
    return false;
  }
  return true;
}
function requireAuth(req, res, next) {
  if (!validSession(req)) return res.status(401).json({ error: "Please sign in again." });
  next();
}
function requireSameSiteAction(req, res, next) {
  if (req.get("X-PrivateInbox-Request") !== "1") return res.status(403).json({ error: "Request rejected." });
  next();
}
function twilioConfigured() {
  return Boolean(SID && TOKEN && FROM);
}
function twilioSignatureValid(req) {
  if (!TOKEN || !WEBHOOK_URL) return false;
  const supplied = req.get("X-Twilio-Signature") || "";
  const params = req.body || {};
  const suffix = Object.keys(params).sort().map(key => key + String(params[key])).join("");
  const expected = crypto.createHmac("sha1", TOKEN).update(WEBHOOK_URL + suffix).digest("base64");
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function normalizePhone(value) {
  return typeof value === "string" && /^\+[1-9]\d{7,14}$/.test(value);
}

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (req.path.startsWith("/api/") || req.path.startsWith("/webhooks/")) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
});

app.use("/api", express.json({ limit: "20kb", type: "application/json" }));
app.use("/webhooks/twilio/sms", express.urlencoded({ extended: false, limit: "20kb" }));

app.post("/api/login", requireSameSiteAction, (req, res) => {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const bucket = loginAttempts.get(ip) || { count: 0, resetAt: now + 900000 };
  if (now >= bucket.resetAt) { bucket.count = 0; bucket.resetAt = now + 900000; }
  if (bucket.count >= 10) return res.status(429).json({ error: "Too many attempts. Try again later." });
  const supplied = typeof req.body?.password === "string" ? req.body.password : "";
  const a = Buffer.from(supplied);
  const b = Buffer.from(PASSWORD);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) {
    bucket.count += 1;
    loginAttempts.set(ip, bucket);
    return res.status(401).json({ error: "Incorrect password." });
  }
  loginAttempts.delete(ip);
  res.cookie("pi_session", makeSession(), {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "strict", path: "/", maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  res.json({ authenticated: true, phoneNumber: FROM || null, providerConfigured: twilioConfigured() });
});

app.get("/api/me", (req, res) => {
  res.json({ authenticated: validSession(req), phoneNumber: FROM || null, providerConfigured: twilioConfigured() });
});
app.post("/api/logout", requireSameSiteAction, (req, res) => {
  const token = readSessionToken(req);
  if (/^[a-f0-9]{64}$/.test(token)) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashSession(token));
  res.clearCookie("pi_session", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/" });
  res.json({ ok: true });
});
app.get("/api/messages", requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT id, provider_sid AS providerSid, from_number AS fromNumber,
    to_number AS toNumber, body, direction, status, created_at AS createdAt
    FROM messages ORDER BY created_at DESC LIMIT 300`).all();
  res.json({ messages: rows.map(row => ({ ...row, body: decryptMessage(row.body) })) });
});
app.post("/api/send", requireAuth, requireSameSiteAction, async (req, res) => {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const bucket = sendAttempts.get(ip) || { count: 0, resetAt: now + 60000 };
  if (now >= bucket.resetAt) { bucket.count = 0; bucket.resetAt = now + 60000; }
  if (bucket.count >= 5) return res.status(429).json({ error: "Please wait before sending more messages." });
  if (!twilioConfigured()) return res.status(503).json({ error: "SMS provider is not configured yet." });
  const to = String(req.body?.to || "");
  const body = String(req.body?.body || "");
  if (!normalizePhone(to)) return res.status(400).json({ error: "Recipient must be an E.164 phone number." });
  if (!body.trim() || body.length > 1500) return res.status(400).json({ error: "Message must contain 1–1500 characters." });
  bucket.count += 1;
  sendAttempts.set(ip, bucket);
  try {
    const form = new URLSearchParams({ To: to, From: FROM, Body: body });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(SID + ":" + TOKEN).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok) return res.status(502).json({ error: "SMS provider rejected the message." });
    const now = new Date().toISOString();
    db.prepare(`INSERT OR IGNORE INTO messages
      (id, provider_sid, from_number, to_number, body, direction, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'outbound', ?, ?)`)
      .run(data.sid || crypto.randomUUID(), data.sid || null, FROM, to, encryptMessage(body), data.status || "queued", now);
    res.json({ ok: true });
  } catch {
    res.status(502).json({ error: "Could not reach the SMS provider." });
  }
});

app.post("/webhooks/twilio/sms", (req, res) => {
  if (!twilioSignatureValid(req)) return res.status(403).send("Invalid signature");
  const from = String(req.body?.From || "");
  const to = String(req.body?.To || "");
  const body = String(req.body?.Body || "");
  const sid = String(req.body?.MessageSid || req.body?.SmsSid || "");
  if (!normalizePhone(from) || !normalizePhone(to) || !sid || body.length > 5000) return res.status(400).send("Invalid message");
  db.prepare(`INSERT OR IGNORE INTO messages
    (id, provider_sid, from_number, to_number, body, direction, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'inbound', 'received', ?)`)
    .run(sid, sid, from, to, encryptMessage(body), new Date().toISOString());
  res.type("text/xml").send("<Response></Response>");
});

const dist = path.join(__dirname, "..", "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get("*", (req, res) => res.sendFile(path.join(dist, "index.html")));
}
app.listen(PORT, "0.0.0.0", () => {
  console.log(`PrivateInbox listening on ${PORT}`);
});
