# NobiVilla verification report

Verified on December 7, 2026, on Windows using Node 20.18.0, a temporary MongoDB 7.0.14 replica set, and Playwright Chromium. Test databases were isolated from the user's configured database.

## Results

- Full integration/browser suite: **16 passed, 0 failed, 0 skipped** (16.8 seconds after binaries were cached).
- JavaScript/EJS syntax compilation: passed for 55 files; both `npm run lint` and `npm run build` passed after cleanup.
- Dependency audit after updates: **0 known vulnerabilities** at verification time.
- `npm run demo`: started successfully at `http://localhost:8080`, generated per-run credentials, and loaded seeded data without connecting to the user's configured database.
- `npm start`: also started successfully against the existing database configuration on temporary port 8081. A read-only GET of `/listings` returned HTTP 200 with NobiVilla property cards. No seeding, migration or deletion was performed on that database.
- Desktop 1440×1000, tablet 768×1024, mobile 390×844: no horizontal document overflow; screenshots saved under `test-results/`. Desktop and mobile screenshots were also visually inspected.
- Browser workflow completed login, dynamic category selection, wishlist saving, the tax toggle, booking review and confirmed demo checkout with no JavaScript page errors.

## Tested behavior

1. Registration, password hashing, normalized unique emails, session persistence and logout.
2. CSRF rejection, unauthenticated redirects, ownership checks and administrator-only routes.
3. Combined destination/state, category, guest count, amenity and price filters; invalid numeric filters; escaped search input.
4. Public pages, property details, all account/host/admin dashboards, 404 responses and invalid IDs.
5. New property with actual PNG upload converted to WebP; edit with no replacement file; owner enforcement; invalid upload rejection; archive.
6. Duplicate-safe persistent wishlist additions and removal.
7. Past/reversed/invalid dates, excessive guests and host self-booking rejection.
8. Backend nightly, cleaning, service and configurable demonstration-tax pricing; submitted total ignored.
9. Two simultaneous overlapping checkout requests: **exactly one confirmed**, the other received conflict; repeated confirmation created only one transaction; cancellation atomically released dates; the previously rejected booking could then confirm.
10. Changed-price quote invalidation and archived-listing booking rejection.
11. Completed-stay review eligibility, duplicate prevention, own-review edits, unauthorized deletion rejection and administrator moderation.
12. Contact persistence, profile update and clear unconfigured-email recovery message.
13. Account suspension with session revocation, restoration, listing rejection and approval.
14. Password change with other-session revocation; one-time password reset and rejection on reuse.
15. Opt-in non-destructive repeatable seeding: 33 demo properties across all 11 categories.
16. Responsive browser interactions and screenshots described above.

## Important fixes

Replaced the original nonpersistent email-only booking flow; fixed upload middleware ordering and edits without an uploaded image; removed hardcoded session secrets; wired destination/category/tax controls; made navigation and footer links functional; replaced the destructive seed; added missing authorization and completed-stay review checks; removed duplicate/unpinned map assets and the fabricated shared location. The browser suite caught and verified a wishlist bug caused by an input named `action` shadowing the form's URL property. Email validation now accepts syntactically valid reserved demo domains without allowing malformed addresses.

## External configuration and limits

- **Real payments:** not implemented. All checkout transactions are explicitly simulated, `paid=false`, and excluded from verified revenue. No real payment success is claimed.
- **Live SMTP and Cloudinary:** integration code exists, but real delivery/storage was not tested with external credentials. Local image upload and unconfigured-email behavior were tested. Reset token processing was tested with database-created test tokens, not an actual email inbox.
- **Production deployment:** not performed. HTTPS, stable session secret, transaction-capable MongoDB, image storage, SMTP and operator-specific policies must be configured and verified on the deployed origin.
- **Maps:** link to the real host-provided coordinates on OpenStreetMap. An embedded interactive map is not included, and no position is invented when coordinates are missing.
- **Images:** seeded properties use original SVG placeholders explicitly labeled as illustrations; upload actual licensed property photographs for a public portfolio.
- **Admin lists:** latest 100 records for management; totals use the full database. Large-scale operational pagination and load testing are not covered.
- **Persistent legacy database:** run the documented non-destructive migration after backup. Existing data was not seeded, migrated or deleted during the test suite.
- **Policies:** demonstration drafts, not legally reviewed. No legal or statutory tax compliance claim is made.
- **Browser coverage:** Chromium desktop/tablet/mobile viewport tests, not physical-device, Safari or Firefox certification. No production load test was performed.

