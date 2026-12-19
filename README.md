# PrivateInbox

Personal, encrypted SMS inbox for numbers you own and control.

Designed for long-term, low-cost, private use (Cloudflare Workers + D1 free tier recommended).

## What it does

- Receives inbound SMS via provider webhook (SignalWire Compatibility API)
- Stores message bodies encrypted at rest (AES-256-GCM)
- Password-protected web UI with signed HttpOnly session + CSRF
- Automatic 30-day message retention + login rate limiting
- Mobile-friendly static UI served from the same Worker origin

## Recommended deployment path

**Cloudflare Worker + D1** (free tier friendly)

→ See detailed guide: [docs/CLOUDFLARE_DEPLOYMENT.md](docs/CLOUDFLARE_DEPLOYMENT.md)

There is also a FastAPI + PostgreSQL path under `backend/` (Render-oriented). Prefer the Cloudflare path for simplicity and cost unless you specifically need the Python stack.

## Security highlights

- Provider credentials and encryption keys never leave the Worker secrets
- Webhook signature validation required
- Constant-time comparisons for tokens
- Security headers (CSP, HSTS, X-Frame-Options, etc.)
- Phone numbers masked in API responses
- No public unauthenticated message reading

## Important limitations

This tool **cannot** bypass platform-side anti-abuse systems (device fingerprinting, number reputation, behavioral analysis, etc.). It only securely receives and displays SMS for numbers that already successfully receive them from the provider.

Always use numbers you legitimately control and that have inbound SMS capability enabled by the provider.

## Development

### Worker

```bash
cd worker
node --check src/index.js
node --test
```

### Backend (optional)

See `backend/README.md`.

## License

See [LICENSE](LICENSE).
