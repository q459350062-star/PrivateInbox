# PrivateInbox

A private, mobile-first SMS inbox built from the open-source
[Twilio Frontend](https://github.com/pokulabs/twilio-frontend).

## Current implementation

- [x] Replaced the inherited dashboard with a responsive inbox UI.
- [x] Added a same-origin Express API; the browser never calls the SMS provider.
- [x] Moved provider credentials to server-only environment variables.
- [x] Added private single-password access with an HTTP-only, SameSite cookie.
- [x] Added login and outbound-send rate limits.
- [x] Added SQLite persistence, duplicate webhook protection, and AES-256-GCM encryption for message bodies.
- [x] Added Twilio inbound webhook signature validation.
- [x] Removed the legacy browser credential client and its old integration UI.
- [x] Added production security headers and a build workflow.
- [x] CI verifies the frontend build, server syntax, login, access control, and logout revocation.
- [x] Added Twilio webhook-signature and unconfigured-provider tests.
- [x] Added AES-GCM message encryption and wrong-key tests.
- [ ] Select a provider and number with confirmed inbound SMS support.
- [ ] Deploy only after secrets, HTTPS, and persistent storage are configured.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
cp .env.example .env
# Set INBOX_PASSWORD (12+ characters) and SESSION_SECRET (32+ characters)
npm run dev
```

Run the API in a second terminal:

```sh
npm start
```

Vite proxies `/api` and `/webhooks` to the API on port 3000.

## Server environment

See [.env.example](.env.example). Never put provider credentials in
`VITE_*` variables, browser storage, or Git. Configure
`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER`
only after the provider and number are verified. Set
`TWILIO_WEBHOOK_URL` to the exact public webhook URL configured at the
provider.

## Deployment

See [Render deployment notes](docs/RENDER-DEPLOYMENT.md). No service or paid
resource has been created by this repository change.

## Important

This is a personal inbox, not a public SMS activation service. It does not
include a phone number. Virtual/VoIP numbers may be rejected by third-party
services; no platform acceptance is guaranteed.

## Attribution

The initial project was derived from
[pokulabs/twilio-frontend](https://github.com/pokulabs/twilio-frontend).
The upstream MIT license is retained in [LICENSE](LICENSE).
