const router = require('express').Router();
const Joi = require('joi');
const Contact = require('../models/contact');
const { validate } = require('../schema');
const { rateLimit } = require('express-rate-limit');
const pages = {
  about: ['About NobiVilla', 'Find a place that feels like your kind of escape.', 'NobiVilla connects guests and independent hosts through searchable stays, saved properties, and transparent booking details. This deployment supports demonstration checkout for college projects and portfolios.'],
  help: ['Help Center', 'A little guidance for your next getaway.', 'Search a destination, choose your dates and guests, then review the complete price before confirming a demo booking. Find receipts and cancellations under Your trips. Hosts manage properties and reservations in the Host dashboard.'],
  faq: ['Frequently Asked Questions', 'Good to know before you go.', 'Are payments real? No. Demo checkout collects no money. Are dates held during checkout? No; availability is checked again when you confirm. Can I cancel? Yes, before check-in at 00:00 UTC. Can I review? Only after a confirmed stay has ended. How do I reset my password? Use Forgot password; email must be configured by the operator.'],
  privacy: ['Privacy Policy', 'Demonstration policy — not legally reviewed.', 'NobiVilla stores account details, password hashes, saved properties, bookings, reviews, contact messages and notifications. Session cookies keep you signed in. Hosts see reservation details needed to manage stays. Administrators can manage platform records. Contact the operator about access or deletion requests. Configure retention, consent, service providers and jurisdiction-specific terms before public use.'],
  terms: ['Terms and Conditions', 'Demonstration policy — not legally reviewed.', 'This application is a demonstration booking platform. Demo confirmation does not purchase accommodation or transfer money. Listing information is provided by hosts. Do not upload content you do not own or have permission to use. A production operator must define legal identity, guest and host obligations, dispute resolution and applicable terms before accepting real bookings.'],
  cancellation: ['Cancellation Policy', 'Demonstration policy — not legally reviewed.', 'Pending bookings may be cancelled at any time. Confirmed demo bookings may be cancelled before the check-in date at 00:00 UTC. Dates are released immediately after cancellation. Completed stays cannot be cancelled. No actual refund is issued because demo checkout collects no money.']
};
for (const [slug, content] of Object.entries(pages)) router.get(`/${slug}`, (req, res) => res.render('pages/info', { content, title: `${content[0]} · NobiVilla` }));
router.get('/contact', (req, res) => res.render('pages/contact', { title: 'Contact NobiVilla' }));
router.post('/contact', rateLimit({ windowMs: 3600000, limit: 10 }), async (req, res) => {
  const data = validate(Joi.object({ name: Joi.string().trim().min(2).max(100).required(), email: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(254).required(), message: Joi.string().trim().min(10).max(3000).required() }), { name: req.body.name, email: req.body.email, message: req.body.message });
  await Contact.create(data); req.flash('success', 'Your message was saved for the NobiVilla team.'); res.redirect('/contact');
});
router.get('/destinations',async(req,res)=>{
  const places=await require('../models/listing').aggregate([
    {$match:require('../controllers/listings').publicStatus},
    {$group:{_id:{city:'$location',country:'$country'},count:{$sum:1},minimum:{$min:'$price'}}},
    {$sort:{count:-1,'_id.city':1}}
  ]);
  res.render('pages/destinations',{places,title:'Destinations | NobiVilla'});
});
const Listing = require('../models/listing');
const {publicStatus} = require('../controllers/listings');
router.get('/recent',async(req,res)=>{
  const ids=req.user?.recentlyViewed || req.session.recentlyViewed || [];
  const records=await Listing.find({...publicStatus,_id:{$in:ids}});
  const items=ids.map(id=>records.find(item=>String(item._id)===String(id))).filter(Boolean);
  res.render('pages/discovery',{items,mode:'recent',title:'Recently viewed'});
});
router.post('/recent',async(req,res)=>{
  const id=req.body.id;
  if(id && !require('mongoose').isObjectIdOrHexString(id)) return res.sendStatus(400);
  if(req.user) await require('../models/user').updateOne({_id:req.user._id},id?{$pull:{recentlyViewed:id}}:{$set:{recentlyViewed:[]}});
  else req.session.recentlyViewed=id?(req.session.recentlyViewed||[]).filter(v=>v!==id):[];
  res.redirect('/recent');
});
router.get('/surprise',async(req,res)=>{
  const match={...publicStatus};
  if(req.query.budget){ const n=Number(req.query.budget); if(!Number.isFinite(n)||n<=0)return res.sendStatus(400); match.price={$lte:n}; }
  if(req.query.category){if(!require('../config').categories.includes(req.query.category))return res.sendStatus(400);match.category=req.query.category;}
  if(require('mongoose').isObjectIdOrHexString(req.query.previous)){
    const alternative={...match,_id:{$ne:new (require('mongoose').Types.ObjectId)(req.query.previous)}};
    if(await Listing.exists(alternative))Object.assign(match,alternative);
  }
  const items=await Listing.aggregate([{$match:match},{$sample:{size:1}},{$lookup:{from:'reviews',localField:'reviews',foreignField:'_id',as:'ratings'}},{$addFields:{average:{$avg:'$ratings.rating'}}}]);
  res.render('pages/discovery',{items,mode:'surprise',title:'Surprise me'});
});
router.get('/compare',async(req,res)=>{
  const ids=String(req.query.ids||'').split(',').filter(Boolean);
  if(ids.length>3 || ids.some(id=>!require('mongoose').isObjectIdOrHexString(id)))return res.sendStatus(400);
  const items=await Listing.find({...publicStatus,_id:{$in:ids}}).populate('reviews','rating');
  res.render('pages/discovery',{items,mode:'compare',title:'Compare stays'});
});
module.exports = router;
