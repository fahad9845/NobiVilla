const router = require('express').Router({ mergeParams: true });
const controller = require('../controllers/booking');
const { isloggedIn, requireVerifiedEmail } = require('../middleware');
router.use(isloggedIn);
router.get('/new', controller.renderForm);
router.post('/', requireVerifiedEmail, require('express-rate-limit').rateLimit({ windowMs: 60000, limit: 20 }), controller.createBooking);
module.exports = router;
