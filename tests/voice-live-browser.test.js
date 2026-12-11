const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const ejs = require('ejs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { createLiveService } = require('../utils/voice-live');
test('browser Live audio, follow-ups, interruption, controls, denial, quota and mobile themes', async () => {
  let callbacks, frames = 0, texts = [], mode = 'ok';
  process.env.GEMINI_API_KEY = 'fake-browser-key';
  const service = createLiveService({ connect: async args => {
    callbacks = args.callbacks;
    if (mode === 'quota') throw new Error('429');
    return { sendRealtimeInput(value) { if (value.audio) frames++; }, sendClientContent(value) { texts.push(value); }, sendToolResponse() {}, close() {} };
  } });
  const app = express(); app.use(express.json()); app.use(express.static(path.join(__dirname, '../public')));
  app.post('/voice-assistant/session', (req, res) => { req.sessionID = 'browser'; service.issue(req, res); });
  app.get('/', async (req, res) => res.send('<html><head><meta name="csrf-token" content="test"><link rel="stylesheet" href="/css/style.css"><link rel="stylesheet" href="/css/theme.css"><link rel="stylesheet" href="/css/voice-assistant.css"></head><body>' + await ejs.renderFile(path.join(__dirname, '../views/includes/voice-assistant.ejs')) + '<script src="/js/voice-live.js"></script><script src="/js/voice-assistant.js"></script></body></html>'));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); service.attach(server);
  const base = `http://127.0.0.1:${server.address().port}`; process.env.APP_URL = base;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
    const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 390, height: 844 } });
    const page = await context.newPage(); const errors = []; page.on('pageerror', err => errors.push(err.message));
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.__micRequests = (window.__micRequests || 0) + 1;
        if (window.__denyMic) throw new DOMException('Denied', 'NotAllowedError');
        if (constraints.audio !== true) throw new DOMException('Device processing constraints unsupported', 'NotSupportedError');
        const context = new AudioContext(), oscillator = context.createOscillator(), destination = context.createMediaStreamDestination();
        oscillator.connect(destination); oscillator.start(); await context.resume();
        window.__micTracks = destination.stream.getTracks();
        return destination.stream;
      };
    });
    await page.goto(base); await page.locator('#nobi-voice-toggle').click();
    await page.locator('#nobi-live-start').click(); await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'listening').catch(async error => { console.log(await page.locator('#nobi-voice-panel').innerText(), errors); throw error; });
    await page.waitForTimeout(1500); assert.ok(frames > 0);
    assert.equal(await page.evaluate(() => window.__micRequests), 2);
    for (const text of ['Find Coorg villas', 'For four guests']) { await page.locator('#nobi-voice-input').fill(text); await page.locator('#nobi-voice-form button').click(); }
    await page.waitForTimeout(100); assert.equal(texts.length, 2);
    const pcm = Buffer.alloc(24000 * 2 * 3); for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round(Math.sin(i / 20) * 5000), i);
    callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Here are available stays.' }, modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.toString('base64') } }] } } });
    await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'speaking');
    const framesWhileSpeaking = frames;
    await page.waitForTimeout(300);
    assert.equal(frames, framesWhileSpeaking);
    callbacks.onmessage({ serverContent: { interrupted: true } });
    await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'listening').catch(async error => { console.log(await page.locator('#nobi-voice-panel').innerText(), errors); throw error; });
    await page.locator('#nobi-live-mute').click(); assert.equal(await page.locator('#nobi-live-mute').getAttribute('aria-pressed'), 'true');
    await page.locator('#nobi-voice-mute').click(); assert.equal(await page.locator('#nobi-voice-mute').getAttribute('aria-pressed'), 'true');
    const bounds = await page.locator('#nobi-voice-panel').boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    await page.screenshot({ path: 'test-results/voice-live-mobile.png' });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.screenshot({ path: 'test-results/voice-live-dark.png' });
    await page.locator('#nobi-live-end').click(); await page.locator('#nobi-live-start').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => window.__micTracks.every(track => track.readyState === 'ended')), true); mode = 'quota'; await page.locator('#nobi-live-start').click(); await page.getByText(/free quota is exhausted/).first().waitFor();
    assert.equal(await page.locator('#nobi-live-end').isHidden(), true);
    await page.reload(); await page.evaluate(() => { window.__denyMic = true; }); await page.locator('#nobi-voice-toggle').click(); await page.locator('#nobi-live-start').click();
    await page.getByText(/Microphone permission denied/).first().waitFor();
    assert.equal(await page.evaluate(() => window.__micRequests), 1);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); service.close(); await new Promise(resolve => server.close(resolve)); }
});

