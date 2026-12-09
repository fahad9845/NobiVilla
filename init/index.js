const config = require('../config');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const User = require('../models/user');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const Review = require('../models/review');
const { quote } = require('../utils/pricing');
const destinations = [
  ['Chikmagalur','Karnataka','India',13.3161,75.772],['Coorg','Karnataka','India',12.4244,75.7382],['Goa','Goa','India',15.2993,74.124],['Manali','Himachal Pradesh','India',32.2396,77.1887],['Mysuru','Karnataka','India',12.2958,76.6394],['Bengaluru','Karnataka','India',12.9716,77.5946],['Alleppey','Kerala','India',9.4981,76.3388],['Ooty','Tamil Nadu','India',11.4102,76.695],['Kyoto','Kyoto','Japan',35.0116,135.7681],['Porto','Porto','Portugal',41.1579,-8.6291],['Tromso','Troms','Norway',69.6492,18.9553]
];
async function seed({ password, allow = false } = {}) {
  if (!allow) throw new Error('Set ALLOW_DEMO_SEED=true to add demonstration data. Existing records are never deleted.');
  if (!password || password.length < 10) throw new Error('Set DEMO_PASSWORD to at least 10 characters.');
  if (!['development','test'].includes(process.env.NODE_ENV)) throw new Error('Demo seed is development/test only.');
  for (const key of ['OWNER_SEED_PASSWORD','ADMIN_SEED_PASSWORD','HOST_SEED_PASSWORD']) process.env[key] ||= password;
  await require('../scripts/seed-portals')();
  const host = await User.findOne({username:'host01'});
  const properties = [];
  for (let i = 0; i < 33; i++) {
    const destination = destinations[i % destinations.length], category = config.categories[(i + Math.floor(i / 11)) % 11];
    const [location,state,country,latitude,longitude] = destination;
    const demoKey = `nobivilla-demo-${i + 1}`;
    let listing = await Listing.findOne({ demoKey });
    if (!listing) listing = await Listing.create({ demoKey, title: `${['The Quiet','Sunlit','Little'][Math.floor(i / 11)]} ${category === 'Rooms' ? 'Retreat' : category} · ${location}`, description: `Settle into a welcoming ${category.toLowerCase()} stay in ${location}. Enjoy slow breakfasts, thoughtful spaces and easy access to the surrounding neighbourhood. This is a demonstration listing with an original property illustration, not a photograph of actual accommodation.`, owner: host._id, location, state, country, latitude, longitude, category, price: 1500 + i * 375, cleaningFee: 250, guests: 2 + i % 5, bedrooms: 1 + i % 3, beds: 2, bathrooms: 1 + i % 2, amenities: ['Wi-Fi','Parking', ...(i % 2 ? ['Kitchen'] : ['Breakfast'])], houseRules: 'No parties. Respect quiet hours after 10 pm. Demo listing only.', image: { url: '/images/property.svg' }, status: 'approved' });
    properties.push(listing);
  }
  return { properties: properties.length, accounts: ['nobiowner','nobiadmin','host01'] };
}
if (require.main === module) (async () => {
  if (process.env.ALLOW_DEMO_SEED !== 'true') throw new Error('Set ALLOW_DEMO_SEED=true before seeding.');
  await mongoose.connect(config.mongoUrl,{autoIndex:false,autoCreate:false});
  await require("../scripts/backup")(mongoose.connection);
  console.log(await seed({ password: process.env.DEMO_PASSWORD, allow: true }));
})().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
module.exports = { seed };
