const router = require('express').Router({ mergeParams: true });
const controller = require('../controllers/reviews');
const { isloggedIn, isReviewAuthor } = require('../middleware');
const { publicErrorMessage } = require('../utils/request-errors');
router.use(isloggedIn);
router.post('/', async (req, res, next) => {
  try {
    await controller.createReview(req, res);
  } catch (error) {
    next(error);
  }
}, (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (req.get('accept') === 'application/json') return next(error);
  req.session.reviewForm = req.body.review;
  req.flash('error', publicErrorMessage(error, req));
  res.redirect(req.get('referer') || `/listings/${req.params.id}`);
});
router.put('/:reviewId', isReviewAuthor, controller.updateReview);
router.delete('/:reviewId', isReviewAuthor, controller.destroyReview);
module.exports = router;
