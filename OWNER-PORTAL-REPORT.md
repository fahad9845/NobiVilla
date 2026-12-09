# Owner portal implementation report — 9 December 2026

## Verified local entry point

Open **http://127.0.0.1:8080/owner/login**. The persistent local development application is running on port 8080.

The selected local database contains exactly one `superadmin`: username `nobiowner`, email `fahadshaikh16020@gmail.com`, active/not suspended, with a valid salted password hash. Authentication with the existing configured development password succeeded. Its password was not changed. Email verification is currently **false**; owner email recovery intentionally requires verification first. The administrator and host logins also returned their dashboards successfully.

## Confirmed causes and fixes

1. The database selected by the existing `.env` is named `test` and did not contain `nobiowner`. The persistent development runner uses a separate local database. The user selected that local database; the source database and `.env` connection were not replaced.
2. Session storage previously captured the database URL when configuration loaded. A subsequently selected application connection could use a different database. Sessions now use the application's connected MongoDB client and database. Earlier test runs could therefore write session records to the configuration-selected database; the corrected runner isolates sessions along with its test data. No source customer/property/booking records were reset.
3. Historical sessions encrypted with a retired secret could break session enumeration. The Security Center now asks the existing session store to decode records individually and excludes unreadable records.
4. Owner recovery did not require verified email; recovery-email editing could replace the privileged address without proving ownership. Recovery now requires verification. Address changes require the current password, leave the existing address active, and take effect only after a single-use verification link sent to the proposed address. Changing the address revokes sessions.
5. Named owner routes, email diagnostics and the Security Center were missing. These now connect to protected functional pages or existing management sections.
6. SMTP recreated its transporter for each message and exposed raw verification errors. It now reuses transport, enforces TLS/STARTTLS and certificate validation, limits connection timeouts, and records sanitized status without message bodies or reset tokens.
7. Non-remembered logins lacked a clear short cookie lifetime. They now last eight hours; Remember Me lasts seven days. Passport's existing session regeneration and auth-version revocation are retained.
8. The alert dismiss control lacked portal-specific absolute positioning. It is now a 24px dismiss button at the top right.

There was no evidence of double hashing or a broken local password hash. The existing password implementation was retained.

## Functionality checklist

| Area | Implemented/verified behavior and limits |
| --- | --- |
| Login and authorization | Username/email authentication, generic invalid-credential response, CSRF, rate limiting, suspended-session rejection, owner/admin/customer separation, logout |
| Recovery | Verified owner email required, 15-minute hashed tokens, atomic single-use reset, expired/reused token rejection, old-password rejection, session revocation, local recovery command |
| Change password | Current-password verification, confirmation, hashing, audit, session revocation; pending recovery-email verification is invalidated |
| Security Center | Active decryptable sessions, recent/failed portal activity, email verification, logout other/all devices with password verification |
| Administrators | Create/edit permissions, suspend/reactivate/revoke, invitation email, reset initiation, forced temporary-password change, activity history; sensitive access changes require authentication within five minutes or the current password |
| Host applications | Existing review, approval/rejection, information requests, private verification documents and host suspension retained |
| Properties | Existing creation/editing, images, pricing, amenities, availability, owner approvals, publishing/unpublishing/archiving retained; public catalog preservation covered by regression tests |
| Customers | Search, paging, active/suspended filtering, verification state, booking counts and booking-history links |
| Bookings | Existing verification/cancellation/history and transactional overlap protection retained; date/status filtering and owner CSV export added. Export is capped at 5,000 records and avoids spreadsheet formula injection |
| Dashboard/reports | Database counts and six existing charts, date filtering, overview drill-down links, open complaints and duplicate booking group totals |
| Payments/revenue/commission | Existing actual record views and immutable booking commission snapshots retained. Demo payments are excluded from verified revenue. No payment gateway or real refund execution is implemented |
| Offers | Existing listing discounts retained; coupon codes support percentage/fixed discounts, minimum total, validity dates, activation, usage limit and usage history totals. Eligibility is server-side; redemption is transactional at confirmation. Cancellation does not restore uses |
| Complaints | Existing investigation/resolution actions plus active operator assignment and persisted resolution history |
| Suspicious activity | Existing duplicate-booking review plus repeated failed-login signals. Signals are not a fraud determination. There is no separate full fraud-case management product |
| Notifications | Database-backed notifications, unread count, individual/all-read actions, search and relevant links. Optional helper-generated owner notification email can be disabled; security/recovery mail remains enabled |
| Email settings | Server-side configuration summary, connection test, explicitly selected verified owner test recipient with password confirmation, optional notification preference, sanitized connection/delivery history |
| Profile/settings | Display name, username/account metadata, phone, HTTPS photo URL, verified email change; platform name/logo/contact/support text and additional booking/cancellation policy text. Policy text does not change enforcement logic |
| Appearance | Existing forest-green/coral design and small persistent theme switch retained. Desktop/mobile checks cover existing app screens and the new security/email/coupon pages |

