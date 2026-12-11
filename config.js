require('dotenv').config();
const crypto = require('node:crypto');
const production = process.env.NODE_ENV === 'production';
const baseUrl = process.env.FRONTEND_URL || process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:8080';
const parsedUrl = new URL(baseUrl);
if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password || (production && parsedUrl.protocol !== 'https:')) throw new Error('APP_URL must be an HTTP(S) origin, using HTTPS in production.');
if (production && !process.env.MONGODB_URI && !process.env.ATSLASDB_URL) throw new Error('Set MONGODB_URI to your production MongoDB connection string.');
const mongoUrl = process.env.MONGODB_URI || process.env.ATSLASDB_URL || 'mongodb://127.0.0.1:27017/NobiVilla';
// Driver 6.x has no patch for GHSA-qmhq-mh7j-xr7c. Use a standard URI
// with explicit hosts in production until the Node/driver major upgrade.
if (production && mongoUrl.startsWith('mongodb+srv:')) throw new Error('Production requires a standard explicit-host mongodb:// URI (not mongodb+srv://) with mongodb driver 6.x due to GHSA-qmhq-mh7j-xr7c. See README Render deployment notes.');
if (production && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) throw new Error('Set SESSION_SECRET to at least 32 random characters.');
function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const fs = require('node:fs'), path = require('node:path');
  const folder = path.join(__dirname, '.cache');
  const filename = path.join(folder, 'session-secret');
  fs.mkdirSync(folder, { recursive: true });
  try { fs.writeFileSync(filename, crypto.randomBytes(48).toString('hex'), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return fs.readFileSync(filename, 'utf8').trim();
}
function rate(name) {
  const value = Number(process.env[name] || 0);
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${name} must be between 0 and 1.`);
  return value;
}
const portals = {
  owner: false,
  admin: process.env.ENABLE_ADMIN_PORTAL !== 'false',
  host: false
};
module.exports = {
  production, mongoUrl,
  secret: sessionSecret(),
  portals,
  taxRate: rate('DEMO_TAX_RATE'), serviceRate: rate('SERVICE_FEE_RATE'), moderation: process.env.LISTING_MODERATION === 'true',
  baseUrl: parsedUrl.origin,
  categories: ['Trending', 'Rooms', 'Iconic Cities', 'Mountains', 'Castles', 'Amazing Pools', 'Camping', 'Farms', 'Arctic', 'Domes', 'Boats'],
  amenities: ['Wi-Fi', 'Swimming pool', 'Pool', 'Air conditioning', 'Parking', 'Kitchen', 'Television', 'Garden', 'Balcony', 'Mountain view', 'Beach view', 'Pet-friendly facilities', 'Pet friendly', 'Workspace', 'Breakfast']
};
