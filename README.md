# NobiVilla

NobiVilla is an Express/EJS property booking application backed by MongoDB. The supported account roles are **Administrator** and **Customer**. Owner and host portals are intentionally unavailable, and host application/property-management routes are not exposed.

## Setup

Requires Node.js 20.18 or newer.

```powershell
cd "C:\Users\uzaif\OneDrive\Desktop\TEMP\NobiVilla"
npm ci
Copy-Item .env.example .env # Only for a new checkout.
npm run check
npm test
npm start
```

Use a MongoDB replica set because booking confirmation uses transactions. Configure `MONGODB_URI`, `SESSION_SECRET`, `APP_URL`, and SMTP values in `.env`. Never commit `.env`, backups, private mail, or uploads.

## Roles and routes

- `/signup` and `/login` are customer-only.
- `/admin/login` and `/admin/dashboard` are administrator-only.
- `/admin/villas`, `/admin/villas/new`, and `/admin/villas/:id/edit` manage the villa catalog.
- `/owner/*`, `/host/*`, `/become-host`, and host application routes return 404.
- Public navigation exposes customer features and the administrator login only.
- Existing properties, images, bookings, accounts, reviews, and complaints are retained.

The administrator dashboard includes villas, bookings, customers, revenue, offers/coupons, reviews, complaints, notifications, activity logs, platform settings, profile, password, security, and email settings.

## Customer workflows

Customers can register and log in without email verification, browse/search properties, compare and save stays, manage profiles and passwords, create and cancel bookings, view receipts, submit complaints, and use password recovery. Existing unverified customer accounts remain usable.

Booking prices are calculated server-side. Availability and overlapping reservations are checked transactionally. Booking references are unique and repeat submissions are idempotent. Checkout remains demonstration-only: no real payment or refund is processed.

Email delivery failures do not prevent bookings. Password recovery still uses secure expiring hashed tokens and SMTP or the private local email outbox.

## Administrator workflows

Administrators can add/edit/archive villas, publish villas directly, moderate villa status, manage customer suspension, approve/reject/cancel bookings, set villa discounts and coupon codes, moderate reviews, handle complaints, inspect revenue/payment records, export bookings, manage platform details, review activity, update profile/password, revoke sessions, and test SMTP.

New villa forms include address, pricing, additional charges, guest and room capacity, check-in/out times, amenities, house rules, cancellation policy, multiple image uploads, cover selection, preview and removal.

## Database migration

Before applying a migration, run:

```powershell
npm run backup
npm run migrate
```

The migration creates a verified BSON/gzip backup, converts legacy `owner`/`superadmin` records to `admin`, converts legacy `host` records to `user`, removes the obsolete single-owner index, fills defaults, and creates/repairs indexes. It does not delete records or reset passwords. Existing property ownership references and booking history remain intact.

The migration is also safe to rerun. Legacy owner/host source files are retained but their routes remain unavailable.

Pre-existing duplicate email groups are preserved without rewriting account identities; their unique user index is not recreated until duplicates are resolved by an operator. To provision one administrator from an existing unique customer account:

```powershell
$env:ADMIN_EMAIL = 'unique-existing-customer@example.com'
npm run admin:grant
```

The command verifies a single match and creates a backup before changing the role.

## Configuration

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `MONGODB_URI` | Replica-set MongoDB URI |
| `PORT`, `APP_URL` | Listener port and canonical origin |
| `SESSION_SECRET` | Stable random secret; at least 32 characters in production |
| `TRUST_PROXY_HOPS` | Exact trusted reverse-proxy hop count |
| `DEMO_TAX_RATE`, `SERVICE_FEE_RATE` | Demonstration fractions from 0 to 1 |
| `CLOUDINARY_*` | Optional Cloudinary image storage |
| `ALLOW_LOCAL_UPLOADS` | Explicit production permission for local uploads |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP server and TLS mode |
| `SMTP_USER`, `SMTP_PASS` | SMTP credentials; an App Password is required for Gmail |
| `MAIL_FROM_NAME`, `MAIL_FROM_EMAIL` | Sender identity |
| `LOCAL_EMAIL_OUTBOX` | Private development/test mail files; never enabled in production |
| `BACKUP_DIR` | Private backup destination |
| `ENABLE_ADMIN_PORTAL` | Administrator portal switch; defaults to enabled unless set to `false` |
| `ADMIN_SEED_PASSWORD`, `CUSTOMER_SEED_PASSWORD` | Development-only seed passwords |

For Gmail STARTTLS use port 587 with `SMTP_SECURE=false`. For implicit TLS use port 465 with `SMTP_SECURE=true`. Never use a normal account password as `SMTP_PASS`.

## Development accounts

```powershell
$env:NODE_ENV = 'development'
npm run portals:seed
```

The seed adds only `nobiadmin` and `nobicustomer` and preserves existing records/passwords. Configure the two 10-character passwords in ignored `.env.portals.local`.

For a configured database with an existing customer account:

```powershell
$env:ADMIN_EMAIL = 'unique-existing-customer@example.com'
npm run admin:grant
```

To recover only an existing administrator password:

```powershell
$env:ADMIN_RECOVERY_USERNAME = 'nobiadmin'
$env:ADMIN_RECOVERY_PASSWORD = 'A-new-private-password'
npm run admin:recover
```

## Tests and checks

```powershell
npm run check
npm test
```

Tests use isolated MongoDB replica sets and do not modify the configured database. `npm run check` validates JavaScript syntax and compiles EJS templates.

## Deployment limits

Use HTTPS, a stable session secret, protected backups, durable image storage, and a production MongoDB replica set. Real payment processing, refunds, and fraud-case management are not implemented. The application does not claim a production payment or legal certification.