Customer accounts retain the compatible legacy internal role name `user`; public signup cannot choose elevated roles. No bulk role migration was performed.

## Tests and evidence

- Full automated suite after the MongoDB patch: **48 passed, 0 failed, 0 skipped**, with `BROWSER_TESTS=true`.
- `npm run check`, `npm run lint`, and `npm run build` succeeded. These scripts check JavaScript syntax and compile EJS; this project has no frontend bundle build.
- Added focused integration coverage for owner-route protection, session revocation, verified recovery eligibility, simultaneous token consumption, recovery-address proof, coupon concurrency, settings, filters and export.
- Existing regression suites cover property preservation, host/admin restrictions, booking concurrency, commission snapshots, customer authentication, search/discovery, wishlist, planning, reviews, theme and responsive layouts.
- Local owner/admin/host logins were verified without resetting their passwords.
- New owner security/email/coupon pages passed browser checks at 1440px and 390px, with no page exceptions or horizontal overflow. Screenshots are in ignored `test-results/owner-*.png`; the security mobile and email desktop images were visually inspected.
- Real SMTP was **not configured or tested**. `verifyEmailConfig()` returned `{ configured: true, mode: 'local-outbox', verified: true }`, which verifies only local test mode. No automated emails were sent to real recipients.
- SMTP TLS options and failure handling were tested using mocks. Recovery/verification mail was generated in the private local outbox for isolated test accounts. Automated reset tests did not change the actual owner's password.

## Database and preservation

New collections/models: `Offer` for coupon configuration/use counts and `EmailEvent` for sanitized email metadata. Existing models were extended: User (last login, pending verified email, optional email preference, photo URL), Booking (coupon snapshot), Complaint (assignment/history), AdminActivity (actor role/result), PlatformSetting (branding/contact/policy fields).

Reset tokens remain hashed fields on the existing User model; sessions continue using connect-mongo. No duplicate password/session implementation was introduced. These are additive changes; existing passwords, properties, bookings and reviews were not reset. The development runner backs up before its additive seed. The final startup backup is under `private-backups/d230140d-4c50-44df-8dcb-41ed4e660a55/` (additional test/startup backups also exist).

## Windows commands

Normal selected local development startup (stop an already running instance with Ctrl+C first):

```powershell
cd "C:\Users\uzaif\OneDrive\Desktop\TEMP\NobiVilla"
$env:NODE_ENV = 'development'
npm run accounts:start
```

The ignored `.env.portals.local` already contains development seed settings. Rerunning preserves changed passwords. Do not use `--rotate-requested` unless deliberately restoring development credentials. `npm start` uses `.env` and is a different database-selection path.

Explicit owner creation against a separately configured database:

```powershell
# Set the intended MONGODB_URI and environment first.
$env:OWNER_USERNAME = 'nobiowner'
$env:OWNER_EMAIL = 'your-owner-address@example.com'
$ownerSecret = Read-Host 'Unique owner password' -AsSecureString
$env:OWNER_PASSWORD = [System.Net.NetworkCredential]::new('', $ownerSecret).Password
try { npm run owner:bootstrap } finally { Remove-Item Env:OWNER_PASSWORD }
```

