import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

type Message = {
  id: string;
  providerSid: string | null;
  fromNumber: string;
  toNumber: string;
  body: string;
  direction: "inbound" | "outbound";
  status: string;
  createdAt: string;
};

type Session = { authenticated: boolean; phoneNumber?: string | null; providerConfigured?: boolean };

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  headers.set("X-PrivateInbox-Request", "1");
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Request failed");
  return payload as T;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [password, setPassword] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [to, setTo] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const result = await api<{ messages: Message[] }>("/api/messages");
    setMessages(result.messages);
  }, []);

  useEffect(() => {
    let active = true;
    api<Session>("/api/me")
      .then(async (value) => {
        if (!active) return;
        setSession(value);
        if (value.authenticated) await refresh();
      })
      .catch(() => active && setSession({ authenticated: false }));
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!session?.authenticated) return;
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [session, refresh]);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const value = await api<Session>("/api/login", {
        method: "POST", body: JSON.stringify({ password }),
      });
      setSession(value); setPassword("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally { setBusy(false); }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!to.trim() || !body.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api("/api/send", {
        method: "POST", body: JSON.stringify({ to: to.trim(), body: body.trim() }),
      });
      setBody(""); setNotice("Message sent."); await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Send failed");
    } finally { setBusy(false); }
  }

  async function signOut() {
    await api("/api/logout", { method: "POST", body: "{}" }).catch(() => undefined);
    setSession({ authenticated: false }); setMessages([]);
  }

  if (session === null) return <main className="shell"><div className="loading">PrivateInbox</div></main>;

  if (!session.authenticated) return (
    <main className="shell auth-shell">
      <section className="login-card">
        <div className="brand-mark">P</div>
        <p className="eyebrow">PRIVATE MESSAGING</p>
        <h1>PrivateInbox</h1>
        <p className="muted">Your personal SMS inbox.</p>
        <form onSubmit={signIn}>
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <p className="error">{error}</p>}
          <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        <p className="fine-print">Private access only. No public registration.</p>
      </section>
    </main>
  );

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark small">P</div><span>PrivateInbox</span></div>
        <button className="quiet-button" onClick={signOut}>Sign out</button>
      </header>
      <section className="content">
        <div className="heading-row">
          <div><p className="eyebrow">PERSONAL MESSAGES</p><h1>Inbox</h1></div>
          <span className="live-dot">Private</span>
        </div>
        <section className="compose panel">
          <h2>New message</h2>
          {!session.providerConfigured && <p className="muted">SMS provider is not connected yet. Sending is disabled until a verified provider is configured.</p>}
          <form onSubmit={send}>
            <label htmlFor="recipient">Recipient</label>
            <input id="recipient" type="tel" inputMode="tel" autoComplete="tel"
              placeholder="+1 555 123 4567" value={to} onChange={(e) => setTo(e.target.value)} required />
            <label htmlFor="message">Message</label>
            <textarea id="message" rows={3} maxLength={1500} placeholder="Write a message…"
              value={body} onChange={(e) => setBody(e.target.value)} required />
            <div className="compose-footer">
              <span className="muted">Provider credentials stay on the server.</span>
              <button disabled={busy || !session.providerConfigured || !to.trim() || !body.trim()}>{busy ? "Sending…" : "Send message"}</button>
            </div>
          </form>
        </section>
        {error && <p className="error banner">{error}</p>}
        {notice && <p className="success banner">{notice}</p>}
        <div className="list-heading"><h2>Recent messages</h2><button className="quiet-button" onClick={() => refresh().catch(() => setError("Refresh failed"))}>Refresh</button></div>
        <section className="message-list">
          {messages.length === 0 ? <div className="empty panel"><div className="empty-icon">✉</div><h3>No messages yet</h3><p>Incoming messages will appear here after the provider webhook is connected.</p></div> :
            messages.map((message) => (
              <article className="message panel" key={message.id}>
                <div className="message-meta">
                  <strong>{message.direction === "inbound" ? message.fromNumber : "You → " + message.toNumber}</strong>
                  <time>{new Date(message.createdAt).toLocaleString()}</time>
                </div>
                <p>{message.body}</p>
                <span className={"status " + message.direction}>{message.direction} · {message.status}</span>
              </article>
            ))}
        </section>
      </section>
      <footer className="footer">PrivateInbox · Personal use</footer>
    </main>
  );
}
