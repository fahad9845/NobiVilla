const mongoose = require('mongoose');
const Listing = require('../models/listing');
const Booking = require('../models/booking');
const config = require('../config');
const ErrorResponse = require('./ExpressError');

const languages = {
  'en-IN': 'English',
  'hi-IN': 'Hindi'
};

const toolDeclarations = [{
  functionDeclarations: [
    {
      name: 'search_properties',
      description: 'Search approved properties in the NobiVilla database. Use only for property discovery.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Destination, property name, or general search text.' },
          maxPrice: { type: 'number', description: 'Maximum nightly price in INR.' },
          minPrice: { type: 'number', description: 'Minimum nightly price in INR.' },
          guests: { type: 'integer', description: 'Minimum guest capacity.' },
          amenities: { type: 'array', items: { type: 'string' }, description: 'Requested amenities.' },
          luxury: { type: 'boolean', description: 'Whether to show luxury stays.' },
          checkIn: { type: 'string', description: 'ISO YYYY-MM-DD check-in date.' },
          checkOut: { type: 'string', description: 'ISO YYYY-MM-DD check-out date.' }
        }
      }
    },
    {
      name: 'check_availability',
      description: 'Check the real availability of one approved property for a date range.',
      parameters: {
        type: 'object',
        required: ['propertyId', 'checkIn', 'checkOut'],
        properties: {
          propertyId: { type: 'string', description: 'Property ID returned by search_properties.' },
          checkIn: { type: 'string', description: 'ISO YYYY-MM-DD check-in date.' },
          checkOut: { type: 'string', description: 'ISO YYYY-MM-DD check-out date.' }
        }
      }
    },
    {
      name: 'get_my_bookings',
      description: 'Get the authenticated customer own bookings. Never use for another customer.'
    },
    {
      name: 'booking_help',
      description: 'Explain how to begin a booking using the existing booking flow.'
    },
    {
      name: 'cancellation_help',
      description: 'Explain how to cancel through the existing booking details page.'
    },
    {
      name: 'partner_help',
      description: 'Explain how to become a property partner.'
    }
  ]
}];

function cleanText(value, maxLength = 600) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}

function redactPrivateData(value) {
  return cleanText(value)
    .replace(/\b(password|secret|pin)\s*[:=]\s*\S+/gi, '$1: [private]')
    .replace(/\b(cvv|cvc)\s*[:=]\s*\d{3,4}\b/gi, '$1: [private]')
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[private]')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[private]')
    .replace(/\b(?:\+91[- ]?)?[6-9]\d{9}\b/g, '[private]');
}

function safeNumber(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : undefined;
}

function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? undefined : date;
}

function propertyCard(item) {
  return {
    id: String(item.id || item._id),
    title: item.title,
    location: [item.location, item.state, item.country].filter(Boolean).join(', '),
    price: item.price,
    guests: item.guests,
    bedrooms: item.bedrooms,
    amenities: item.amenities || [],
    image: item.image?.url || '/images/property.svg',
    url: `/listings/${item.id || item._id}`
  };
}