## File changes

- Reworked `app.js`, `middleware.js`, `schema.js`, listing/user/review controllers and routers.
- Added `config.js`, booking controller/router, dashboard and support-page routes.
- Extended User, Listing and Review; added Booking, Payment, Notification and Contact models. Wishlist is embedded on User; MongoDB stores sessions.
- Added pricing, upload and notification/email utilities; replaced obsolete Cloudinary/Multer configuration.
- Updated EJS layout, navigation, footer, cards, listing details/forms, booking review/receipt, account recovery/settings and guest/host/admin pages.
- Updated local CSS/JS, favicon and original illustrated property placeholder. Removed superseded templates and unused map JavaScript.
- Replaced `init/index.js` with safe, repeatable seeding; added demo, migration, admin and syntax-check scripts.
- Added automated tests, `.env.example`, `README.md`, `IMPLEMENTATION.md`, this report, and updated package metadata/lockfile and ignore rules.

For setup commands and the complete demonstration guide, see `README.md`.


## December 8, 2026 portal completion pass

This pass preserved the existing Express/EJS/Mongoose application and the user's pre-existing working-tree changes. No Git commit was created. Development credentials are confined to ignored `.env.portals.local`; no requested passwords were found in tracked source searches.

### Implemented and corrected

- Requested development account emails/passwords applied after a verified BSON backup. Existing approved catalog and booking history preserved (6 approved properties, 6 bookings, 9 user records). Old marked demo identities remain suspended rather than deleting referenced records.
- Signup validates full name, terms, matching 10?128 character passwords, unique username/email, and forces the customer role. Optional email verification uses hashed, expiring, single-use links.
- Recovery supports all four portal aliases, private development email files, SMTP, 15-minute hashed tokens, atomic credential replacement/token consumption, concurrent replay rejection, correct role login redirects, and session revocation.
- Administrator creation supports permissions/status and mandatory first-login password replacement. Owner can initiate email resets; existing accounts' passwords are never displayed. Global middleware prevents forced-change accounts bypassing onboarding through another endpoint.
- Password changes require current-password verification and matching confirmation, revoke reset links and sessions, and require fresh login. Local owner recovery backs up first and never promotes another user.
- Admin Remember Me and portal Forgot Password links, owner profile navigation, customer name search, confirmed/cancelled booking sections, host property and booking histories, customer booking histories, total-property counts, and desktop sidebar collapse.
- Duplicate password visibility controls were consolidated into the existing shared theme script; accessible labels remain stable. Existing dark/light theme and responsive portal design retained.

### Files changed in this pass

`app.js`, `controllers/users.js`, `models/user.js`, `routes/user.js`, `routes/portals.js`, `utils/notify.js`, new `utils/password-policy.js`, `scripts/seed-portals.js`, `scripts/local-accounts.js`, new `scripts/recover-owner.js`, `scripts/verify-local.js`, `scripts/verify-portals-browser.js`, `public/js/theme.js`, new `public/js/passwords.js`, `public/js/portal.js`, `public/css/portal.css`, both layout templates, `views/users/auth.ejs`, `views/users/profile.ejs`, `views/users/recovery.ejs`, `views/portals/login.ejs`, `views/portals/admin-form.ejs`, `views/portals/dashboard.ejs`, all three test suites, `.gitignore`, `.env.example`, `README.md`, this report, and ignored `.env.portals.local`.

### Evidence and operations

- Syntax/template validation: 94 JavaScript/EJS files passed.
- Customer integration/browser suite: 19/19 passed, including responsive discovery, authentication and booking flow.
- Live owner/admin browser checks: 20 owner sections and 14 admin sections passed; cookies, password visibility, mobile navigation and logout passed; no browser runtime errors.
- Live requested owner/admin/host logins: each redirected to its dashboard and returned HTTP 200.
- Backup before requested credential rotation: `private-backups/b5ebe843-5e29-4ae4-b42f-26bf7910afde`. Startup makes an additional verified backup.
- Use `http://127.0.0.1:8080`. A separate pre-existing process listens on IPv6 localhost:8080 and was left untouched. Using localhost can reach that other application.
- Final combined suite: **34 passed, 0 failed, 0 skipped**, including browser tests (82.96 seconds). Full test output: ignored `test-results/final-suite.log`. Browser screenshots: ignored `test-results/`.

