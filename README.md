# NobiVilla

NobiVilla is a full-stack property booking application built with Express, EJS, and MongoDB. It supports customer bookings, administrator management, and property partner applications.

Checkout is simulated for academic testing. No real payment, refund, or accommodation purchase is processed.

## Features

- Customer registration, login, profile management, and email-based password recovery
- Property search, destination browsing, filtering, wishlist, recently viewed, and comparison
- Villa and hotel reservations with unique booking IDs, confirmation, receipts, and cancellation
- Booking management for customers and administrators
- Administrator dashboard for properties, customers, bookings, complaints, reviews, offers, and platform settings
- Property partner registration, application tracking, and password recovery
- Partner property submission, availability management, and application status
- Administrator review and approval of partner applications and properties
- Light and dark mode

## Tech Stack

- Node.js 20.18 or newer
- Express 5
- EJS and ejs-mate
- MongoDB and Mongoose
- Passport and express-session
- Joi validation
- Multer and Sharp for image uploads
- Nodemailer for email delivery
- Helmet and express-rate-limit
- Playwright, Supertest, and Node's test runner

## Installation

```powershell
git clone https://github.com/fahad9845/NobiVilla.git
cd NobiVilla
npm ci
Copy-Item .env.example .env
npm run check
npm test
npm start
```

The application listens on `http://localhost:8080` by default. MongoDB must be available and configured as a replica set because booking confirmation uses transactions.

## Environment Variables

Copy `.env.example` to `.env` and replace placeholders with environment-specific values:

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PORT` | Application listen port |
| `APP_URL` | Public application origin |
| `MONGODB_URI` | MongoDB connection URI |
| `SESSION_SECRET` | Long random session secret |
| `TRUST_PROXY_HOPS` | Trusted reverse-proxy hop count |
| `DEMO_TAX_RATE` | Configurable test tax fraction |
| `SERVICE_FEE_RATE` | Configurable service fee fraction |
| `LISTING_MODERATION` | Enable listing moderation |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Optional Cloudinary image storage |
| `ALLOW_LOCAL_UPLOADS` | Allow local image storage in production |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP server settings |
| `SMTP_USER`, `SMTP_PASS` | SMTP credentials |
| `MAIL_FROM_NAME`, `MAIL_FROM_EMAIL` | Sender identity |
| `LOCAL_EMAIL_OUTBOX` | Private local email files for development or tests |
| `BACKUP_DIR` | Private backup destination |
| `ENABLE_ADMIN_PORTAL` | Enable the administrator portal |

Never commit `.env`, credentials, private email output, uploads, or backups.

## Project Structure

```text
NobiVilla/
├── controllers/     Request and business logic
├── init/            Database seed entry point
├── models/          Mongoose models
├── public/          Browser CSS, JavaScript, and images
├── routes/          Express routes
├── scripts/         Maintenance and operator commands
├── tests/           Integration and browser tests
├── utils/           Shared helpers
└── views/           EJS templates and layouts
```

## Application Workflow

1. Customers register, search properties, select dates and guests, and submit a booking.
2. Administrators review bookings and manage properties, customers, reviews, complaints, offers, and platform settings.
3. Property partners register and submit an application.
4. Administrators approve or reject partner applications and submitted properties.
5. Approved partners manage their property details and availability from the partner dashboard.

## Deployment

Use a production MongoDB replica set with an explicit-host `mongodb://` URI, HTTPS, a stable session secret of at least 32 characters, durable image storage, SMTP configuration, and protected backups.

Before deployment:

```powershell
npm ci
npm run check
npm test
npm run backup
npm run migrate
npm start
```

Run migrations only after a verified backup. Configure Cloudinary or explicitly permit local uploads, and ensure the application origin is set in `APP_URL`. Real payment processing and refunds are not implemented.

## Nobi Voice

Nobi Voice adds browser speech recognition, Gemini-assisted property discovery, speech playback, and a text fallback. It can search approved database listings and read only the authenticated customer's own bookings. It never creates or cancels reservations; those actions remain in the existing booking confirmation and cancellation screens.

Configure these server-side variables:

```text
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
```

