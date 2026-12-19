# PrivateInbox Render deployment

This project is not deployed by this file. Review the settings before creating
any paid Render resources.

- Runtime: Node.js
- Build command: npm install && npm run build
- Start command: npm start
- Health check path: /api/me
- Persistent disk: mount at /var/data
- Set the environment variables from .env.example in Render's secret settings.
- Keep TWILIO_* credentials empty until an inbound-SMS provider has been
  independently verified and purchased.
- Set INBOX_PASSWORD to a long unique password and SESSION_SECRET to at least
  32 random bytes. Never commit real values.

The server serves the built Vite frontend and the API from the same origin.
