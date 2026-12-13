const Notification = require('../models/notification');
const nodemailer = require('nodemailer');
const config = require('../config');

async function notify(user, message, href, eventKey) {
  const result = eventKey
    ? await Notification.updateOne({ eventKey }, { $setOnInsert: { user, message, href } }, { upsert: true })
    : await Notification.create({ user, message, href });
  if ((!eventKey || result.upsertedCount) && emailConfigured()) {
    const administrator = await require('../models/user').findOne({_id:user,role:'admin',suspended:false,emailVerified:true,optionalEmails:{$ne:false}});
    if (administrator) {
      try { await sendTemplated(administrator.email,'NobiVilla administrator notification',{heading:'Platform update',bodyLines:[message],ctaLabel:'Open administrator dashboard',ctaUrl:config.baseUrl+'/admin/dashboard'}); }
      catch { /* Persisted notification remains available even if delivery fails. */ }
    }
  }
  return result;
}

function localMail() {
  return process.env.NODE_ENV !== 'production' && process.env.LOCAL_EMAIL_OUTBOX === 'true';
}

function smtpReadiness() {
  const user = process.env.SMTP_USER || process.env.EMAIL || '';
  const pass = process.env.SMTP_PASS || process.env.EMAIL_PASS || '';
  const portValue = process.env.SMTP_PORT || '587';
  const port = Number(portValue);
  const secureValue = process.env.SMTP_SECURE;
  const secure = secureValue === undefined || secureValue === '' ? port === 465 : secureValue === 'true';
  const missing = [];
  if (!user) missing.push('SMTP_USER (or legacy EMAIL)');
  if (!pass) missing.push('SMTP_PASS (or legacy EMAIL_PASS)');
  if (!Number.isInteger(port) || ![465, 587].includes(port)) return { user, pass, host: process.env.SMTP_HOST || (user || pass ? 'smtp.gmail.com' : ''), port, secure, missing, error: 'SMTP_PORT must be 465 or 587.' };
  if (secureValue && !['true', 'false'].includes(secureValue)) return { user, pass, host: process.env.SMTP_HOST || (user || pass ? 'smtp.gmail.com' : ''), port, secure, missing, error: 'SMTP_SECURE must be true or false.' };
  if (secure !== (port === 465)) return { user, pass, host: process.env.SMTP_HOST || (user || pass ? 'smtp.gmail.com' : ''), port, secure, missing, error: 'Use SMTP_PORT=587 with SMTP_SECURE=false, or SMTP_PORT=465 with SMTP_SECURE=true.' };
  const host = process.env.SMTP_HOST || (user || pass ? 'smtp.gmail.com' : '');
  if (!host) missing.push('SMTP_HOST');
  return { user, pass, host, port, secure, missing, error: '' };
}

function emailProvider() {
  const explicit = String(process.env.EMAIL_PROVIDER || '').trim().toLowerCase();
  if (explicit === 'brevo' || explicit === 'smtp') return explicit;
  if (process.env.NODE_ENV === 'production' && process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.BREVO_API_KEY && !process.env.SMTP_HOST && !process.env.SMTP_USER && !process.env.EMAIL) return 'brevo';
  return 'smtp';
}