Bootstrap preserves an existing matching owner and refuses identity conflicts. Production requires a unique password of at least 16 characters; default development credentials are rejected. No owner signup endpoint was added.

Emergency local owner recovery, with the selected local database running:

```powershell
$env:NODE_ENV = 'development'
$env:MONGODB_URI = 'mongodb://127.0.0.1:56499/nobivilla_local_dev?replicaSet=nvLocal'
$ownerSecret = Read-Host 'New owner password' -AsSecureString
$env:OWNER_RECOVERY_PASSWORD = [System.Net.NetworkCredential]::new('', $ownerSecret).Password
try { npm run owner:recover } finally { Remove-Item Env:OWNER_RECOVERY_PASSWORD }
```

Recovery backs up, updates only the existing owner, and revokes old sessions and pending recovery/verification links. It is an operator command, not a public HTTP endpoint.

## Email setup

Keep secrets in ignored server environment configuration. Use the existing README Gmail variables: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, sender in `SMTP_USER`/`MAIL_FROM_EMAIL`, and a Google App Password in `SMTP_PASS`. Port 465 instead requires `SMTP_SECURE=true`. Never use the ordinary account password. Set `APP_URL` to the actual origin; production requires HTTPS.

For real SMTP testing, explicitly set `LOCAL_EMAIL_OUTBOX=false` in the environment loaded by the selected runner, restart, and use **Owner → Email Settings → Test SMTP Connection**. Verify the owner address through **Security Center → Send verification link** before recovery/test delivery. A test email requires selecting the verified owner recipient and entering the current password. Provider acceptance does not prove inbox delivery.

For development, retain `LOCAL_EMAIL_OUTBOX=true`. Mail is stored in ignored `private-mail/`, never served over HTTP. Owner recovery links now use `/owner/reset-password?token=...`; verification links use `/verify-email/...`. Do not paste tokens into logs or public reports.

## Dependency security and remaining requirements

MongoDB driver was pinned to **6.22.0** via an override, addressing [the timeout/reply advisory](https://github.com/advisories/GHSA-77w5-j825-v4qm). The driver 6.x line remains affected by [the SRV validation advisory](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c); standard `mongodb://` explicit-host connections are the published workaround. Production startup now rejects `mongodb+srv://` with this driver. The selected local database uses the unaffected standard URI.

`npm audit` is therefore **not clean**. Full SRV support requires a compatible newer Node/driver/Mongoose stack (patched driver 7.8+), followed by migration testing. No forced downgrade or untested major upgrade was applied. OneDrive read-only attributes initially blocked the dependency patch; the MongoDB package attributes were cleared and installation succeeded. npm left an ignored temporary cleanup directory; it does not affect the resolved driver.

Remaining external/advanced work: real SMTP credentials and owner email verification, production HTTPS/session secrets/explicit-host database configuration, payment-provider integration and confirmed refunds, and TOTP/recovery codes. Two-factor authentication is explicitly shown as not configured. The app does not claim production certification or complete fraud-case automation. Profile photos and logos accept HTTPS URLs; a dedicated owner photo-upload flow and maintenance mode were not added.

## Files changed in this pass

Frontend: `public/css/portal.css`; `views/portals/{dashboard,admin-form,tools,coupons,platform}.ejs`; `views/users/recovery.ejs`; `views/bookings/{new,detail}.ejs`; `views/listings/show.ejs`; `views/includes/navbar.ejs`; `views/pages/info.ejs`.

Backend/configuration: `app.js`, `config.js`, `controllers/{users,booking}.js`, `routes/{portals,hosting,owner-tools}.js`, `utils/{notify,offers,owner-reauth}.js`, `models/{user,booking,audit,complaint,settings,email-event,offer}.js`, `.env.example`, `package.json`, `package-lock.json`.

Operations/tests/documentation: `scripts/{bootstrap-owner,recover-owner,verify-owner-tools-browser}.js`, `tests/auth-repair.test.js`, `README.md`, this report. The workspace already contained extensive staged and unstaged changes; they were retained, not reset or committed.
