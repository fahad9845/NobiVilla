const router = require('express').Router();
const Joi = require('joi');
const Contact = require('../models/contact');
const { validate } = require('../schema');
const { rateLimit } = require('express-rate-limit');
const destinationDetails = new Map([
  ['goa', { region: 'Goa', description: 'Golden beaches, relaxed cafés and easy days by the Arabian Sea.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6e/Cola_Beach_Bay_South_Goa_Jan19_DSC06186.jpg/1280px-Cola_Beach_Bay_South_Goa_Jan19_DSC06186.jpg', alt: 'Cola Beach Bay in South Goa', credit: 'Timothy A. Gonsalves', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Cola_Beach_Bay_South_Goa_Jan19_DSC06186.jpg' }],
  ['chikmagalur', { region: 'Karnataka', description: 'Coffee plantations, misty hills and quiet routes through the Western Ghats.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/96/Silver_oak_monoculture_shade_coffee_plantation_Chikmagalur.jpg/1280px-Silver_oak_monoculture_shade_coffee_plantation_Chikmagalur.jpg', alt: 'Coffee plantation in Chikmagalur', credit: 'Anand Osuri', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Silver_oak_monoculture_shade_coffee_plantation_Chikmagalur.jpg' }],
  ['coorg', { region: 'Karnataka', description: 'Forest-covered slopes, coffee estates and peaceful village escapes.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/94/Coffee_Coconuts_Pepper_Estate_Coorg_Feb24_A7C_09365.jpg/1280px-Coffee_Coconuts_Pepper_Estate_Coorg_Feb24_A7C_09365.jpg', alt: 'Coffee, coconut and pepper estate in Coorg', credit: 'Timothy A. Gonsalves', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Coffee_Coconuts_Pepper_Estate_Coorg_Feb24_A7C_09365.jpg' }],
  ['bengaluru', { region: 'Karnataka', description: 'Tree-lined neighbourhoods, gardens and a lively dining scene.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/97/A_photo_of_a_city_scene_in_Bengaluru.jpg/1280px-A_photo_of_a_city_scene_in_Bengaluru.jpg', alt: 'A city scene in Bengaluru', credit: 'Matthew T Rader', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:A_photo_of_a_city_scene_in_Bengaluru.jpg' }],
  ['mysuru', { region: 'Karnataka', description: 'Royal landmarks, leafy avenues and relaxed cultural discoveries.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/59/Mysore_Palace_%281%29.jpg/1280px-Mysore_Palace_%281%29.jpg', alt: 'Mysore Palace', credit: 'Hari R', license: 'CC BY 2.0', source: 'https://commons.wikimedia.org/wiki/File:Mysore_Palace_(1).jpg' }],
  ['gokarna', { region: 'Karnataka', description: 'Quiet coves, coastal trails and a laid-back beach-town rhythm.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0c/Gokarna_picture_near_Om_Beach.jpg/1280px-Gokarna_picture_near_Om_Beach.jpg', alt: 'Om Beach near Gokarna', credit: 'Palmsandbeaches', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Gokarna_picture_near_Om_Beach.jpg' }],
  ['kerala', { region: 'Kerala', description: 'Backwaters, tropical greenery and slow journeys through the coast.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a6/Kerala_backwaters%2C_Canal%2C_Palm_trees%2C_India.jpg/1280px-Kerala_backwaters%2C_Canal%2C_Palm_trees%2C_India.jpg', alt: 'Canal and palm trees in Kerala backwaters', credit: 'Vyacheslav Argenberg', license: 'CC BY 4.0', source: 'https://commons.wikimedia.org/wiki/File:Kerala_backwaters,_Canal,_Palm_trees,_India.jpg' }],
  ['ooty', { region: 'Tamil Nadu', description: 'Cool mountain air, tea gardens and panoramic Nilgiri views.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/34/Ooty_Tea_Gardens.jpg/1280px-Ooty_Tea_Gardens.jpg', alt: 'Tea gardens in Ooty', credit: 'Rukmini Induru', license: 'CC0', source: 'https://commons.wikimedia.org/wiki/File:Ooty_Tea_Gardens.jpg' }],
  ['manali', { region: 'Himachal Pradesh', description: 'Snowy peaks, pine forests and adventures in the Kullu Valley.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/46/Deepak_Tal_Lake%2C_Leh-Manali_Highway%2C_Himachal_Pradesh%2C_India.jpg/1280px-Deepak_Tal_Lake%2C_Leh-Manali_Highway%2C_Himachal_Pradesh%2C_India.jpg', alt: 'Deepak Tal Lake on the Leh-Manali Highway', credit: 'Vyacheslav Argenberg', license: 'CC BY 4.0', source: 'https://commons.wikimedia.org/wiki/File:Deepak_Tal_Lake,_Leh-Manali_Highway,_Himachal_Pradesh,_India.jpg' }],
  ['udaipur', { region: 'Rajasthan', description: 'Lake views, historic palaces and atmospheric old-city lanes.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/20191207_City_Palace%2C_Udaipur%2C_1422_7187.jpg/1280px-20191207_City_Palace%2C_Udaipur%2C_1422_7187.jpg', alt: 'City Palace in Udaipur', credit: 'Jakub Hałun', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:20191207_City_Palace,_Udaipur,_1422_7187.jpg' }],
  ['munnar', { region: 'Kerala', description: 'Rolling tea gardens, cool trails and expansive highland views.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/09/Munnar_-_Tea_Plantations.jpg/1280px-Munnar_-_Tea_Plantations.jpg', alt: 'Tea plantations in Munnar', credit: 'Ingo Mehling', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Munnar_-_Tea_Plantations.jpg' }],
  ['wayanad', { region: 'Kerala', description: 'Forest trails, waterfalls and secluded stays in the Western Ghats.', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e0/Moist_Deciduous_Forest_-_Wayanad%2C_Kerala.jpg/1280px-Moist_Deciduous_Forest_-_Wayanad%2C_Kerala.jpg', alt: 'Moist deciduous forest in Wayanad', credit: 'Shivsharan Trasi', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Moist_Deciduous_Forest_-_Wayanad,_Kerala.jpg' }]
]);
const pages = {
  about: ['About NobiVilla', 'Find a place that feels like your kind of escape.', 'NobiVilla helps guests discover searchable stays, save favourites and manage booking details. Checkout is simulated for academic testing and does not process real payments.'],
  help: ['Help Center', 'A little guidance for your next getaway.', 'Search a destination, choose your dates and guests, then review the complete price before confirming a booking. Find receipts, booking status and cancellations under My Bookings.'],
  faq: ['Frequently Asked Questions', 'Good to know before you go.', 'Are payments real? No. Checkout is simulated and collects no money. Are dates held during checkout? No; availability is checked again when you confirm. Can I cancel? Yes, before check-in at 00:00 UTC. Can I review? Only after a confirmed stay has ended. How do I reset my password? Use Forgot password; email must be configured by the operator.'],
  privacy: ['Privacy Policy', 'Academic testing policy — not legally reviewed.', 'NobiVilla stores account details, password hashes, saved properties, bookings, reviews, contact messages and notifications. Session cookies keep you signed in. Contact the operator about access or deletion requests. Configure retention, consent, service providers and jurisdiction-specific terms before public use.'],
  terms: ['Terms and Conditions', 'Academic testing policy — not legally reviewed.', 'This application provides a simulated booking experience. Confirmation does not purchase accommodation or transfer money. Listing information is provided for discovery and testing. Do not upload content you do not own or have permission to use. A production operator must define legal identity, guest obligations, dispute resolution and applicable terms before accepting real bookings.'],
  cancellation: ['Cancellation Policy', 'Academic testing policy — not legally reviewed.', 'Pending bookings may be cancelled at any time. Confirmed simulated bookings may be cancelled before the check-in date at 00:00 UTC. Dates are released immediately after cancellation. Completed stays cannot be cancelled. No real refund is issued because checkout does not collect money.']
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
    {$group:{_id:{city:'$location',state:'$state',country:'$country'},count:{$sum:1}}},
    {$sort:{count:-1,'_id.city':1}}
  ]);
  const destinations=places.map(place=>{
    const city=place._id.city;
    const key=String(city||'').trim().toLowerCase();
    const details=destinationDetails.get(key);
    return {
      name:city,
      region:details?.region || place._id.state || place._id.country || 'India',
      description:details?.description || `Explore available stays in ${city}.`,
      count:place.count,
      image:details?.image || '/images/property.svg',
      alt:details?.alt || `${city} destination`,
      credit:details?.credit,
      license:details?.license,
      source:details?.source
    };
  });
  res.render('pages/destinations',{destinations,title:'Explore destinations | NobiVilla'});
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
router.get('/compare',async(req,res)=>{
  const ids=String(req.query.ids||'').split(',').filter(Boolean);
  if(ids.length>3 || ids.some(id=>!require('mongoose').isObjectIdOrHexString(id)))return res.sendStatus(400);
  const items=await Listing.find({...publicStatus,_id:{$in:ids}}).populate('reviews','rating');
  res.render('pages/discovery',{items,mode:'compare',title:'Compare stays'});
});
module.exports = router;
