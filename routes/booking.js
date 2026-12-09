const router = require('express').Router({ mergeParams: true });
const controller = require('../controllers/booking');
const { isloggedIn } = require('../middleware');
const { publicErrorMessage } = require('../utils/request-errors');
router.use(isloggedIn);
router.get('/new', controller.renderForm);
router.post('/', require('express-rate-limit').rateLimit({ windowMs: 60000, limit: 20 }), async (req, res, next) => {
  try {
    await controller.createBooking(req, res);
  } catch (error) {
    next(error);
  }
}, (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (req.get('accept') === 'application/json') return next(error);
  req.session.bookingForm = req.body;
  req.flash('error', publicErrorMessage(error, req));
  res.redirect(req.get('referer') || `/listings/${req.params.id}`);
});
module.exports = router;