async function searchProperties(args = {}) {
  const query = cleanText(args.query, 120);
  const maxPrice = safeNumber(args.maxPrice, 1, 1000000);
  const minPrice = safeNumber(args.minPrice, 0, 1000000);
  const guests = safeNumber(args.guests, 1, 50);
  const checkIn = parseDate(args.checkIn);
  const checkOut = parseDate(args.checkOut);
  if ((args.checkIn && !checkIn) || (args.checkOut && !checkOut) || (checkIn && !checkOut) || (!checkIn && checkOut) || (checkIn && checkOut <= checkIn)) {
    throw new ErrorResponse(400, 'Provide a valid check-in and check-out date.');
  }
  const match = { status: 'approved' };
  if (query) {
    const pattern = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    match.$or = ['title', 'location', 'state', 'country', 'category', 'amenities'].map(field => ({
      [field]: { $regex: pattern, $options: 'i' }
    }));
  }
  if (minPrice !== undefined || maxPrice !== undefined) {
    match.price = {};
    if (minPrice !== undefined) match.price.$gte = minPrice;
    if (maxPrice !== undefined) match.price.$lte = maxPrice;
  }
  if (args.luxury === true) match.price = { ...match.price, $gt: 10000 };
  if (guests !== undefined) match.guests = { $gte: guests };
  if (Array.isArray(args.amenities)) {
    const amenities = [...new Set(args.amenities.map(value => cleanText(value, 40)).filter(Boolean))]
      .map(value => value.toLowerCase())
      .map(value => value.includes('swimming') || value === 'pool' ? 'Pool' : config.amenities.find(item => item.toLowerCase() === value))
      .filter(Boolean)
      .slice(0, 5);
    if (amenities.length) match.amenities = { $all: amenities };
  }
  if (checkIn && checkOut) {
    match.reservations = {
      $not: { $elemMatch: { checkIn: { $lt: checkOut }, checkOut: { $gt: checkIn } } }
    };
    match.$and = [
      { $or: [{ availableFrom: null }, { availableFrom: { $lte: checkIn } }] },
      { $or: [{ availableUntil: null }, { availableUntil: { $gte: checkOut } }] }
    ];
  }
  const items = await Listing.find(match)
    .select('title location state country price guests bedrooms amenities image status reservations availableFrom availableUntil')
    .sort({ price: 1, _id: 1 })
    .limit(6)
    .lean();
  return { properties: items.map(propertyCard), count: items.length };
}

async function checkAvailability(args = {}) {
  if (!mongoose.isObjectIdOrHexString(args.propertyId)) throw new ErrorResponse(400, 'Choose a valid property.');
  const checkIn = parseDate(args.checkIn);
  const checkOut = parseDate(args.checkOut);
  if (!checkIn || !checkOut || checkOut <= checkIn) throw new ErrorResponse(400, 'Provide a valid check-in and check-out date.');
  const listing = await Listing.findOne({ _id: args.propertyId, status: 'approved' })
    .select('title location state country price guests bedrooms amenities image reservations availableFrom availableUntil')
    .lean();
  if (!listing) throw new ErrorResponse(404, 'Property not found.');
  const unavailable = listing.reservations?.some(reservation =>
    reservation.checkIn < checkOut && reservation.checkOut > checkIn
  );
  const outsideWindow = (listing.availableFrom && checkIn < listing.availableFrom) ||
    (listing.availableUntil && checkOut > listing.availableUntil);
  return {
    available: !unavailable && !outsideWindow,
    property: propertyCard({ ...listing, id: listing._id }),
    checkIn: args.checkIn,
    checkOut: args.checkOut
  };
}

async function getMyBookings(user) {
  if (!user) return { requiresLogin: true, actionUrl: '/login', message: 'Sign in to view your bookings.' };
  const bookings = await Booking.find({ user: user._id })
    .select('reference bookingId title status checkIn checkOut')
    .sort({ createdAt: -1 })
    .limit(5)
    .lean();
  return {
    bookings: bookings.map(booking => ({
      id: booking.reference || booking.bookingId || booking._id,
      title: booking.title,
      status: booking.status,
      checkIn: booking.checkIn?.toISOString().slice(0, 10),
      checkOut: booking.checkOut?.toISOString().slice(0, 10),
      url: `/bookings/${booking._id}`
    })),
    actionUrl: '/bookings',
    count: bookings.length
  };
}

async function executeTool(name, args, user) {
  switch (name) {
    case 'search_properties':
      return searchProperties(args);
    case 'check_availability':
      return checkAvailability(args);
    case 'get_my_bookings':
      return getMyBookings(user);
    case 'booking_help':
      return { actionUrl: '/listings', message: 'Open a property, choose dates and guests, review the price, and confirm on the existing booking page.' };
    case 'cancellation_help':
      return { actionUrl: '/bookings', message: 'Open My Bookings, choose the reservation, and use Cancel booking. Cancellation is only available while the booking is eligible.' };
    case 'partner_help':
      return { actionUrl: '/partner', message: 'Open List Your Property to register and submit your partner application for administrator review.' };
    default:
      throw new ErrorResponse(400, 'That assistant action is not available.');
  }
}