test('browser speech recognition: removes Kannada, falls back from kn-IN, continuous EN/HI loop, pause/resume, mute and retry', async () => {
  const chats = [];
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '../public')));
  app.post('/voice-assistant/chat', (req, res) => {
    chats.push(req.body);
    res.json({ text: req.body.language === 'hi-IN' ? 'नमस्ते, गोवा में विला उपलब्ध हैं।' : 'Here are villas in Coorg.', properties: [], bookings: [] });
  });
  app.get('/', async (req, res) => res.send('<html><head><meta name="csrf-token" content="test"><link rel="stylesheet" href="/css/style.css"><link rel="stylesheet" href="/css/theme.css"><link rel="stylesheet" href="/css/voice-assistant.css"></head><body>' + await ejs.renderFile(path.join(__dirname, '../views/includes/voice-assistant.ejs')) + '<script src="/js/voice-live.js"></script><script src="/js/voice-assistant.js"></script></body></html>'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ permissions: ['microphone'] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.addInitScript(() => {
      localStorage.setItem('nv-voice-language', 'kn-IN');
      window.__recInstances = [];
      window.__utterances = [];
      window.__micRequests = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        if (window.__denyMic) throw new DOMException('Denied', 'NotAllowedError');
        window.__micRequests = (window.__micRequests || 0) + 1;
        const ctx = new AudioContext(), osc = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
        osc.connect(dest); osc.start();
        return dest.stream;
      };
      window.SpeechRecognition = class {
        constructor() { window.__recInstances.push(this); this.aborted = false; }
        start() { window.__activeRec = this; setTimeout(() => { if (!this.aborted) this.onstart?.(); }, 10); }
        abort() { this.aborted = true; }
        stop() { this.aborted = true; this.onend?.(); }
      };
      Object.defineProperty(window, 'speechSynthesis', {
        value: {
          cancel() {},
          speak(u) {
            window.__utterances.push(u);
            setTimeout(() => u.onstart?.(), 10);
            setTimeout(() => u.onend?.(), 60);
          }
        }
      });
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    });

    await page.goto(base);
    await page.locator('#nobi-voice-toggle').click();
    const options = await page.locator('#nobi-voice-language option').evaluateAll(ns => ns.map(n => n.value));
    assert.deepEqual(options, ['en-IN', 'hi-IN']);
    assert.equal(await page.locator('#nobi-voice-language').inputValue(), 'en-IN');

    // Start Browser voice continuous conversation in English
    await page.locator('#nobi-voice-mic').click();
    await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'listening');
    await page.evaluate(() => {
      window.__activeRec.onresult({
        resultIndex: 0,
        results: [Object.assign([{ transcript: 'Find villas in Coorg' }], { isFinal: true })]
      });
    });
    await page.waitForFunction(() => window.__utterances.length === 1);
    // Automatically resumes listening after speech ends
    await page.waitForFunction(() => window.__recInstances.length >= 2 && document.querySelector('#nobi-voice-panel').dataset.state === 'listening');
    assert.equal(chats[0].language, 'en-IN');
    assert.equal(await page.evaluate(() => window.__micRequests), 0);

    // Switch to Hindi and speak again
    await page.locator('#nobi-voice-mute').waitFor();
    await page.locator('#nobi-live-end').click();
    await page.locator('#nobi-voice-language').selectOption('hi-IN');
    await page.locator('#nobi-voice-mic').click();
    await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'listening');
    await page.evaluate(() => {
      window.__activeRec.onresult({
        resultIndex: 0,
        results: [Object.assign([{ transcript: 'गोवा में विला दिखाओ' }], { isFinal: true })]
      });
    });
    await page.waitForFunction(() => window.__utterances.length === 2);
    assert.equal(chats[1].language, 'hi-IN');

    // Mute and unmute mic
    await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'listening');
    await page.locator('#nobi-live-mute').click();
    assert.equal(await page.locator('#nobi-voice-panel').getAttribute('data-state'), 'muted');
    await page.locator('#nobi-live-mute').click();
    await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'listening');

    // Permission denial via SpeechRecognition error shows Retry button
    await page.locator('#nobi-live-end').click();
    await page.locator('#nobi-voice-mic').click();
    await page.waitForFunction(() => document.querySelector('#nobi-voice-panel').dataset.state === 'listening');
    await page.evaluate(() => { window.__activeRec.onerror({ error: 'not-allowed' }); });
    await page.getByText(/Microphone permission (?:was )?denied/).waitFor();
    assert.equal(await page.locator('#nobi-voice-retry').isVisible(), true);

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
