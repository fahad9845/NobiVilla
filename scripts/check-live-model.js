// Non-generating availability probe: never prints the API key or provider error body.
require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');
const model = process.env.GEMINI_LIVE_MODEL || 'gemini-2.5-flash-native-audio-preview-12-2025';
(async () => {
  if (!process.env.GEMINI_API_KEY) { console.log('Live availability: GEMINI_API_KEY missing.'); return; }
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const result = await ai.models.get({ model });
    console.log(JSON.stringify({ model: result.name, actions: result.supportedActions, available: true }));
  } catch (error) { console.log(JSON.stringify({ available: false, status: error.status || error.code || 'network-error' })); process.exitCode = 1; }
})();
