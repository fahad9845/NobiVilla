const config = require('../config');
const mongoose = require('mongoose');
const User = require('../models/user');
const Listing = require('../models/listing');
const Review = require('../models/review');
(async () => {
  await mongoose.connect(config.mongoUrl,{autoIndex:false,autoCreate:false});
  await require('./backup')(mongoose.connection);
  await require('./preserve-catalog')(mongoose.connection);
  await require('./migrate-roles')(User);
  const duplicates = await User.aggregate([{ $group: { _id: { $toLower: '$email' }, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }]);
  if (duplicates.length) {
    console.warn(`Preserved ${duplicates.length} existing duplicate-email groups; account identities were not changed.`);
  } else {
    for await (const user of User.find({ role: { $in: ['user', 'admin'] } })) await User.updateOne({ _id: user._id }, { $set: { email: user.email.trim().toLowerCase(), suspended: Boolean(user.suspended), authVersion: user.authVersion || 0 } });
  }
  const Booking = require('../models/booking');
  for await (const item of Booking.find({reference:{$exists:false}}).select('_id createdAt')) {
    const year = (item.createdAt || item._id.getTimestamp()).getFullYear();
    const reference = 'NV-' + require('node:crypto').randomBytes(8).toString('hex').toUpperCase() + '-' + year;
    await Booking.collection.updateOne({_id:item._id,reference:{$exists:false}},{$set:{reference}});
  }
  // Explicit defaults are needed because aggregation does not apply Mongoose defaults.
  for (const [field, value] of Object.entries({ category: 'Rooms', guests: 2, bedrooms: 1, bathrooms: 1, beds: 1, cleaningFee: 0, discountPercent: 0, reservations: [], amenities: [] })) {
    await Listing.updateMany({ [field]: { $exists: false } }, { $set: { [field]: value } });
  }
  for await (const listing of Listing.find().select('_id reviews')) await Review.updateMany({ _id: { $in: listing.reviews }, listing: { $exists: false } }, { $set: { listing: listing._id } });
  await Promise.all([
    ...(duplicates.length ? [] : [User.createIndexes()]),
    Listing.createIndexes(),
    Review.createIndexes(),
    require('../models/booking').createIndexes(),
    require('../models/payment').createIndexes(),
    require('../models/notification').createIndexes()
  ]);
  console.log('Administrator/customer role migration, defaults and indexes applied. No records deleted.');
})().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