function brevoReadiness() {
  const apiKey = process.env.BREVO_API_KEY || '';
  const senderEmail = process.env.EMAIL_FROM || process.env.MAIL_FROM_EMAIL || process.env.SMTP_USER || process.env.EMAIL || '';
  const senderName = (process.env.EMAIL_FROM_NAME || process.env.MAIL_FROM_NAME || 'NobiVilla').replace(/["\r\n]/g, '').trim() || 'NobiVilla';
  const missing = [];
  if (!apiKey) missing.push('BREVO_API_KEY');
  if (!senderEmail) missing.push('EMAIL_FROM');
  return { apiKey, senderEmail, senderName, missing, error: '' };
}

function emailConfigured() {
  if (localMail()) return true;
  if (emailProvider() === 'brevo') return !brevoReadiness().missing.length;
  const settings = smtpReadiness();
  return !settings.missing.length && !settings.error;
}

function smtpOptions() {
  const settings = smtpReadiness();
  if (settings.missing.length || settings.error) throw new Error('SMTP configuration is incomplete or invalid.');
  return {
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    requireTLS: !settings.secure,
    tls: { rejectUnauthorized: true },
    connectionTimeout: 10000,
    socketTimeout: 15000,
    auth: { user: settings.user, pass: settings.pass }
  };
}

let transporter, transportKey;
function transport() {
  const options = smtpOptions();
  const key = JSON.stringify(options);
  if (!transporter || key !== transportKey) {
    transporter = nodemailer.createTransport(options);
    transportKey = key;
  }
  return transporter;
}

function fromAddress() {
  const address = process.env.MAIL_FROM_EMAIL || process.env.EMAIL_FROM || process.env.SMTP_USER || process.env.EMAIL;
  const name = (process.env.EMAIL_FROM_NAME || process.env.MAIL_FROM_NAME || 'NobiVilla').replace(/["\r\n]/g, '').trim();
  if (!address) return undefined;
  if ((process.env.MAIL_FROM_EMAIL || process.env.EMAIL_FROM) && name) return `"${name}" <${address}>`;
  return address;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderEmailTemplate({ heading, bodyLines = [], ctaLabel, ctaUrl, footerNote }) {
  const safeLines = bodyLines.filter(Boolean);
  const textParts = [heading, '', ...safeLines];
  if (ctaLabel && ctaUrl) textParts.push('', `${ctaLabel}: ${ctaUrl}`);
  if (footerNote) textParts.push('', footerNote);
  textParts.push('', 'NobiVilla · Thoughtful stays');

  const html = `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:24px;background:#f8f7f4;font-family:'Segoe UI',Arial,sans-serif;color:#1c2421;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dce3dd;border-radius:14px;overflow:hidden;">
    <div style="background:#12372A;color:#ffffff;padding:20px 26px;font-size:20px;font-weight:700;">NobiVilla<span style="color:#D94A4A;">.</span></div>
    <div style="padding:26px;">
      <h1 style="margin:0 0 14px;font-size:22px;color:#12372A;">${escapeHtml(heading)}</h1>
      ${safeLines.map(line => `<p style="margin:0 0 12px;line-height:1.6;color:#243a32;">${escapeHtml(line)}</p>`).join('')}
      ${ctaLabel && ctaUrl ? `<p style="margin:22px 0;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#D94A4A;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;">${escapeHtml(ctaLabel)}</a></p>` : ''}
      ${ctaUrl ? `<p style="margin:12px 0 0;font-size:12px;color:#63736a;word-break:break-all;">Or open this link: ${escapeHtml(ctaUrl)}</p>` : ''}
      ${footerNote ? `<hr style="border:0;border-top:1px solid #e5e8e2;margin:22px 0 14px;"><p style="margin:0;font-size:12px;color:#63736a;">${escapeHtml(footerNote)}</p>` : ''}
    </div>
  </div>
</body></html>`;
  return { text: textParts.join('\n'), html };
}

async function deliverViaBrevo(to, subject, text, html) {
  const { apiKey, senderEmail, senderName, missing } = brevoReadiness();
  if (missing.length) throw new Error('Brevo configuration is incomplete.');
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'content-type': 'application/json',
      accept: 'application/json'
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email: to }],
      subject,
      textContent: text,
      ...(html ? { htmlContent: html } : {})
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Brevo API rejected request (${response.status}).`);
  const payload = await response.json().catch(() => ({}));
  if (!payload?.messageId) throw new Error('Brevo API did not return a messageId.');
  return true;
}

async function deliver(to, subject, text, html) {
  if (!emailConfigured()) return false;
  if (localMail()) {
    const fs = require('node:fs/promises');
    const path = require('node:path');
    const directory = path.join(__dirname, '../private-mail');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(
      path.join(directory, `${require('node:crypto').randomUUID()}.json`),
      JSON.stringify({ to, subject, text, ...(html ? { html } : {}), sentAt: new Date().toISOString() }, null, 2),
      { mode: 0o600, flag: 'wx' }
    );
    return true;
  }
  if (emailProvider() === 'brevo') {
    return deliverViaBrevo(to, subject, text, html);
  }
  const info = await transport().sendMail({
    from: fromAddress(),
    to,
    subject,
    text,
    ...(html ? { html } : {})
  });
  if (info && Array.isArray(info.rejected) && info.rejected.length > 0 && (!Array.isArray(info.accepted) || !info.accepted.length)) {
    throw new Error('Mail server rejected recipient.');
  }
  return true;
}

async function email(to, subject, text, html) {
  let status, error;
  try {
    const sent = await deliver(to, subject, text, html);
    status = !sent ? 'Not Configured' : localMail() ? 'Local Outbox' : 'Email Accepted by Provider';
    return sent;
  } catch (err) {
    status = 'Delivery Failed'; error = 'Email delivery failed. Check server configuration.';
    throw new Error(error);
  } finally {
    // Never persist message bodies, reset links, SMTP errors, or credentials.
    if (require('mongoose').connection.readyState === 1) {
      try { await require('../models/email-event').create({ recipient:to, status, error }); }
      catch { console.error('Email status recording unavailable.'); }
    }
  }
}

async function verifyEmailConfig() {
  if (localMail()) return { configured: true, mode: 'local-outbox', verified: true };
  if (emailProvider() === 'brevo') {
    const settings = brevoReadiness();
    if (settings.missing.length) {
      return { configured: false, mode: 'brevo', verified: false, missing: settings.missing };
    }
    try {
      const response = await fetch('https://api.brevo.com/v3/account', {
        headers: { 'api-key': settings.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) {
        return {
          configured: true,
          mode: 'brevo',
          verified: false,
          error: response.status === 401 ? 'Brevo API key was rejected.' : `Brevo verification failed (${response.status}).`
        };
      }
      return { configured: true, mode: 'brevo', verified: true };
    } catch {
      return { configured: true, mode: 'brevo', verified: false, error: 'Brevo API could not be reached. Check network access.' };
    }
  }
  const settings = smtpReadiness();
  if (settings.missing.length || settings.error) {
    return {
      configured: false,
      mode: 'none',
      verified: false,
      missing: settings.missing,
      ...(settings.error ? { error: settings.error } : {})
    };
  }
  try {
    await transport().verify();
    return { configured: true, mode: 'smtp', verified: true };
  } catch (err) {
    const code = String(err?.code || '').toUpperCase();
    const responseCode = Number(err?.responseCode || 0);
    const error = code === 'EAUTH' || responseCode === 535
      ? 'SMTP authentication failed. Check the sender address and Google App Password.'
      : ['ETIMEDOUT', 'ESOCKET', 'ECONNECTION'].includes(code)
        ? 'SMTP connection timed out or was refused. Check outbound access to the configured SMTP port.'
        : ['ENOTFOUND', 'EHOSTUNREACH'].includes(code)
          ? 'SMTP host could not be reached. Check the host name and network access.'
          : ['CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(code)
            ? 'SMTP TLS certificate validation failed. Check the system clock and SMTP host.'
            : 'SMTP verification failed. Check the host, port, TLS mode, and sender credentials.';
    return { configured: true, mode: 'smtp', verified: false, error };
  }
}

async function sendTemplated(to, subject, templateInput) {
  if (!to || !emailConfigured()) return false;
  const { text, html } = renderEmailTemplate(templateInput);
  return email(to, subject, text, html);
}

const nameOf = user => user?.displayName || user?.username || 'Traveler';

async function sendWelcomeEmail(user) {
  return sendTemplated(user?.email, 'Welcome to NobiVilla', {
    heading: `Welcome, ${nameOf(user)}!`,
    bodyLines: [
      'Your NobiVilla account is active and ready to explore curated villas, retreats, and unique stays.',
      'You can manage your profile, saved wishlist, and upcoming trips anytime from your dashboard.'
    ],
    ctaLabel: 'Explore NobiVilla',
    ctaUrl: `${config.baseUrl}/listings`
  });
}

async function sendVerificationEmail(user, verifyUrl) {
  return sendTemplated(user?.email, 'Verify your NobiVilla email', {
    heading: 'Verify your email address',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      'Confirm your email address using the single-use verification link below. This link expires in 24 hours.'
    ],
    ctaLabel: 'Verify Email',
    ctaUrl: verifyUrl,
    footerNote: 'If you did not create a NobiVilla account, you can safely ignore this message.'
  });
}

async function sendForgotPasswordEmail(user, resetUrl) {
  return sendTemplated(user?.email, 'Reset your NobiVilla password', {
    heading: 'Reset Your Password',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      'Use the single-use link below within 15 minutes to choose a new password.'
    ],
    ctaLabel: 'Reset My Password',
    ctaUrl: resetUrl,
    footerNote: 'This link expires in 15 minutes. If you did not request a password reset, ignore this message; your current password remains unchanged.'
  });
}

async function sendPasswordResetConfirmationEmail(user) {
  return sendTemplated(user?.email, 'Your NobiVilla password was updated', {
    heading: 'Password updated successfully',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      'Your NobiVilla password was changed and all previous login sessions have been signed out for your security.'
    ],
    ctaLabel: 'Sign In',
    ctaUrl: `${config.baseUrl}${require('./password-policy').loginPath(user || {})}`,
    footerNote: 'If you did not authorize this change, contact the platform administrator immediately.'
  });
}

async function sendBookingRequestConfirmationEmail(user, booking) {
  const ref = booking?.reference || booking?.id || '';
  return sendTemplated(user?.email, `Booking request submitted (${ref})`, {
    heading: 'Your booking request was submitted',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `We received your demo booking request ${ref} for ${booking?.title || 'your stay'}.`,
      'Our team will verify availability and notify you once confirmed. No real payment was collected.'
    ],
    ctaLabel: 'View Booking Request',
    ctaUrl: `${config.baseUrl}/bookings/${booking?.id || ''}`
  });
}

async function sendPartnerBookingRequestEmail(user, booking) {
  const ref = booking?.reference || booking?.id || '';
  return sendTemplated(user?.email, `New booking request (${ref})`, {
    heading: 'A new booking request needs your review',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Booking ${ref} for ${booking?.title || 'your property'} is awaiting your decision.`,
      `Dates: ${formatDate(booking?.checkIn)} to ${formatDate(booking?.checkOut)}${booking?.guests ? ` · ${booking.guests} guests` : ''}.`,
      'Review the request in your NobiVilla Partner Portal.'
    ],
    ctaLabel: 'Review Booking',
    ctaUrl: `${config.baseUrl}/partner/dashboard?section=bookings`
  });
}

