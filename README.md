# FinanzApp

**Self-hosted** personal finance, built for Mexico (amounts in **MXN**).
Single-user (with the data model ready to extend to couples). **Android** and
**web** clients.

> 🇲🇽 [README en español](README.es.md)

## What it does

- **Credit cards:** billing/payment cycles, interest-free installments,
  cashback, reconciliation against the bank statement.
- **Debit & savings:** capped accounts with automatic sub-accounts, interest-
  bearing savings (compound interest), multi-account transfers.
- **Investments:** fixed-term deposits (maturity or discount pricing), stock
  brokerage (average cost, expected dividends, manual prices or an optional
  external price provider), real estate with rent tracking and yield.
- **Net worth:** net liquidity and total net worth computed from all of the
  above.
- **Planning:** per-category budget with thresholds, savings goals with
  virtual sub-accounts, 3/6/12-month cash-flow projection.
- **Loans:** received (amortization with tax) and given to third parties, with
  a credit simulator.
- **Extra income:** freelance work and item sales, with partial payments,
  invoicing/tax and refunds.
- **Recurring transactions:** templates (fixed or variable, manual or
  automatic confirmation) and automatic pattern detection from history.
- **Alerts, visual themes, and offline mode** on the Android client (record
  movements, confirm recurring items/dividends, syncs on reconnect).

## Screenshots

*Coming soon* — screenshots from a fictitious-data instance (generated for
testing, EXIF-stripped) will be added here.

## Stack

- **Backend:** Node 24, NestJS 12, TypeScript, Prisma + PostgreSQL 16, JWT + bcrypt.
- **Android:** Expo (React Native, New Architecture), zustand, encrypted SQLite
  (SQLCipher) for offline mode.
- **Web:** Vite + React 19, TanStack Router/Query/Table, Tailwind v4 + shadcn/ui.
- **Infra:** Docker Compose, nginx.

Full business-rule and convention details: [ARCHITECTURE.md](ARCHITECTURE.md).

## Built with AI assistance

Much of this code was written with the assistance of an AI agent (Claude Code),
under human review and direction at every phase. This is noted here for
transparency, not because it changes the terms of the license.

## Installation

Requires Docker and Docker Compose.

```bash
git clone https://github.com/alex04071996/finanzapp-ar.git
cd finanzapp-ar

# 1) Generate a new instance's config (random secrets, never committed)
scripts/install.sh /srv/finanzapp http://your-server-or-ip

# 2) Build the images from this code
docker build -t finanzapp-api:local ./api
docker build -t finanzapp-web:local -f deploy/web.Dockerfile .

# 3) Bring the instance up
cd /srv/finanzapp
TAG=local docker compose up -d

# 4) First boot enters "install mode": the token to create the admin user is
#    written ONCE to the API's log.
docker compose logs api | grep -i "MODO INSTALACIÓN"
```

Open `http://your-server-or-ip`, use that token to create the admin user, and
you're in. Install mode closes forever after the first user is created.

## Security

- **Do not expose the instance directly to the internet.** The recommended
  access path is a private VPN between your devices and the server (e.g.
  [Tailscale](https://tailscale.com/) or WireGuard) — so there's never a public
  port 80/443.
- **If you expose it anyway**, TLS is mandatory (the app handles sessions and
  financial data in plaintext over HTTP otherwise). Two minimal examples:

  <details><summary>Caddy (automatic certificate)</summary>

  ```
  finance.example.com {
      reverse_proxy localhost:80
  }
  ```

  </details>

  <details><summary>Nginx + Let's Encrypt (certbot)</summary>

  ```nginx
  server {
      listen 443 ssl;
      server_name finance.example.com;

      ssl_certificate     /etc/letsencrypt/live/finance.example.com/fullchain.pem;
      ssl_certificate_key /etc/letsencrypt/live/finance.example.com/privkey.pem;

      location / {
          proxy_pass http://localhost:80;
          proxy_set_header Host $host;
          proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      }
  }
  server {
      listen 80;
      server_name finance.example.com;
      return 301 https://$host$request_uri;
  }
  ```

  Certificate: `certbot certonly --standalone -d finance.example.com`.

  </details>

- **No two-factor authentication (2FA).** Session protection is login backoff,
  refresh-token rotation, new-device alerts and a revocable active-sessions
  list — but no TOTP/WebAuthn. Keep that in mind if you expose the instance
  beyond your own network/VPN.
- **Back up the database.** `docker exec finanzapp_db pg_dump -U finanzapp_user finanzapp | gzip > backup.sql.gz`
  (automate it with cron). There's no built-in automatic backup.

## Building the APK

Each instance signs its own APK; **the keystore never goes in this repo**.

```bash
# 1) Generate your own keystore (once, keep it safe)
keytool -genkeypair -v -keystore my-upload-key.jks -alias upload \
  -keyalg RSA -keysize 2048 -validity 10000

# 2) Declare the credentials in ~/.gradle/gradle.properties (outside the repo)
FINANZAPP_UPLOAD_STORE_FILE=/absolute/path/my-upload-key.jks
FINANZAPP_UPLOAD_KEY_ALIAS=upload
FINANZAPP_UPLOAD_STORE_PASSWORD=...
FINANZAPP_UPLOAD_KEY_PASSWORD=...

# 3) Generate the native project and build
cd mobile
FINANZAPP_APP_ID=com.example.finanzapp FINANZAPP_APP_NAME="My Finances" \
  npx expo prebuild --clean
cd android && ./gradlew assembleRelease
# APK at android/app/build/outputs/apk/release/
```

An already-installed APK can only be updated with the same `applicationId` and
the same signature — keep the keystore if you plan to update later.

## Stock price provider (optional)

By default stock prices are manual (no external calls). You can enable an
external provider (`PRICE_PROVIDER` + `PRICE_PROVIDER_TOKEN` in your `.env`) —
each instance uses its own token and is subject to that provider's own terms
of service; this project is not a party to that relationship.

## Disclaimer

This software is provided **with no warranty of any kind** (see [LICENSE](LICENSE)).
It is not financial or tax advice — it's a record-keeping and calculation tool;
check with your accountant or advisor for anything with tax or legal impact.

## Known limitations

- **HTTPS:** no domain or CA by default — see the Security section.
- **Data gaps:** missing periods of movements are entered by hand (no dedicated
  screen).
- **Detected recurring items:** per account/card, ±10% variance, only regular,
  currently-active intervals.
- **Full management is web-only** — the mobile client is mostly read-only (it
  can record movements, collect job payments, do quick sales, and confirm
  recurring items/dividends offline).
- **Alerts:** in-app only, no push notifications; 30-item read history.
- **Loans:** fixed rate; loans given out don't reopen once closed.
- **Brokerage:** no stock splits; average cost is per brokerage house.
- **Reversals:** only card payments and transfers from the still-open period.
- **One color theme per app** among 12 fixed accents; no custom themes.

## License

[AGPL-3.0](LICENSE) — © 2026 AlexandroAR. If you run a modified version on a
network-accessible server, you must offer that version's source code to its
users (license section 13).
