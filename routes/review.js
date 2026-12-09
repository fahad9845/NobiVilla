const router = require('express').Router({ mergeParams: true });
const controller = require('../controllers/reviews');
const { isloggedIn, isReviewAuthor } = require('../middleware');
router.use(isloggedIn);
router.post('/', controller.createReview);
router.put('/:reviewId', isReviewAuthor, controller.updateReview);
router.delete('/:reviewId', isReviewAuthor, controller.destroyReview);
module.exports = router;
