# NobiVilla

NobiVilla is a full-stack villa and hotel booking and property management platform developed as a Computer Science and Engineering mini-project at JNNCE, Shivamogga.

## Live Demo

https://nobivilla.onrender.com

## About the Project

The platform connects customers looking for accommodation, property partners managing stays, and administrators reviewing properties and reservations. Checkout is simulated for academic demonstration; it does not process real payments or refunds.

## Key Features

- **Customers:** registration and login, password recovery, property search and suggestions, categories and filters, property details, wishlist, reservations, Manage Booking, status tracking, cancellation, confirmation slips, and email notifications.
- **Administrators:** separate login and dashboard, add and edit properties, image uploads, partner application approval and rejection, and property and booking management.
- **Partners:** registration, application submission and tracking, dashboard access after approval, property and availability management, booking approval and rejection, cancellation, and check-in updates.
- Property comparison, recently viewed stays, trip planning, and light and dark themes.

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | EJS, ejs-mate, CSS, browser JavaScript |
| Backend | Node.js 20.18+, Express 5 |
| Database | MongoDB / MongoDB Atlas, Mongoose |
| Authentication | Passport Local, passport-local-mongoose |
| Sessions | express-session, connect-mongo |
| Images | Cloudinary, Multer, Sharp |
| Email | Brevo transactional HTTPS API; Nodemailer for SMTP |
| Validation and security | Joi, Helmet, express-rate-limit, CSRF validation |
| Testing | Node test runner, Supertest, Playwright, mongodb-memory-server |
| Deployment | Render |

## System Architecture

Express serves static assets and renders EJS views. Routes apply authentication, authorization, and validation before calling controllers or shared utilities. Mongoose models store application data in MongoDB; sessions also use MongoDB. Booking operations use replica-set transactions. Image uploads pass through Multer and Sharp to Cloudinary, with local storage available for development. Email helpers deliver transactional notifications through Brevo or SMTP.

## Project Structure

```text
NobiVilla/
|-- controllers/       Booking, listing, partner, review, and user logic
|-- docs/screenshots/  Genuine local application captures
|-- init/              Explicit database seeding
|-- models/            Mongoose schemas
|-- public/
|   |-- css/
|   |-- images/
|   `-- js/
|-- routes/            Express route handlers
|-- scripts/           Checks, backups, migrations, and account recovery
|-- tests/             Integration and optional browser tests
|-- utils/             Security, pricing, email, upload, and booking helpers
|-- views/
|   |-- bookings/
|   |-- dashboard/
|   |-- includes/
|   |-- layouts/
|   |-- listings/
|   |-- pages/
|   |-- partners/
|   |-- portals/
|   `-- users/
|-- .env.example
|-- .gitignore
|-- app.js
|-- config.js
|-- middleware.js
|-- package.json
|-- package-lock.json
|-- README.md
`-- schema.js
```

## Getting Started

Install Node.js and provide a MongoDB replica set (local or Atlas); a standalone MongoDB server cannot support booking transactions.

```powershell
git clone https://github.com/fahad9845/NobiVilla.git
cd NobiVilla
npm install
Copy-Item .env.example .env
```

On macOS or Linux, use `cp .env.example .env`. Edit `.env` with your own database connection and session secret, then start the application:

```sh
npm start
```

Open http://localhost:8080. `npm run dev` restarts the server when source files change. Register a customer through the website. To promote an existing registered account, set `ADMIN_EMAIL` and run `npm run admin:grant` against your intended local database. Seeding and migration commands are explicit maintenance operations, not prerequisites for ordinary startup; review them and back up existing data before use.

## Environment Variables

Use `.env.example` as the configuration reference. Never commit credentials or private email and backup files.

| Variable | Example / purpose |
| --- | --- |
| `NODE_ENV`, `PORT` | `development`, `8080` |
| `APP_URL` | `http://localhost:8080`; HTTPS origin in production |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/NobiVilla?replicaSet=rs0` |
| `SESSION_SECRET` | Replace with at least 32 random characters |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Your Cloudinary credentials; leave blank for local development uploads |
| `ALLOW_LOCAL_UPLOADS` | `false`; production should use durable image storage |
| `EMAIL_PROVIDER` | `brevo` for Brevo HTTPS delivery, or `smtp` |
| `BREVO_API_KEY` | Your private Brevo API key |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | Verified sender address, `NobiVilla` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP alternative: host, `587`, `false` (or `465`, `true`) |
| `SMTP_USER`, `SMTP_PASS` | SMTP account and application password |
| `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | Alternative sender settings |
| `LOCAL_EMAIL_OUTBOX` | `false`; enable private file delivery only for development/testing |
| `ENABLE_ADMIN_PORTAL` | `true` |
| `DEMO_TAX_RATE`, `SERVICE_FEE_RATE` | `0`; configurable fractions between 0 and 1 |
| `LISTING_MODERATION` | `false` |
| `TRUST_PROXY_HOPS` | `1` for the intended production proxy setup |
| `ADMIN_EMAIL` | Registered account targeted by `admin:grant` |
| `ALLOW_DEMO_SEED`, `DEMO_PASSWORD` | Explicit seed opt-in and local demonstration password |
| `BACKUP_DIR` | Optional private backup directory |

`FRONTEND_URL` takes precedence over `APP_URL`; `RENDER_EXTERNAL_URL` is a fallback. Existing installations also accept the legacy `ATSLASDB_URL`, `EMAIL`, and `EMAIL_PASS` names.

### Render deployment

The build command is `npm ci && npm run build`, the start command is `npm start`, and the health endpoint is `/health`. Configure production credentials in Render, including Cloudinary and Brevo, and set the canonical HTTPS origin.

The current configuration requires an explicit-host `mongodb://` replica-set URI in production and rejects `mongodb+srv://`. Preserve this application guard when configuring Atlas. Startup also rejects development credentials and legacy owner accounts; use the existing recovery and migration tools deliberately after a verified backup.

### Verification and maintenance

```sh
npm run check
npm test
```

Tests create isolated temporary MongoDB replica sets. They may download a MongoDB binary on first run. Keep real email and image credentials out of the test environment. Browser checks are opt-in: install Chromium with `npx playwright install chromium`, then set `BROWSER_TESTS=true` before running `npm test`.

`npm run email:check` checks email configuration. Backup, migration, and administrator recovery commands remain in `scripts/`; review their safeguards before running them against any persistent database.

## Application Workflow

1. Customers browse or search stays, choose dates and guests, and submit a reservation. Manage Booking and the booking tracker show its status and confirmation details.
2. Approved partners review bookings for their properties, approve or reject requests, and manage cancellation and check-in status. Administrators manage reservations through their dashboard.
3. Prospective partners register and submit an application. They can track its status; administrators approve or reject it before dashboard access is granted.
4. Administrators add and edit villas and hotels, upload images, and review partner property submissions.
5. Customers track and cancel their own bookings through the existing booking controls. Notifications and confirmation slips reflect the recorded status.

## Screenshots

Actual application capture from the local browser regression run, using isolated test listings and the built-in property image fallback.

![NobiVilla property listings on desktop](docs/screenshots/listings-desktop.png)

## Future Enhancements

- Real payment integration with verified payment and refund callbacks.
- Broader automated accessibility and browser coverage.
- A calendar view for partner availability and reservations.

## Contributors

- Uzaif Shaikh — author listed in `package.json`.
- [fahad9845](https://github.com/fahad9845) — repository owner and recorded Git contributor.

Developed as a Computer Science and Engineering mini-project at JNNCE, Shivamogga.
