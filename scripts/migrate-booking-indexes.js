const mongoose = require('mongoose');
const config = require('../config');
const backup = require('./backup');
const { createBookingReference } = require('../utils/booking-reference');

async function migrateBookingIndexes(connection = mongoose.connection) {
  const bookingCollection = connection.db.collection('bookings');
  const indexes = await bookingCollection.indexes();
  const obsolete = indexes.find(index => index.name === 'bookingId_1' && index.unique === true && index.key?.bookingId === 1);
  if (!obsolete) {
    console.log('Confirmed bookingId_1 index is already absent.');
  } else {
    await bookingCollection.dropIndex('bookingId_1');
    console.log('Dropped obsolete unique bookings.bookingId_1 index.');
  }

  const missingReference = bookingCollection.find({
    $or: [{ reference: { $exists: false } }, { reference: null }, { reference: '' }]
  });
  let assigned = 0;
  for await (const booking of missingReference) {
    let reference;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = createBookingReference((booking.createdAt || booking._id.getTimestamp()).getFullYear());
      const collision = await bookingCollection.findOne({ reference: candidate }, { projection: { _id: 1 } });
      if (!collision) {
        reference = candidate;
        break;
      }
    }
    if (!reference) throw new Error('Could not generate a unique booking reference after five attempts.');
    const result = await bookingCollection.updateOne(
      { _id: booking._id, $or: [{ reference: { $exists: false } }, { reference: null }, { reference: '' }] },
      { $set: { reference } }
    );
    if (result.modifiedCount) assigned += 1;
  }

  const duplicates = await bookingCollection.aggregate([
    { $match: { reference: { $type: 'string' } } },
    { $group: { _id: '$reference', count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: 1 }
  ]).toArray();
  if (duplicates.length) throw new Error('Duplicate booking references exist. Resolve them before creating the unique index.');

  await require('../models/booking').createIndexes();
  console.log(`Booking index migration complete. Assigned ${assigned} missing booking references.`);
  return { droppedBookingIdIndex: Boolean(obsolete), assignedReferences: assigned };
}

async function run() {
  await mongoose.connect(config.mongoUrl, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  const backupPath = await backup(mongoose.connection);
  console.log(`Verified backup: ${backupPath}`);
  await migrateBookingIndexes(mongoose.connection);
}

if (require.main === module) {
  run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => mongoose.disconnect());
}

module.exports = { migrateBookingIndexes };