Create a free Gemini API key in Google AI Studio, then add it to the server environment or ignored `.env` file. Never expose the key in browser code or commit it to Git. On Render, add both variables under Environment and redeploy. The default model is `gemini-2.5-flash`; change `GEMINI_MODEL` only to a model available to the configured API key.

The assistant uses the browser Web Speech API and SpeechSynthesis API. Microphone access begins only after the customer taps **Speak**. English is the default; Hindi and Kannada are offered where the browser supports them. Text input remains available when speech recognition or a selected language is unavailable.

## Contributors

- Uzaif Shaikh — [@fahad9845](https://github.com/fahad9845)

## Nobi Voice real-time conversations

Nobi Voice uses the official `@google/genai` SDK through a same-origin backend WebSocket proxy. Set the existing `GEMINI_API_KEY` on the server and `GEMINI_LIVE_MODEL=gemini-2.5-flash-native-audio-preview-12-2025`. Google lists this native audio model with free input/output in its [pricing documentation](https://ai.google.dev/gemini-api/docs/pricing) and [model documentation](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash-native-audio-preview-12-2025), reviewed December 11, 2026. The configurable allowlist also includes `gemini-3.1-flash-live-preview` and `gemini-3.8-live`, listed as free-tier eligible on that date. Availability and quotas can change; recheck these links before deployment. There is no model switching or paid-service retry.

**Use a project on Google's free billing tier, with billing disabled.** Model eligibility alone cannot guarantee free usage for a billing-enabled API key, and the SDK cannot determine the project's billing tier. The existing browser speech/text fallback retains its existing `GEMINI_MODEL` configuration; verify that model's free-tier eligibility too. Fallback is chosen explicitly using Browser voice or text after a Live failure.

Run `npm install` then `npm start`. On Render, use the existing Node web service, set `APP_URL` to its exact public HTTPS origin, and configure the environment variables from `.env.example`. The same HTTP port serves `/voice-assistant/live` upgrades as WSS. No extra port, frontend API key, or build step is needed. HTTPS (or localhost) is required for microphone access. Multiple instances require sticky routing between the session-ticket POST and WebSocket upgrade; use one instance for the current in-memory limiter, or add a shared ticket/connection store before scaling.

Start Conversation requests microphone permission and streams mono PCM16 at 16 kHz through an AudioWorklet. Gemini returns native PCM audio; automatic server VAD detects turn endings and interruptions. An interruption immediately discards scheduled playback. The microphone remains active across follow-ups; Mute mic, speaker mute, End Conversation, closing the popup, and leaving the page release or control the relevant resources. Text input works within a Live session, and the existing browser voice/text flow remains available outside one. Session resumption handles up to two upstream reconnects when Gemini supplies a resume handle; other failures end safely and offer fallback.

Defaults: two concurrent conversations per process, one per browser session, four session-ticket requests/minute/IP, 15-second single-use cookie-bound tickets, five-minute conversations (maximum ten), 60-second idle timeout, 12 text messages/minute, 30 tool calls/session, bounded audio frame size/rate and output buffering. Set `GEMINI_LIVE_ENABLED=false` to disable Live. Quota/connection failures show a safe message and stop capture; they do not select another service.

Only validated, read-only approved-property search, availability and help tools are exposed. No database writes, private customer records, arbitrary Mongo queries, booking/cancellation operations or administrator actions are available to Live. Customers confirm actions on the existing booking pages. Availability remains subject to the booking flow's final validation. Property cards come directly from database results. Text is redacted before sending; raw live audio cannot be reliably redacted before external processing, so the UI explicitly asks customers not to disclose passwords, payments or personal information. NobiVilla does not persist recordings/transcripts; Google's free-tier processing terms apply.

Validation: `npm test`, `npm run check`, and `node --test tests/voice-live.test.js`. For a real microphone acceptance check on HTTPS: start and allow access; ask for a destination, then budget/guests/amenities; check dates and compare returned properties; interrupt a spoken reply; verify queued audio stops and follow-ups retain context; test Hindi/Kannada; mute each audio direction; deny microphone permission; disconnect networking; end/close/navigate and verify the browser microphone indicator clears. Quota and connection failures are covered using a fake SDK transport so tests do not consume paid services or depend on Google availability.

Additional checks: `npm run voice:check` checks model metadata without generating content or printing secrets. `npm run test:voice-browser` runs Chromium with a generated MediaStream through the actual AudioWorklet and local WebSocket proxy; Google responses and permission errors are simulated. It verifies follow-ups, interruption events, audio capture, mute/end cleanup, quota handling and mobile light/dark layouts. This is not a substitute for a physical microphone / real Gemini audio acceptance test.

An opt-in provider smoke test is available with `node scripts/test-live-connection.js`. It sends two short synthetic text turns and checks for native audio output; it consumes the configured Google project's quota. Ensure the project is on the free billing tier first. During implementation this passed with the configured key (two completed turns, 67,200 bytes of native audio). Physical-microphone acoustics and spoken multilingual quality still require manual device testing.

## Render deployment

- **Node.js version:** `>= 20.18.0` (`engines.node` in `package.json`)
- **Build command:** `npm ci && npm run build`
- **Start command:** `npm start`
- **Health check path:** `/health` (returns HTTP `200` `{"status":"ok"}` when MongoDB is connected)

### Required Render environment variables

- `NODE_ENV=production`
- `MONGODB_URI` — explicit-host `mongodb://` Atlas connection string (see format below; do **not** use `mongodb+srv://` in production with `mongodb` driver `6.x` due to `GHSA-qmhq-mh7j-xr7c`)
- `SESSION_SECRET` — random string of at least 32 characters
- `APP_URL` (or `FRONTEND_URL`) — canonical HTTPS origin (e.g., `https://your-service.onrender.com`; falls back to `RENDER_EXTERNAL_URL` if unset)
- `TRUST_PROXY_HOPS=1`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` — for durable property image uploads
- `GEMINI_API_KEY` — server-side key for Nobi Voice
- `ENABLE_ADMIN_PORTAL=true`

### MongoDB connection string & Atlas network access

Because `mongodb` `6.22.0` has no upstream patch for `GHSA-qmhq-mh7j-xr7c`, production rejects `mongodb+srv://` URIs. In MongoDB Atlas, open **Database → Connect → Drivers → Node.js** and select an older driver version (or copy the standard connection string) to get the explicit-host format:

```text
mongodb://<user>:<password>@<shard-00-00>:27017,<shard-00-01>:27017,<shard-00-02>:27017/<dbName>?ssl=true&replicaSet=<replicaSetName>&authSource=admin&retryWrites=true&w=majority
```

In **Atlas → Network Access**, allow Render's outbound IPs (or `0.0.0.0/0` for Render's free tier dynamic IPs, protected by strong database credentials and TLS).

### Email service on Render Free (Brevo HTTPS API)

Render's free tier blocks outbound SMTP ports (`25`, `465`, `587`), so Gmail SMTP (`SMTP_HOST=smtp.gmail.com`) times out after deployment. In production on Render, use **Brevo's HTTPS transactional email API** (port `443`), while keeping Gmail SMTP for local development:

1. Create a free account at [Brevo](https://www.brevo.com/) and verify your sender email address under **Senders, Domains & Dedicated IPs**.
2. Generate an API key under **SMTP & API → API Keys**.
3. Set these environment variables on Render:

```env
EMAIL_PROVIDER=brevo
BREVO_API_KEY=your_brevo_api_key
EMAIL_FROM=your_verified_sender_email
EMAIL_FROM_NAME=NobiVilla
FRONTEND_URL=https://nobivilla.onrender.com
```

Verify configuration locally or in a shell using `npm run email:check`. Missing email configuration never blocks bookings or crashes the server.

### Common Render deployment errors

- **`Production requires a standard explicit-host mongodb:// URI`**: Replace `mongodb+srv://` in `MONGODB_URI` with the explicit-host `mongodb://` replica-set URI from Atlas.
- **`Rotate development credentials before production startup`**: Remove or rotate any account with `developmentCredential: true` before starting in `NODE_ENV=production`.
- **`Set SESSION_SECRET to at least 32 random characters`**: Set `SESSION_SECRET` in Render's Environment tab.
- **`APP_URL must be an HTTP(S) origin, using HTTPS in production`**: Set `APP_URL` / `FRONTEND_URL` to your `https://...onrender.com` URL.
