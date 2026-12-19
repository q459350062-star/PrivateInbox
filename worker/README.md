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
   SESSION_SECRET (32+ random bytes as text), SIGNALWIRE_SIGNING_KEY.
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
- Messages can contain sensitive codes. Keep the account private.
- Daily scheduled cleanup deletes messages older than 30 days.
- Free-tier quotas and provider pricing can change.
