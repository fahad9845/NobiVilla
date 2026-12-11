// Explicit opt-in smoke test; consumes the configured project's Live quota.
require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');
const { DEFAULT_MODEL, FREE_MODELS } = require('../utils/voice-live');
(async () => {
  const model = process.env.GEMINI_LIVE_MODEL || DEFAULT_MODEL;
  if (!process.env.GEMINI_API_KEY || !FREE_MODELS.has(model)) throw new Error('Live configuration unavailable');
  let session, done = false, audioBytes = 0, turns = 0;
  function finish(status) {
    if (done) return; done = true; clearTimeout(timer); session?.close();
    console.log(JSON.stringify({ status, model, audioBytes, completedTurns: turns }));
    if (status !== 'passed') process.exitCode = 1;
  }
  const timer = setTimeout(() => finish('timeout'), 20000);
  try {
    session = await new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }).live.connect({ model, config: { responseModalities: ['AUDIO'], outputAudioTranscription: {}, systemInstruction: 'This is a connection test. Respond in at most three words.' }, callbacks: {
      onmessage(message) {
        for (const part of message.serverContent?.modelTurn?.parts || []) if (part.inlineData?.data) audioBytes += Buffer.from(part.inlineData.data, 'base64').length;
        if (message.serverContent?.turnComplete) {
          turns++;
          if (turns === 1) session?.sendClientContent({ turns: [{ role: 'user', parts: [{ text: 'What word did I ask you to remember?' }] }], turnComplete: true });
          else finish(audioBytes > 0 ? 'passed' : 'no-audio');
        }
      }, onerror: () => finish('provider-error'), onclose: event => { if (!done) finish(`provider-close-${event.code}`); }
    } });
    if (done) session.close();
    else session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: 'Remember the word villa. Say hello.' }] }], turnComplete: true });
  } catch (error) { finish(`unavailable-${error.status || error.code || 'connection'}`); }
})();