const formatDate = value => (value ? new Date(value).toISOString().slice(0, 10) : 'Not recorded');
const formatMoney = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value || 0);

async function sendBookingApprovalEmail(user, booking) {
  const ref = booking?.reference || booking?.bookingId || booking?.id || '';
  const total = booking?.pricing?.total ?? booking?.totalAmount ?? 0;
  return sendTemplated(user?.email, `NobiVilla booking confirmation (${ref})`, {
    heading: 'Booking confirmed',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Your booking ${ref} for ${booking?.title || 'your stay'}${booking?.location ? ` (${booking.location})` : ''} is confirmed.`,
      `Dates: ${formatDate(booking?.checkIn)} to ${formatDate(booking?.checkOut)}${booking?.guests ? ` · ${booking.guests} guests` : ''}.`,
      `Total: ${formatMoney(total)} (simulated checkout — no real payment was collected).`,
      'View details and your printable receipt in your NobiVilla account.'
    ],
    ctaLabel: 'View Booking Receipt',
    ctaUrl: `${config.baseUrl}/bookings/${booking?.id || ''}`
  });
}

async function sendBookingRejectionEmail(user, booking, reason) {
  const ref = booking?.reference || booking?.id || '';
  return sendTemplated(user?.email, `Booking request update (${ref})`, {
    heading: 'Booking request could not be approved',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Your booking request ${ref} for ${booking?.title || 'your stay'} was declined.`,
      reason ? `Reason: ${reason}` : ''
    ],
    ctaLabel: 'View Details',
    ctaUrl: `${config.baseUrl}/bookings/${booking?.id || ''}`
  });
}

