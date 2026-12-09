require('dotenv').config();
const mail = require('../utils/notify');

async function main() {
  const result = await mail.verifyEmailConfig();
  if (result.mode === 'local-outbox') {
    console.log('Email mode: local outbox. No SMTP connection or external email was used.');
    return;
  }
  if (!result.configured) {
    console.error('Email is not configured. Missing or invalid settings:', (result.missing || []).join(', ') || result.error);
    if (result.error) console.error(result.error);
    process.exitCode = 1;
    return;
  }
  if (!result.verified) {
    console.error(result.error || 'SMTP verification failed. Check the email configuration.');
    process.exitCode = 1;
    return;
  }
  const port = process.env.SMTP_PORT || '587';
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const secure = process.env.SMTP_SECURE || (port === '465' ? 'true' : 'false');
  console.log(`SMTP verified: ${host}:${port} (${secure === 'true' ? 'implicit TLS' : 'STARTTLS'}). No email was sent.`);
}

main().catch(() => {
  console.error('Email diagnostic failed. Check SMTP host, port, TLS mode, credentials, and network access.');
  process.exitCode = 1;
});
