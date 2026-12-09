# NobiVilla

See [the 9 December owner portal report](OWNER-PORTAL-REPORT.md) for current fixes, verified results, setup commands, and remaining production requirements. The selected local owner login is http://127.0.0.1:8080/owner/login. Use `npm run accounts:start`; plain `npm start` selects the separate `.env` database.

NobiVilla is an Express/EJS property booking platform with MongoDB, role-based portals, owner approval, and demonstration checkout. Existing properties, images and historical bookings are retained. No real payment gateway is implemented.

## Windows setup and startup

Use Node.js 20.18 or newer and PowerShell:

```powershell
cd "C:\Users\uzaif\OneDrive\Desktop\TEMP\NobiVilla"
npm ci
$env:NODE_ENV = 'development'
npm run accounts:start
```

Open http://127.0.0.1:8080. The persistent local runner uses a MongoDB replica set on port 56499, storing data under `%LOCALAPPDATA%\NobiVilla\development-accounts`. It does not connect to the source database in `.env`. The first run may download MongoDB 7.0.14. Stop with Ctrl+C before starting another instance. Local sessions persist across restarts; configure `SESSION_SECRET` explicitly for shared environments.

The ignored `.env.portals.local` file holds `OWNER_SEED_PASSWORD`, `ADMIN_SEED_PASSWORD`, and `HOST_SEED_PASSWORD`. Each must contain exactly ten characters. Passwords are deliberately absent from this README and public pages. The three usernames are `nobiowner`, `nobiadmin`, and `host01`. Register customer accounts at `/signup`.

| Role | Login | Dashboard |
| --- | --- | --- |
| Owner (`superadmin`) | `/owner/login` | `/owner/dashboard` |
| Administrator | `/admin/login` | `/admin/dashboard` |
| Approved host | `/host/login` | `/host/dashboard` |
| Customer | `/login` | `/dashboard` |

All login forms accept username or email. The local runner seeds accounts additively and backs up before changing them. Rerunning preserves passwords; use `npm run accounts:start -- --rotate-requested` only to restore the configured development passwords. Verified old local fixture accounts are suspended, with records and history preserved. The destructive `accounts:reset` command is retired.

For a separate configured MongoDB replica set:

```powershell
Copy-Item .env.example .env # Only on a new checkout; do not overwrite existing configuration.
# Edit .env with the database connection and a strong session secret.
npm run backup
npm run migrate
npm start
```

`npm run migrate` backs up before changes. It fills missing fields/indexes and references without deleting records. Explicitly approved properties retain approval. Unverified legacy properties require owner review. Inspect backups and staging results before applying migrations to production. Backup files are BSON gzip collections plus an EJSON manifest with checksums, under ignored `private-backups/`. `BACKUP_DIR` overrides that destination. Backups contain private data; restrict access and retain an independent copy. Restoring is an operator-controlled process, not an automatic database reset.

Development account seeds are restricted to development/test and localhost MongoDB:

```powershell
$env:NODE_ENV = 'development'
$env:MONGODB_URI = 'mongodb://127.0.0.1:56499/nobivilla_local_dev?replicaSet=nvLocal'
npm run portals:seed
```

For a temporary isolated demonstration, `npm run demo` creates 33 clearly labeled sample properties and only the same three development accounts. No fake guest bookings/reviews are generated. Data disappears when that demo stops. The opt-in `npm run seed` adds sample catalog records to a configured local development database only; it requires `ALLOW_DEMO_SEED=true` and `DEMO_PASSWORD`, plus the three seed password variables. Neither command deletes existing records.

## Implemented workflows

- Public approved-property browsing, category and price filters, offers, database-backed suggestions, recent searches, typo-tolerant suggestions, recent properties, random discovery and up to three compared stays.
- Property photos, descriptions, amenities, native date controls, reserved-date information, backend quotes, wishlist, comparison, sharing and cancellation policy. Maps open OpenStreetMap when coordinates exist.
- Customers register, manage profiles/passwords, plan trips, submit complaints, save wishlists and view notifications/bookings. Password recovery uses SMTP or the explicitly enabled private local email outbox.
- Host applications enter pending approval. Administrators can review within assigned scopes; only the owner grants hosting or publishes host properties. Host edits return properties to review. Hosts manage their properties and see their reservations.
- Owners manage administrators, hosts, customers, property approvals, bookings, complaints, offers, commission, hosting settings, notifications, audit logs and database-driven charts. Administrators cannot access owner-only settings or final host/property approvals.
- Customers review a server-calculated quote, then submit it for verification. Owner/admin approval performs a transactional availability check and reserves dates atomically. Pending requests do not hold inventory. Matching simultaneous requests from one customer reuse a draft. Different customers can request the same dates, but only one overlapping approval succeeds.
- Booking references are random unique IDs. Manage Booking requires an authenticated owning customer; a booking ID alone never authorizes access. Receipts are printable, cancellations release reservations, and status changes generate notifications. Existing commission rates remain unchanged.
- Shared 36px sun/moon controls support system preference, persistent selection, pre-render theme initialization, keyboard access and both portal/public styles.