async function sendBookingCancellationEmail(user, booking, reason, cancelledBy = 'account holder') {
  const ref = booking?.reference || booking?.id || '';
  const initiator = cancelledBy === 'partner' ? 'the property partner' : cancelledBy === 'user' ? 'you' : 'the administrator';
  return sendTemplated(user?.email, `Booking cancelled (${ref})`, {
    heading: 'Booking cancelled',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Booking ${ref} for ${booking?.title || 'your stay'} was cancelled by ${initiator}.`,
      reason ? `Reason: ${reason}` : '',
      'No real refund is due because demonstration checkout collects no money.'
    ],
    ctaLabel: 'View Booking',
    ctaUrl: `${config.baseUrl}/bookings/${booking?.id || ''}`
  });
}

async function sendPartnerBookingCancellationEmail(user, booking, reason) {
  const ref = booking?.reference || booking?.id || '';
  return sendTemplated(user?.email, `Booking cancelled by customer (${ref})`, {
    heading: 'A customer cancelled a booking',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Booking ${ref} for ${booking?.title || 'your property'} was cancelled by the customer.`,
      reason ? `Reason: ${reason}` : '',
      'The reserved dates have been released.'
    ],
    ctaLabel: 'View Booking Requests',
    ctaUrl: `${config.baseUrl}/partner/dashboard?section=bookings`
  });
}

