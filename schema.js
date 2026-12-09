const Joi = require('joi');
const config = require('./config');
const ExpressError = require('./utils/ExpressError');
const text = max => Joi.string().trim().max(max);
exports.listingSchema = Joi.object({
  title: text(120).min(3).required(), description: text(6000).min(10).required(), location: text(120).required(), address: text(300).allow(''), state: text(120).allow(''), country: text(120).required(),
  price: Joi.number().min(1).max(1000000).precision(2).required(), cleaningFee: Joi.number().min(0).max(100000).default(0), discountPercent: Joi.number().min(0).max(90).default(0),
  additionalCharges: Joi.number().min(0).max(100000).default(0),
  category: Joi.string().valid(...config.categories).required(), guests: Joi.number().integer().min(1).max(50).default(2),
  bedrooms: Joi.number().integer().min(0).max(50).default(1), bathrooms: Joi.number().integer().min(0).max(50).default(1), beds: Joi.number().integer().min(1).max(100).default(1),
  amenities: Joi.array().items(Joi.string().valid(...config.amenities)).single().default([]), houseRules: text(3000).allow(''),
  checkInTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).allow('').default(''), checkOutTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).allow('').default(''),
  cancellationPolicy: text(3000).allow(''),
  availableFrom: Joi.date().iso().allow('').empty(''), availableUntil: Joi.date().iso().greater(Joi.ref('availableFrom')).allow('').empty(''),
  latitude: Joi.number().min(-90).max(90).allow('').empty(''), longitude: Joi.number().min(-180).max(180).allow('').empty('')
}).and('availableFrom', 'availableUntil').and('latitude', 'longitude');
exports.reviewSchema = Joi.object({ rating: Joi.number().integer().min(1).max(5).required(), comment: text(2000).min(3).required() });
exports.signupSchema = Joi.object({
  username: Joi.string().pattern(/^[a-zA-Z0-9_-]{3,30}$/).required(),
  email: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(254).required(),
  phone: Joi.string().trim().pattern(/^[+0-9 ()-]{7,22}$/).allow('').optional(),
  password: Joi.string().min(10).max(128).required()
});
exports.validate = (schema, data) => {
  const { error, value } = schema.validate(data, { abortEarly: false });
  if (error) throw new ExpressError(400, error.details.map(x => x.message).join('; '));
  return value;
};