## Technology and structure

Node.js, Express 5, EJS/ejs-mate, Mongoose/MongoDB replica sets, Passport local authentication, connect-mongo sessions, Joi, Helmet, express-rate-limit, Multer/Sharp, optional Cloudinary and Nodemailer. Tests use node:test, Supertest, Playwright and mongodb-memory-server.

```text
app.js, config.js        Server, middleware and environment configuration
controllers/            Account, property, review and booking operations
models/                 MongoDB schemas and indexes
routes/                 Public, customer, host and operator endpoints
views/                  EJS pages and shared layouts
public/css, public/js   Responsive styles and browser behavior
scripts/                Backup, migrations, development setup and verification
utils/                  Pricing, uploads, notifications and production guards
tests/                  Integration, security and browser regression suites
```

## Configuration

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | development, test or production |
| `MONGODB_URI` | Replica-set MongoDB URI; legacy `ATSLASDB_URL` remains accepted |
| `PORT`, `APP_URL` | Listening port and canonical URL |
| `SESSION_SECRET` | Stable random secret, at least 32 characters in production |
| `TRUST_PROXY_HOPS` | Exact trusted reverse-proxy hop count |
| `DEMO_TAX_RATE`, `SERVICE_FEE_RATE` | Fractions from 0 to 1; defaults zero |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Optional image storage |
| `ALLOW_LOCAL_UPLOADS` | Explicit production allowance for local image storage |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Email delivery and recovery |
| `BACKUP_DIR` | Private backup destination |
| `OWNER_SEED_PASSWORD`, `ADMIN_SEED_PASSWORD`, `HOST_SEED_PASSWORD` | Local development account seeds |

Platform commission defaults to 10% and is configurable only by the owner. Quote components include nightly price, nights, discount, cleaning, service charge and configured tax. All are calculated on the backend. Demo payments remain simulated, `paid=false`; cancellation does not claim a real refund. Verified revenue excludes demo payments.

## Tests

```powershell
npm run check
npm run lint
npm run build
npx playwright install chromium
$env:BROWSER_TESTS = 'true'
npm test
Remove-Item Env:BROWSER_TESTS
npm audit --omit=dev
```

There is no frontend bundler; check/lint/build validate JavaScript syntax and compile EJS. Tests use isolated replica sets and do not touch the configured source database. Browser screenshots are saved to ignored `test-results/`. To verify running local portals:

```powershell
$env:PORTAL_TEST_URL = 'http://127.0.0.1:8080'
node scripts/verify-portals-browser.js
node scripts/verify-local.js
```

See `VERIFICATION.md` for this audit's measured results, changes, backups and limitations.

## Deployment and limits

Use HTTPS with the correct proxy configuration, a stable strong session secret, a replica-set database, durable upload storage and protected backups. Run checks and staging tests before deployment. Production startup rejects known/marked development credentials; rotate them and provision real operator accounts. Never deploy `.env*`, backups, test artifacts or the local demo database as public assets.

SMTP and Cloudinary need independently configured credentials and delivery/upload verification. Real payments/refunds are not implemented. NobiAI is an explicitly labeled rule-based search helper, not an external AI service. Maps are external links, not embedded interactive maps. There is no multilingual translation catalog or personalized recommendation engine. Date inputs and reserved-date ranges are available; there is no graphical calendar with disabled reservation cells. These limitations are not claimed as fully implemented features.

## Email configuration and recovery

### Required environment variables