async function sendHostApplicationSubmissionEmail(user, application) {
  return sendTemplated(user?.email, 'NobiVilla host application received', {
    heading: 'Host application submitted',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Your host application (Reference: ${application?.reference || ''}) has been received and is awaiting review by the platform owner.`,
      'You can track your status and upload verification documents from the Become a Host page.'
    ],
    ctaLabel: 'Check Application Status',
    ctaUrl: `${config.baseUrl}/become-host`
  });
}

async function sendHostApplicationApprovalEmail(user, application, reason) {
  return sendTemplated(user?.email, 'Your NobiVilla host application was approved', {
    heading: 'Welcome as a NobiVilla Host!',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Your host application (${application?.reference || ''}) has been approved by the platform owner.`,
      reason ? `Reviewer note: ${reason}` : '',
      'You can now sign in to the Host Portal and submit properties for review.'
    ],
    ctaLabel: 'Open Host Dashboard',
    ctaUrl: `${config.baseUrl}/host/dashboard`
  });
}

async function sendHostApplicationRejectionEmail(user, application, reason) {
  return sendTemplated(user?.email, 'Update on your NobiVilla host application', {
    heading: 'Host application decision',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Your host application (${application?.reference || ''}) was not approved at this time.`,
      reason ? `Reason: ${reason}` : ''
    ],
    ctaLabel: 'View Application',
    ctaUrl: `${config.baseUrl}/become-host`
  });
}

async function sendPropertyApprovalEmail(owner, listing, reason) {
  return sendTemplated(owner?.email, `Property approved: ${listing?.title || ''}`, {
    heading: 'Your property is now published!',
    bodyLines: [
      `Hello ${nameOf(owner)},`,
      `Your property "${listing?.title || ''}" has been approved and is now live on NobiVilla.`,
      reason ? `Note: ${reason}` : ''
    ],
    ctaLabel: 'View Property',
    ctaUrl: `${config.baseUrl}/listings/${listing?.id || ''}`
  });
}

async function sendPropertyRejectionEmail(owner, listing, reason) {
  return sendTemplated(owner?.email, `Property review update: ${listing?.title || ''}`, {
    heading: 'Property not published',
    bodyLines: [
      `Hello ${nameOf(owner)},`,
      `Your property "${listing?.title || ''}" was declined during review.`,
      reason ? `Reason: ${reason}` : ''
    ],
    ctaLabel: 'Manage Properties',
    ctaUrl: `${config.baseUrl}/host/dashboard`
  });
}

async function sendPartnerApplicationEmail(user, application) {
  return sendTemplated(user?.email, 'NobiVilla Property Partner application received', {
    heading: 'Your application was submitted',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Your application (${application?.applicationId || ''}) for ${application?.businessName || 'your business'} has been received.`,
      'An administrator will review it. You can check the latest status from your Partner Login.'
    ],
    ctaLabel: 'Check Application Status',
    ctaUrl: `${config.baseUrl}/partner/application-status`
  });
}

