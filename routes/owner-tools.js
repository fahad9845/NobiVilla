const router = require('express').Router();
const User = require('../models/user');
const Audit = require('../models/audit');
const Event = require('../models/email-event');
const mail = require('../utils/notify');
const users = require('../controllers/users');
const E = require('../utils/ExpressError');
function owner(req, res, next) {
  if (!req.user) return res.redirect('/owner/login');
  if (req.user.role !== 'superadmin' || req.user.suspended) throw new E(403, 'Owner access required.');
  res.set('Cache-Control', 'no-store');
  next();
}
async function reauthenticate(req) {
  if (typeof req.body.currentPassword !== 'string' || req.body.currentPassword.length > 128 || !(await req.user.authenticate(req.body.currentPassword)).user) throw new E(403, 'Current password is required.');
}
router.get('/owner/coupons', owner, async (req,res) => {
  const offers = await require('../models/offer').find().sort({createdAt:-1}).limit(100);
  res.render('portals/coupons',{offers,title:'Coupon management'});
});
router.post('/owner/coupons', owner, async (req,res) => {
  const Offer = require('../models/offer');
  if (req.body.action === 'toggle') {
    if (!require('mongoose').isValidObjectId(req.body.id)) throw new E(400,'Invalid offer.');
    const changed = await Offer.findByIdAndUpdate(req.body.id,{$set:{active:req.body.active === 'yes'}});
    if (!changed) throw new E(404,'Offer not found.');
  } else if (req.body.action === 'create') {
    const Joi = require('joi');
    const data = require('../schema').validate(Joi.object({
      code:Joi.string().trim().uppercase().pattern(/^[A-Z0-9_-]{3,32}$/).required(),
      kind:Joi.string().valid('percentage','fixed').required(),
      amount:Joi.number().positive().max(1000000).precision(2).required(), minimum:Joi.number().min(0).max(10000000).precision(2).required(),
      starts:Joi.date().required(),ends:Joi.date().greater(Joi.ref('starts')).required(),limit:Joi.number().integer().min(1).max(1000000).required()
    }),Object.fromEntries(['code','kind','amount','minimum','starts','ends','limit'].map(k=>[k,req.body[k]])));
    if (data.kind === 'percentage' && data.amount > 100) throw new E(400,'Percentage must not exceed 100.');
    await Offer.create(data);
  } else throw new E(400,'Invalid action.');
  await Audit.create({actor:req.user._id,actorRole:req.user.role,action:'coupon '+req.body.action,target:'offers'});
  req.flash('success','Coupon saved. Usage is counted when a booking is confirmed; cancellations do not restore uses.');
  res.redirect('/owner/coupons');
});
const aliases = { administrators:'administrators', hosts:'hosts', 'host-applications':'applications', properties:'properties', 'property-approvals':'approvals', customers:'customers', bookings:'bookings', payments:'revenue', revenue:'revenue', commission:'settings', offers:'offers', reports:'analytics', complaints:'complaints', 'suspicious-activity':'suspicious', notifications:'notifications', 'activity-logs':'logs', profile:'profile', settings:'settings', 'change-password':'password' };
router.get('/owner/platform-details',owner,async(req,res)=>res.render('portals/platform',{title:'Platform details',setting:await require('../models/settings').findById('platform') || {}}));
router.post('/owner/platform-details',owner,async(req,res)=>{
  const Joi=require('joi');
  const data=require('../schema').validate(Joi.object({
    name:Joi.string().trim().min(1).max(80).required(),logo:Joi.string().uri({scheme:['https']}).max(1000).allow(''),
    contactEmail:Joi.string().email({tlds:{allow:false}}).max(254).allow(''),supportInfo:Joi.string().max(1000).allow(''),
    bookingPolicy:Joi.string().max(5000).allow(''),cancellationPolicy:Joi.string().max(5000).allow('')
  }),Object.fromEntries(['name','logo','contactEmail','supportInfo','bookingPolicy','cancellationPolicy'].map(k=>[k,req.body[k] || ''])));
  await require('../models/settings').updateOne({_id:'platform'},{$set:data},{upsert:true,runValidators:true});
  await Audit.create({actor:req.user._id,actorRole:req.user.role,action:'platform details updated',target:'platform'});
  req.flash('success','Platform information saved. Booking and cancellation enforcement rules remain unchanged.');
  res.redirect('/owner/platform-details');
});
router.get('/owner/bookings/export',owner,async(req,res)=>{
  const filter={};
  if(req.query.from || req.query.to){filter.createdAt={};if(req.query.from)filter.createdAt.$gte=require('../utils/pricing').parseDate(req.query.from);if(req.query.to)filter.createdAt.$lt=new Date(+require('../utils/pricing').parseDate(req.query.to)+86400000);}
  const bookings=await require('../models/booking').find(filter).sort({createdAt:-1}).limit(5000).select('reference bookingId title checkIn checkOut status pricing.total commissionAmount paymentMode paid').lean();
  const csv=value=>'"'+String(value ?? '').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const rows=[['Booking ID','Property','Check-in','Check-out','Status','Total INR','Commission INR','Payment mode','Paid'],...bookings.map(b=>[b.reference || b.bookingId,b.title,b.checkIn?.toISOString().slice(0,10),b.checkOut?.toISOString().slice(0,10),b.status,b.pricing?.total,b.commissionAmount,b.paymentMode,b.paid])];
  await Audit.create({actor:req.user._id,actorRole:req.user.role,action:'bookings exported',target:'bookings',reason:String(bookings.length)+' records'});
  res.attachment('nobivilla-bookings.csv').type('text/csv').send(rows.map(r=>r.map(csv).join(',')).join('\r\n'));
});
for (const [path, section] of Object.entries(aliases)) router.get('/owner/' + path, owner, (req, res) => res.redirect('/owner/dashboard?section=' + section));
router.post('/owner/logout', owner, users.logout);
router.post('/owner/change-password', owner, users.changePassword);
router.get(['/owner/reset-password','/admin/reset-password'], (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!/^[a-f0-9]{64}$/.test(token)) throw new E(400, 'Invalid reset link. Request a new link from /owner/forgot-password.');
  res.render('users/recovery', { recoveryPath:req.path.replace('reset-password','forgot-password'), reset:true, token, title:'Reset Your Password' });
});
router.post(['/owner/reset-password','/admin/reset-password'], (req, res) => { req.params.token = req.body.token; return users.reset(req, res); });
router.get('/owner/dashboard', owner, (req, res, next) => {
  if (req.query.section === 'payments') return res.redirect('/owner/dashboard?section=revenue');
  if (req.query.section === 'commission') return res.redirect('/owner/dashboard?section=settings');
  if (['security', 'email-settings'].includes(req.query.section)) return res.redirect('/owner/' + req.query.section);
  next();
});
router.get(['/owner/security', '/owner/email-settings'], owner, async (req, res) => {
  const security = req.path.endsWith('/security');
  const events = security
    ? await Audit.find({ $or: [{ actor:req.user._id }, { target:'owner' }] }).sort({ createdAt:-1 }).limit(50)
    : await Event.find().sort({ createdAt:-1 }).limit(50);
  const sessions = security ? await personalSessions(req) : [];
  res.render('portals/tools', { security, sessions, events, title:security ? 'Security Center' : 'Email Settings', mail: {
    configured:mail.emailConfigured(), local:mail.localMail(), host:process.env.SMTP_HOST || '', port:process.env.SMTP_PORT || '587',
    sender:process.env.MAIL_FROM_EMAIL || process.env.SMTP_USER || '', name:process.env.MAIL_FROM_NAME || 'NobiVilla'
  } });
});
router.post('/owner/email-settings', owner, async (req, res) => {
  let status, error;
  if (req.body.action === 'preferences') {
    await User.updateOne({_id:req.user._id},{$set:{optionalEmails:req.body.enabled === 'yes'}});
    await Audit.create({actor:req.user._id,actorRole:req.user.role,action:'optional email preferences changed',target:req.user.id});
    req.flash('success','Optional email preference saved. Security and recovery emails remain enabled.');
    return res.redirect('/owner/email-settings');
  }
  if (req.body.action === 'verify') {
    const result = await mail.verifyEmailConfig();
    status = !result.configured ? 'Not Configured' : result.verified ? result.mode === 'local-outbox' ? 'Local Outbox' : 'Connection Verified' : 'Delivery Failed';
    error = result.error;
  } else if (req.body.action === 'send') {
    await reauthenticate(req);
    if (!req.user.emailVerified || req.body.recipient !== req.user.email) throw new E(400, 'Select your verified owner address.');
    try {
      const sent = await mail.email(req.user.email, 'NobiVilla email configuration test', 'This is the test email you requested from your NobiVilla owner portal.');
      status = !sent ? 'Not Configured' : mail.localMail() ? 'Local Outbox' : 'Email Accepted by Provider';
    } catch { status = 'Delivery Failed'; error = 'SMTP delivery failed. Check server configuration.'; }
  } else throw new E(400, 'Invalid action.');
  await Event.create({ actor:req.user._id, recipient:req.body.action === 'send' ? req.user.email : undefined, status, error });
  req.flash(status === 'Delivery Failed' ? 'error' : 'success', status + '. Provider acceptance does not confirm inbox delivery.');
  res.redirect('/owner/email-settings');
});
async function personalSessions(req) {
  const sessions = [];
  {
    // A stale session encrypted with a retired secret must not break the page.
    // Ask the existing store to decode each record; never expose session IDs.
    const cursor = require('mongoose').connection.db.collection('sessions').find({expires:{$gt:new Date()}},{projection:{_id:1}});
    for await (const record of cursor) {
      const session = await new Promise(resolve => req.app.locals.sessionStore.get(record._id,(error,value)=>resolve(error ? null : value)));
      if (String(session?.passport?.user?.id) === req.user.id && session.passport.user.version === req.user.authVersion) sessions.push({expires:session.cookie?.expires,loginAt:session.loginAt});
    }
  }
  return sessions;
}
function personalSecurity(req,res,next) {
  if (!req.path.startsWith('/admin/')) return owner(req,res,next);
  if (!req.user) return res.redirect('/admin/login');
  if (req.user.role !== 'admin' || req.user.suspended) throw new E(403,'Administrator access required.');
  res.set('Cache-Control','no-store');
  next();
}
router.get('/admin/security', personalSecurity, async (req,res) => {
  const events = await Audit.find({actor:req.user._id}).sort({createdAt:-1}).limit(30);
  res.render('portals/admin-security',{title:'Administrator security',events,sessions:await personalSessions(req)});
});
router.post(['/owner/security','/admin/security'], personalSecurity, async (req, res, next) => {
  await reauthenticate(req);
  if (!['others', 'all'].includes(req.body.action)) throw new E(400, 'Invalid action.');
  const updated = await User.findByIdAndUpdate(req.user._id, { $inc:{ authVersion:1 } }, { new:true });
  await Audit.create({ actor:req.user._id, action:'sessions revoked', target:req.user.id, reason:req.body.action });
  if (req.body.action === 'all') return require('../utils/password-policy').signOut(req, res, next);
  req.session.passport.user.version = updated.authVersion;
  req.flash('success', 'Other sessions revoked.');
  res.redirect(req.path);
});
module.exports = router;
