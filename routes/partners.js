const router = require('express').Router();
const controller = require('../controllers/partners');
const { isloggedIn, validateCsrf } = require('../middleware');
const { upload } = require('../utils/uploads');
const users = require('../controllers/users');
const bookings = require('../controllers/booking');

const {
  partnerAccount,
  approvedPartnerApplication,
  partnerProperty,
  adminOnly
} = controller.middleware;

router.get('/partner', controller.renderLanding);
router.get('/partner/register', controller.renderRegister);
router.post('/partner/register', controller.register);
router.get('/partner/login', controller.renderLogin);
router.post('/partner/login', controller.login);
router.get('/partner/track', controller.renderTrack);
router.post('/partner/track', controller.trackApplication);
router.get(['/partner/status', '/partner/application-status'], partnerAccount, controller.status);
router.get('/partner/application-status/data', partnerAccount, controller.applicationStatusJson);
router.get('/partner/application/edit', partnerAccount, controller.renderApplicationEdit);
router.post('/partner/application/edit', partnerAccount, controller.resubmitApplication);

router.get('/partner/forgot-password', controller.renderForgotPassword);
router.post('/partner/forgot-password', users.forgot);
router.get('/partner/reset-password', controller.renderResetPassword);
router.post('/partner/reset-password', users.reset);

router.get('/partner/dashboard', partnerAccount, approvedPartnerApplication, controller.dashboard);
router.post('/partner/bookings/:bookingId/approve', partnerAccount, approvedPartnerApplication, bookings.confirm);
router.post('/partner/bookings/:bookingId/reject', partnerAccount, approvedPartnerApplication, bookings.reject);
router.post('/partner/bookings/:bookingId/cancel', partnerAccount, approvedPartnerApplication, bookings.cancel);
router.post('/partner/bookings/:bookingId/check-in', partnerAccount, approvedPartnerApplication, bookings.checkIn);
router.get('/partner/properties/new', partnerAccount, approvedPartnerApplication, controller.renderPropertyForm);
router.post('/partner/properties/new', partnerAccount, approvedPartnerApplication, upload, validateCsrf, controller.saveProperty);
router.get('/partner/properties/:id/edit', partnerAccount, approvedPartnerApplication, partnerProperty, controller.renderPropertyForm);
router.post('/partner/properties/:id', partnerAccount, approvedPartnerApplication, partnerProperty, upload, validateCsrf, controller.saveProperty);
router.get('/partner/properties/:id/preview', partnerAccount, approvedPartnerApplication, partnerProperty, controller.previewProperty);
router.post('/partner/properties/:id/unpublish', partnerAccount, approvedPartnerApplication, partnerProperty, controller.requestUnpublication);
router.post('/partner/properties/:id/availability', partnerAccount, approvedPartnerApplication, partnerProperty, controller.updateAvailability);
router.post('/partner/notifications/read', partnerAccount, approvedPartnerApplication, controller.markNotificationsRead);
router.post('/partner/profile', partnerAccount, approvedPartnerApplication, controller.updateProfile);
router.post('/partner/password', partnerAccount, approvedPartnerApplication, users.changePassword);

router.get('/admin/partner-requests', isloggedIn, adminOnly, controller.adminRequests);
router.post('/admin/partner-requests/:id', isloggedIn, adminOnly, controller.adminApplicationAction);
router.get('/admin/partners', isloggedIn, adminOnly, controller.adminPartners);
router.post('/admin/partners/:id', isloggedIn, adminOnly, controller.adminPartnerAction);
router.get('/admin/partner-property-requests', isloggedIn, adminOnly, controller.adminPropertyRequests);
router.post('/admin/partner-property-requests/:id', isloggedIn, adminOnly, controller.adminPropertyAction);

module.exports = router;