### Configuration and limits

See README for exact PowerShell startup, SMTP/local email and owner recovery commands. SMTP delivery to external mailboxes requires valid credentials and has not been tested here. Cloudinary requires its existing credentials for remote uploads. Production requires HTTPS, a stable strong session secret, a replica-set MongoDB, durable storage and rotated development credentials.

The existing checkout remains demonstration-only: simulated payments never become verified revenue. A real payment provider, webhook verification, and real refunds are not implemented. Revenue screens display stored booking/payment status and commission snapshots; they must not be interpreted as a real settlement ledger. The local recovery command is implemented but has not been exercised against the retained owner account, to avoid changing the requested password.

## Targeted owner/admin bug-fix pass � December 8, 2026

Scope: reproduce defects and make minimal corrections. No redesign, dependencies, account reseeding, migrations, password resets, or record deletions were performed against the retained database.

| Reproduced problem | Root cause | Correction and verification |
| --- | --- | --- |
| Notification search ignored its query | The database query filtered only by user | Apply the existing escaped search expression to message text; regression test passes |
| Host/customer history scope disappeared when searching or paging | Forms and page links retained only section/query/page | Preserve validated host/user IDs in hidden inputs and pagination links; scoped pagination regression passes |
| Suspicious-activity search ignored booking references | Aggregation never used the entered query | Filter duplicate groups by reference after grouping, preserving duplicate counts; regression passes |
| Old email-verification/recovery links survived email changes | Undefined values in an update do not remove MongoDB fields; portal/admin edits omitted invalidation | Explicitly clear verification/reset tokens and verified status when email changes, including owner edits to administrators; regression passes for all three paths |
| Portal recovery forms moved users to generic recovery; local delivery looked like external email | Shared form action/redirect was hardcoded; success text ignored transport mode and failure | Preserve portal form/return routes; explicitly label private local outbox delivery; use non-enumerating text that does not claim SMTP delivery; clear undelivered tokens on transport failure; route/local-outbox and simulated SMTP failure regressions pass |

Working features inspected and left unchanged: password hashing and authentication, account usernames/emails/passwords/roles, owner/admin authorization, CSRF and session middleware, Remember Me, login/logout redirects, approvals and administrator permissions, booking calculations/cancellation, catalog/discovery/wishlist, dashboard design, responsive layouts and the 36px theme switch.

Files modified in this pass:
- `controllers/users.js`
- `routes/portals.js`
- `routes/user.js`
- `utils/notify.js`
- `views/portals/dashboard.ejs`
- `views/users/recovery.ejs`
- `tests/portals.test.js`
- `scripts/verify-portals-browser.js`
- `VERIFICATION.md`

Validation:
- Before-fix isolated tests reproduced all five groups above; retained user data was not used for mutation tests.
- Final complete suite: **40 passed, 0 failed, 0 skipped**, including desktop/tablet/mobile browser tests, authentication/authorization, signup/recovery/password changes, approval/booking workflows and existing public discovery features. Duration: 111.46 seconds. Log: `test-results/bugfix-suite-final.log`.
- Syntax/EJS validation: **94 files passed**.
- Live browser tests: owner 20 sections, admin 14 sections; valid and invalid login, refresh persistence, Remember Me/session cookies, password visibility, desktop sidebar collapse, 36px theme control and persistence, mobile layout, navigation and logout passed. No browser runtime errors. Log: `test-results/bugfix-browser-final.log`.
- Final restarted backend produced no new errors during live browser verification.
- Private preservation fingerprints confirmed **9 user identities/credential pairs/roles, 6 complete property records (including image references), and 6 booking records unchanged**.
- Restart used the existing persistent database without calling seed or migration scripts.

Verified URLs: http://127.0.0.1:8080/owner/login and http://127.0.0.1:8080/admin/login.

Remaining configuration: real SMTP is absent. The running development instance uses `LOCAL_EMAIL_OUTBOX=true` and `NODE_ENV=development`; eligible recovery messages are private JSON files in ignored `private-mail/`, not externally sent or exposed through HTTP. Open the matching local file to test a reset link. Configure SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, EMAIL_FROM and canonical APP_URL for real delivery, then disable LOCAL_EMAIL_OUTBOX. Real SMTP delivery was not claimed or tested. Existing demonstration payment behavior is unchanged and outside this bug-fix scope.
