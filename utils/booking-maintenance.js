const Booking = require('../models/booking');

async function completeStays() {
  const now = new Date();
  return Promise.all(['confirmed', 'checked-in'].map(previousStatus => Booking.updateMany(
    { status: previousStatus, checkOut: { $lte: now } },
    {
      $set: { status: 'completed' },
      $push: {
        history: {
          previousStatus,
          status: 'completed',
          reason: 'Automatically completed after check-out.',
          at: now
        }
      }
    }
  )));
}

module.exports = { completeStays };
