# PrivateInbox — Cloudflare free deployment

Alternative deployment target; the existing FastAPI/Render implementation is unchanged.

## Components
- Cloudflare Worker API and SignalWire webhook
- Cloudflare D1 database
- Static mobile inbox UI served from the same origin
- Password login, signed HttpOnly session, CSRF checks and login throttling
- Signature validation, duplicate-message protection and daily 30-day cleanup

## Cost boundary
Workers Free currently includes 100,000 requests per day. D1 Free currently
includes 5 million rows read/day, 100,000 rows written/day and 5 GB total
storage across the account. These quotas can change and are enforced; excess
D1 usage can cause queries to fail until the daily reset. No paid resources
are created by this code change. The US phone number and inbound SMS remain
separate provider charges; the website does not generate a phone number.

## Setup
1. Create a D1 database named privateinbox.
2. Put its database ID in wrangler.jsonc.
3. Run: wrangler d1 execute privateinbox --file=./schema.sql
4. Add Worker secrets: INBOX_PASSWORD (16+ characters),
   SESSION_SECRET (32+ random bytes as text), SIGNALWIRE_SIGNING_KEY,
   MESSAGE_ENCRYPTION_KEY_HEX (64 random hexadecimal characters / 32 bytes).
   Generate the encryption key once and keep a secure offline backup. Losing it
   makes stored message bodies permanently unreadable.
5. Set SIGNALWIRE_WEBHOOK_URL to the exact public webhook URL.
6. The mobile UI is already included in worker/public/.
7. Deploy with: wrangler deploy
8. Add only a number you own and have verified can receive SMS:
   INSERT INTO inbox_numbers (phone_number,label) VALUES ('+1YOURNUMBER','Primary');
9. Configure the number's inbound SMS webhook to the configured URL.

## Important
- Never place credentials in browser code or Git.
- An SMS-disabled provider number cannot receive SMS; code cannot bypass this.
- Test from a separate phone before relying on the inbox.
- The webhook validator uses SignalWire's form-encoded Compatibility API signature (sorted parameter names; repeated values retain order).
- SIGNALWIRE_WEBHOOK_URL must exactly match the public callback URL, including scheme, host, path and any query string.
- SignalWire signatures do not provide replay timestamps; message IDs are stored uniquely to make retries idempotent.
- Message bodies are encrypted at rest with AES-256-GCM; each message gets a
  fresh random 96-bit nonce. The encryption key is a Worker secret and is never
  stored in D1 or returned to the browser.
- Existing unencrypted rows are deliberately not returned by the API; migrate
  them before enabling this version. Never discard the old database before a
  verified backup and migration.
- Losing MESSAGE_ENCRYPTION_KEY_HEX makes encrypted message bodies unrecoverable.
- Messages can contain sensitive codes. Keep the account private.
- Daily scheduled cleanup deletes messages older than 30 days.
- Free-tier quotas and provider pricing can change.


## Platform compatibility and number reputation

PrivateInbox is a passive inbox: it receives and displays provider-delivered SMS.
It does not register accounts, request verification codes, send SMS, rotate numbers,
spoof caller IDs, or alter provider/carrier identity. It cannot control a platform's
number reputation decision or guarantee acceptance by TikTok, Meta, Google, Apple,
or any other service.

For the best legitimate compatibility:
- Use a real, dedicated US number assigned to you by a carrier/provider.
- Confirm that the exact number has inbound SMS enabled; voice capability alone is
  not proof of SMS capability.
- Prefer a stable number that is not shared publicly, recycled between unrelated
  users, or frequently replaced.
- Keep the provider account, number ownership records, and account recovery details
  consistent and current.
- Do not repeatedly request codes, automate sign-ups, or use the inbox for bulk
  account creation. Follow each platform's verification and regional eligibility
  rules.
- If a platform rejects the number, stop retrying and use that platform's official
  alternate verification or support path. Repeated retries can worsen temporary
  rate limits.

A VoIP/virtual-number classification, prior number history, carrier filtering,
country/region policy, and platform-specific eligibility are outside this website's
control. The inbox must not claim that a number is "platform-safe" based only on
successful webhook delivery. Test ordinary inbound SMS from a separate phone and
confirm each platform's eligibility independently.

## Number health diagnostics

The authenticated GET /api/diagnostics endpoint reports only evidence
available to this inbox. A successful stored inbound message is evidence that
inbound SMS was observed for that number; it is not a guarantee of future
delivery. With no stored message, SMS capability is reported as unknown,
not disabled. Provider status, number type (mobile/VoIP/landline), and
third-party platform eligibility remain unknown unless independently
verified by the provider or platform. A healthy Worker endpoint does not prove
that a phone number can receive SMS. No verification messages are triggered.
