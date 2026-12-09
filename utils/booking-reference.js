const crypto = require('node:crypto');

function createBookingReference(year = new Date().getFullYear()) {
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `NV-${year}-${suffix}`;
}

module.exports = { createBookingReference };