async function sendPartnerDecisionEmail(user, application) {
  const approved = application?.status === 'Approved';
  return sendTemplated(user?.email, `NobiVilla partner application: ${application?.status || 'updated'}`, {
    heading: approved ? 'Your partner application was approved' : 'Update on your partner application',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `Your application (${application?.applicationId || ''}) is now ${application?.status || 'updated'}.`,
      application?.decisionReason ? `Administrator note: ${application.decisionReason}` : '',
      approved ? 'You can now sign in and submit properties for administrator approval.' : 'Sign in to view your application status.'
    ],
    ctaLabel: approved ? 'Open Partner Dashboard' : 'View Application Status',
    ctaUrl: `${config.baseUrl}${approved ? '/partner/dashboard' : '/partner/application-status'}`
  });
}

async function sendPartnerPropertyDecisionEmail(user, listing) {
  const approved = listing?.status === 'approved';
  return sendTemplated(user?.email, `NobiVilla property review: ${listing?.title || ''}`, {
    heading: approved ? 'Your property is now published' : 'Property review update',
    bodyLines: [
      `Hello ${nameOf(user)},`,
      `"${listing?.title || 'Your property'}" is now ${listing?.status || 'updated'}.`,
      listing?.moderationReason ? `Administrator note: ${listing.moderationReason}` : '',
      approved ? 'It is now visible in public listings and available for customer bookings.' : 'Review the note and resubmit your corrected listing.'
    ],
    ctaLabel: 'Manage Properties',
    ctaUrl: `${config.baseUrl}/partner/dashboard?section=properties`
  });
}

async function sendAdministratorInvitationEmail(adminUser, loginUrl = `${config.baseUrl}/admin/login`) {
  return sendTemplated(adminUser?.email, 'NobiVilla Administrator Account Invitation', {
    heading: 'Administrator access granted',
    bodyLines: [
      `Hello ${nameOf(adminUser)},`,
      `An administrator account (${adminUser?.username || ''}) has been created for you on NobiVilla.`,
      'Sign in using your temporary password provided by the platform owner. You will be asked to choose a new password upon first login.'
    ],
    ctaLabel: 'Open Administrator Portal',
    ctaUrl: loginUrl
  });
}

module.exports = {
  notify,
  email,
  emailConfigured,
  localMail,
  verifyEmailConfig,
  renderEmailTemplate,
  sendWelcomeEmail,
  sendVerificationEmail,
  sendForgotPasswordEmail,
  sendPasswordResetConfirmationEmail,
  sendBookingRequestConfirmationEmail,
  sendPartnerBookingRequestEmail,
  sendBookingApprovalEmail,
  sendBookingRejectionEmail,
  sendBookingCancellationEmail,
  sendPartnerBookingCancellationEmail,
  sendHostApplicationSubmissionEmail,
  sendHostApplicationApprovalEmail,
  sendHostApplicationRejectionEmail,
  sendPropertyApprovalEmail,
  sendPropertyRejectionEmail,
  sendPartnerApplicationEmail,
  sendPartnerDecisionEmail,
  sendPartnerPropertyDecisionEmail,
  sendAdministratorInvitationEmail
};