For real email delivery (verification, welcome, password recovery, booking updates, host/property decisions, and administrator invitations), configure these variables in `.env` (never commit `.env` to Git):

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your_verified_sender_email
SMTP_PASS=your_google_app_password
MAIL_FROM_NAME=NobiVilla
MAIL_FROM_EMAIL=your_verified_sender_email
APP_URL=http://localhost:8080
```

### Gmail SMTP and Google App Password setup

1. Enable **2-Step Verification** on the Google account you want to send from.
2. Open **Google Account → Security → App passwords**, create a new App Password for **Mail / NobiVilla**, and copy the 16-character password.
3. Set `SMTP_PASS` to that App Password (never use your regular Gmail login password).
4. **STARTTLS (Recommended):** `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`.
5. **Alternative SSL/TLS:** `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`.

### Development email testing (local outbox)

When SMTP credentials are unavailable or you want to test locally without sending real emails:

1. Set `NODE_ENV=development` and `LOCAL_EMAIL_OUTBOX=true` (already enabled in `.env.portals.local` for `npm run accounts:start`).
2. Emails are saved as private JSON files in ignored `private-mail/` (never served over HTTP).
3. To test **Forgot Password** locally: submit your email at `/forgot-password`, `/owner/forgot-password`, `/admin/forgot-password`, or `/host/forgot-password`, open the newest `.json` file in `private-mail/`, and visit the `/reset-password/<token>` URL.
4. To test **Email Verification** locally: register at `/signup`, open the newest `.json` file in `private-mail/`, and visit the `/verify-email/<token>` URL. Unverified customers can browse `/listings` but must verify before submitting bookings or host applications when email delivery is enabled.

### Verifying SMTP configuration from PowerShell

```powershell
node -e "require('./config'); require('./utils/notify').verifyEmailConfig().then(console.log)"
```

### Troubleshooting SMTP errors

- **`535-5.7.8 Username and Password not accepted`**: You are using a regular Gmail password instead of a 16-character Google App Password, or 2-Step Verification is disabled.
- **`wrong version number` / TLS handshake failure**: Check `SMTP_PORT` vs `SMTP_SECURE` (`587` requires `SMTP_SECURE=false`; `465` requires `SMTP_SECURE=true`).
- **`ECONNREFUSED` or `ETIMEDOUT`**: Corporate/campus firewall or antivirus is blocking outbound ports 587/465; use `LOCAL_EMAIL_OUTBOX=true` for local development.
- **Broken reset/verification links**: Ensure `APP_URL` matches the exact origin you are browsing (e.g., `http://127.0.0.1:8080`).

## Portal authentication updates

All signup and password forms require matching confirmation. Signup requires full name and acceptance of terms, and always assigns the customer role. When email delivery is enabled, registration emails a single-use verification link. Newly created administrators must change their temporary password before accessing any operations. Sensitive password changes invalidate every session and require login again.

Recovery links expire after 15 minutes, are stored as hashes, and are consumed atomically together with the new password. Owner, admin and host forgot-password aliases are available. For local testing, set `LOCAL_EMAIL_OUTBOX=true` with `NODE_ENV=development`; the local account runner already loads this from ignored `.env.portals.local`. Emails are JSON files in ignored `private-mail/`, never served by Express. Open the latest matching file locally and follow its link. This mode is disabled in production. For real delivery configure SMTP variables in `.env`, set `APP_URL` to the HTTPS origin, and disable the local outbox.

Emergency owner recovery (with the local application/database running):

```powershell
$env:NODE_ENV = 'development'
$env:MONGODB_URI = 'mongodb://127.0.0.1:56499/nobivilla_local_dev?replicaSet=nvLocal'
$secure = Read-Host 'New owner password' -AsSecureString
$env:OWNER_RECOVERY_PASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
node scripts/recover-owner.js
Remove-Item Env:OWNER_RECOVERY_PASSWORD
```

Recovery backs up the database, changes only the existing owner, and revokes sessions/reset tokens. Configure the intended database URI explicitly for other environments. Requested development identity emails are stored in ignored `.env.portals.local` as `OWNER_SEED_EMAIL` and `ADMIN_SEED_EMAIL`.

When port 8080 is already serving the separate database selected by plain app.js, start the persistent development portal in PowerShell with:

```powershell
$env:NODE_ENV='development'
$env:PORT='8081'
$env:APP_URL='http://127.0.0.1:8081'
npm run accounts:start
```

Use /owner/login or /admin/login on that origin. For trusted local administrator recovery while its database is running:

```powershell
$env:MONGODB_URI='mongodb://127.0.0.1:56499/nobivilla_local_dev?replicaSet=nvLocal'
$env:ADMIN_RECOVERY_USERNAME='nobiadmin'
$secret=Read-Host 'New administrator password' -AsSecureString
$env:ADMIN_RECOVERY_PASSWORD=[System.Net.NetworkCredential]::new('', $secret).Password
try { npm run admin:recover } finally { Remove-Item Env:ADMIN_RECOVERY_PASSWORD }
```

The recovery command backs up the selected database and revokes the selected administrator's sessions and outstanding links. A suspended administrator stays suspended.
