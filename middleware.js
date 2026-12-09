const crypto = require('node:crypto');
const Listing = require('./models/listing');
const Review = require('./models/review');
const ExpressError = require('./utils/ExpressError');
exports.isloggedIn = (req, res, next) => {
  if (!req.isAuthenticated()) {
    if (req.method === 'GET') req.session.redirectUrl = req.originalUrl;
    req.flash('error', 'Please log in to continue.');
    const path = req.originalUrl || '';
    const login = path.startsWith('/owner') ? '/owner/login' : path.startsWith('/admin') ? '/admin/login' : path.startsWith('/host') ? '/host/login' : '/login';
    return res.redirect(login);
  }
  if (req.user.suspended) throw new ExpressError(403, 'This account is suspended.');
  next();
};
exports.requireVerifiedEmail = (req, res, next) => {
  const { emailConfigured } = require('./utils/notify');
  if (emailConfigured() && req.user?.role === 'user' && !req.user.emailVerified) {
    if (req.get('accept') === 'application/json') throw new ExpressError(403, 'Verify your email address before continuing.');
    req.flash('error', 'Please verify your email address before submitting bookings or host applications. You can resend the verification link from your dashboard.');
    return res.redirect('/dashboard');
  }
  next();
};
exports.isAdmin = (req, res, next) => {
  if (!['admin','superadmin'].includes(req.user?.role) || req.user.suspended) throw new ExpressError(403, 'Administrator access required.');
  const scope=req.originalUrl.startsWith('/admin/host-applications')?'hosts':req.originalUrl.startsWith('/admin/listings')?'properties':req.originalUrl.startsWith('/admin/bookings')?'bookings':req.originalUrl.startsWith('/admin/users')?'users':'reports';
  if(req.user.role==='admin' && !req.user.permissions.includes(scope))throw new ExpressError(403,'Permission required.');
  next();
};
exports.isOwner = async (req, res, next) => {
  const listing = await Listing.findById(req.params.id);
  if (!listing) throw new ExpressError(404, 'Property not found.');
  if (!['admin','superadmin'].includes(req.user.role) && (req.user.role !== 'host' || !listing.owner.equals(req.user._id))) throw new ExpressError(403, 'Only the host can change this property.');
  if(req.user.role==='admin' && !req.user.permissions.includes('properties'))throw new ExpressError(403,'Property permission required.');
  req.listing = listing;
  next();
};
exports.isReviewAuthor = async (req, res, next) => {
  const review = await Review.findById(req.params.reviewId);
  const listing = await Listing.findById(req.params.id);
  if (!review || !listing || !listing.reviews.some(id => id.equals(review._id))) throw new ExpressError(404, 'Review not found on this property.');
  if (!['admin','superadmin'].includes(req.user.role) && !review.author.equals(req.user._id)) throw new ExpressError(403, 'Only the reviewer can change this review.');
  if(req.user.role==='admin' && !req.user.permissions.includes('reports'))throw new ExpressError(403,'Report moderation permission required.');
  req.review = review;
  next();
};
exports.csrf = (req, res, next) => {
  req.session.csrf ||= crypto.randomBytes(32).toString('hex');
  res.locals.csrfToken = req.session.csrf;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const token = req.get('x-csrf-token') || req.body?._csrf || (req.is('multipart/form-data') ? req.query._csrf : '');
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrf))) throw new ExpressError(403, 'Your form expired. Reload the page and try again.');
  }
  next();
};

exports.hostOnly=(req,res,next)=>{
  if(['superadmin','host'].includes(req.user.role))return next();
  if(req.method==='GET')return res.redirect('/become-host');
  throw new ExpressError(403,'Hosting approval required.');
};
