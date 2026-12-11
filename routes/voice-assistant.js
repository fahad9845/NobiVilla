const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const Joi = require('joi');
const { validate } = require('../schema');
const { respond } = require('../utils/voice-assistant');

const limiter = rateLimit({
  windowMs: 60000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: 'Nobi Voice is busy. Please wait before sending another request.'
});

router.post('/voice-assistant/session', rateLimit({ windowMs: 60000, limit: 4, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Please wait before starting another conversation.' } }), (req, res) => req.app.locals.voiceLive.issue(req, res));

router.post('/voice-assistant/chat', limiter, async (req, res) => {
  const data = validate(Joi.object({
    message: Joi.string().trim().min(1).max(600).required(),
    language: Joi.string().valid('en-IN', 'hi-IN').default('en-IN'),
    history: Joi.array().items(Joi.object({
      role: Joi.string().valid('user', 'model').required(),
      content: Joi.string().trim().min(1).max(600).required()
    })).max(8).default([])
  }), {
    message: req.body.message,
    language: req.body.language,
    history: req.body.history
  });
  const result = await respond({ ...data, user: req.user });
  res.json(result);
});

module.exports = router;