function formatGeminiContents(history, message) {
  const recent = Array.isArray(history) ? history.slice(-8) : [];
  const contents = recent
    .filter(turn => ['user', 'model'].includes(turn.role) && cleanText(turn.content, 600))
    .map(turn => ({ role: turn.role, parts: [{ text: redactPrivateData(turn.content) }] }));
  contents.push({ role: 'user', parts: [{ text: redactPrivateData(message) }] });
  return contents;
}

function responseText(candidate) {
  return candidate?.content?.parts
    ?.filter(part => typeof part.text === 'string')
    .map(part => part.text)
    .join('')
    .trim() || '';
}

function toolCall(candidate) {
  return candidate?.content?.parts?.find(part => part.functionCall)?.functionCall;
}

async function geminiRequest(url, contents, fetchImpl) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{
          text: 'You are Nobi Voice, a friendly NobiVilla travel assistant. Answer naturally in the requested language. Use tools for factual property, availability, booking, and partner information. Never invent facts or perform a booking or cancellation. Tell customers to confirm on the existing booking page. Keep answers concise and helpful.'
        }]
      },
      contents,
      tools: toolDeclarations,
      generationConfig: { temperature: 0.2, maxOutputTokens: 700 }
    })
  });
  if (!response.ok) {
    if (response.status === 429) throw new ErrorResponse(429, 'Nobi Voice is busy. Please try again shortly.');
    if (response.status === 401 || response.status === 403) throw new ErrorResponse(503, 'Nobi Voice is not configured correctly.');
    throw new ErrorResponse(502, 'Nobi Voice is temporarily unavailable.');
  }
  return response.json();
}

async function respond({ message, history = [], language = 'en-IN', user, fetchImpl = global.fetch }) {
  const text = cleanText(message);
  if (!text) throw new ErrorResponse(400, 'Enter a message for Nobi Voice.');
  if (!Object.hasOwn(languages, language)) throw new ErrorResponse(400, 'Choose a supported language.');
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new ErrorResponse(503, 'Nobi Voice is not configured. Add GEMINI_API_KEY to the server environment.');
  if (typeof fetchImpl !== 'function') throw new ErrorResponse(503, 'Nobi Voice is unavailable on this server.');

  const model = cleanText(process.env.GEMINI_MODEL || 'gemini-2.5-flash', 80);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = formatGeminiContents(history, text);
  contents.unshift({ role: 'user', parts: [{ text: `Respond in ${languages[language]} (${language}).` }] });

  let payload = await geminiRequest(url, contents, fetchImpl);
  let candidate = payload.candidates?.[0];
  let call = toolCall(candidate);
  let toolResult;
  if (call) {
    toolResult = await executeTool(call.name, call.args || {}, user);
    if (call.name === 'get_my_bookings') {
      return {
        text: toolResult.requiresLogin
          ? 'Please sign in to view your bookings.'
          : toolResult.count
            ? `I found ${toolResult.count} recent booking${toolResult.count === 1 ? '' : 's'} in your account.`
            : 'You do not have any bookings yet.',
        properties: [],
        bookings: toolResult.bookings || [],
        actionUrl: toolResult.actionUrl || '',
        requiresLogin: Boolean(toolResult.requiresLogin)
      };
    }
    contents.push(candidate.content);
    contents.push({
      role: 'user',
      parts: [{ functionResponse: { name: call.name, response: toolResult } }]
    });
    payload = await geminiRequest(url, contents, fetchImpl);
    candidate = payload.candidates?.[0];
  }
  const answer = responseText(candidate);
  if (!answer) throw new ErrorResponse(502, 'Nobi Voice could not create a response.');
  return {
    text: answer,
    properties: toolResult?.properties || [],
    bookings: toolResult?.bookings || [],
    actionUrl: toolResult?.actionUrl || '',
    requiresLogin: Boolean(toolResult?.requiresLogin)
  };
}

module.exports = {
  executeTool,
  redactPrivateData,
  respond,
  searchProperties,
  checkAvailability,
  getMyBookings,
  toolDeclarations
};
