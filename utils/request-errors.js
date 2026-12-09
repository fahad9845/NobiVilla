const ErrorResponse = require('./ExpressError');

function publicErrorMessage(error, req) {
  if (error?.code === 11000) {
    const keyPattern = error.keyPattern || {};
    if (keyPattern.email || keyPattern.normalizedEmail) {
      return 'An account with this email already exists. Please log in.';
    }
    if (keyPattern.booking) {
      return 'You have already reviewed this booking. You can edit your existing review.';
    }
    if (keyPattern.requestKey) {
      return 'This booking request has already been processed. View your booking.';
    }
    if (keyPattern.reference) {
      return 'A booking with this ID already exists. Please try again.';
    }
  }
  if (error?.name === 'UserExistsError') return 'This username is already taken.';
  if (error instanceof ErrorResponse || error?.statusCode) return error.message;
  if (error?.name === 'CastError' || error?.name === 'ValidationError' || error?.name === 'MulterError') {
    return 'Invalid input or upload. Check the form and try again.';
  }
  if (req?.path?.includes('/book')) return 'Something went wrong. Please try again.';
  if (req?.path?.includes('/reviews')) return 'The review could not be saved. Please try again.';
  return 'Something went wrong. Please try again.';
}

module.exports = { publicErrorMessage };
