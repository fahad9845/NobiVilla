const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createLiveService, runTool } = require('../utils/voice-live');
const { WebSocket } = require('ws');
class Socket extends EventEmitter {
  constructor() { super(); this.readyState = WebSocket.OPEN; this.bufferedAmount = 0; this.messages = []; }
  send(data) { this.messages.push(JSON.parse(data)); }
  close() { if (this.readyState !== WebSocket.CLOSED) { this.readyState = WebSocket.CLOSED; this.emit('close'); } }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(options = {}) {
  let callbacks, setup;
  const audio = [], text = [], responses = [];
  let closes = 0;
  const service = createLiveService({ ...options, connect: async args => { callbacks = args.callbacks; setup = args; return { sendRealtimeInput: value => audio.push(value), sendClientContent: value => text.push(value), sendToolResponse: value => responses.push(value), close: () => closes++ }; } });
  const ws = new Socket(); service.start(ws, { owner: 'test', language: 'English' });
  return { ws, service, audio, text, responses, callbacks: () => callbacks, setup: () => setup, closes: () => closes };
}
test('streams PCM and follow-up text in one session, VAD and interruption events', async () => {
  const f = fixture(); await tick();
  assert.equal(f.setup().config.realtimeInputConfig.automaticActivityDetection.disabled, false);
  assert.equal(f.setup().config.realtimeInputConfig.activityHandling, 'START_OF_ACTIVITY_INTERRUPTS');
  f.ws.emit('message', Buffer.alloc(1280), true);
  assert.equal(f.audio[0].audio.mimeType, 'audio/pcm;rate=16000');
  for (const text of ['Find Coorg villas', 'For four guests']) f.ws.emit('message', Buffer.from(JSON.stringify({ type: 'text', text })), false);
  assert.equal(f.text.length, 2);
  await f.callbacks().onmessage({ serverContent: { interrupted: true } });
  assert.ok(f.ws.messages.some(m => m.content?.interrupted));
  f.ws.emit('message', Buffer.from('{"type":"mute"}'), false);
  assert.equal(f.audio.at(-1).audioStreamEnd, true);
  f.ws.close(); assert.equal(f.closes(), 1); f.service.close();
});
test('quota/error is sanitized, closes upstream and releases connection', async () => {
  const f = fixture(); await tick();
  f.callbacks().onerror(new Error('429 secret-api-key'));
  assert.equal(f.ws.readyState, WebSocket.CLOSED);
  assert.match(f.ws.messages.at(-1).message, /quota/);
  assert.ok(!JSON.stringify(f.ws.messages).includes('secret-api-key')); assert.equal(f.closes(), 1); f.service.close();
});
test('tool calls validate and reject mutation, injection and private records', async () => {
  for (const call of [{ name: 'cancel_booking' }, { name: 'get_my_bookings' }, { name: 'search_properties', args: { query: { $ne: null } } }, { name: 'search_properties', args: { guests: -5 } }, { name: 'check_availability', args: { propertyId: 'bad' } }]) assert.ok((await runTool(call)).error);
  assert.equal((await runTool({ name: 'booking_help' })).actionUrl, '/listings');
});
test('tool results reach UI and Gemini, cancelled calls are discarded', async () => {
  let resolve;
  const f = fixture({ tool: () => new Promise(r => { resolve = r; }) }); await tick();
  const pending = f.callbacks().onmessage({ toolCall: { functionCalls: [{ name: 'search_properties', id: 'a', args: {} }] } });
  await f.callbacks().onmessage({ toolCallCancellation: { ids: ['a'] } });
  resolve({ properties: [] }); await pending; assert.equal(f.responses.length, 0);
  const next = f.callbacks().onmessage({ toolCall: { functionCalls: [{ name: 'search_properties', id: 'b', args: {} }] } });
  resolve({ properties: [{ title: 'Actual database result' }] }); await next;
  assert.equal(f.responses[0].functionResponses[0].id, 'b');
  assert.equal(f.ws.messages.at(-1).type, 'results'); f.ws.close(); f.service.close();
});
test('idle and maximum duration end silent sessions', async () => {
  for (const limits of [{ idle: 20, duration: 1000 }, { idle: 1000, duration: 20 }]) {
    const f = fixture({ limits }); await new Promise(resolve => setTimeout(resolve, 45));
    assert.equal(f.ws.readyState, WebSocket.CLOSED); f.service.close();
  }
});
test('invalid binary audio and excessive text are rejected', async () => {
  const f = fixture(); await tick(); f.ws.emit('message', Buffer.alloc(3), true); assert.equal(f.ws.readyState, WebSocket.CLOSED); f.service.close();
  const g = fixture(); await tick(); for (let i = 0; i < 13; i++) g.ws.emit('message', Buffer.from('{"type":"text","text":"hello"}'), false);
  assert.equal(g.text.length, 12); assert.equal(g.ws.readyState, WebSocket.CLOSED); g.service.close();
});
test('late connection after customer ends is immediately closed', async () => {
  let resolve, closed = false;
  const service = createLiveService({ connect: () => new Promise(r => { resolve = r; }) });
  const ws = new Socket(); service.start(ws, { owner: 'late', language: 'English' }); ws.close();
  resolve({ close() { closed = true; } }); await tick(); assert.equal(closed, true); service.close();
});

test('upstream resumption keeps the server-issued context handle', async () => {
  const f = fixture(); await tick();
  await f.callbacks().onmessage({ sessionResumptionUpdate: { resumable: true, newHandle: 'private-resume-handle' } });
  await f.callbacks().onmessage({ goAway: { timeLeft: '1s' } }); await tick();
  assert.equal(f.setup().config.sessionResumption.handle, 'private-resume-handle');
  assert.ok(f.ws.messages.some(message => message.state === 'reconnecting'));
  assert.ok(!JSON.stringify(f.ws.messages).includes('private-resume-handle'));
  f.ws.close(); f.service.close();
});
test('WebSocket tickets require matching origin and cookie and cannot be reused', async () => {
  const http = require('node:http');
  const oldKey = process.env.GEMINI_API_KEY, oldUrl = process.env.APP_URL;
  process.env.GEMINI_API_KEY = 'fake';
  const service = createLiveService({ connect: async () => ({ close() {} }) });
  const server = http.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); service.attach(server);
  const origin = `http://127.0.0.1:${server.address().port}`; process.env.APP_URL = origin;
  const ticket = (lang = 'en-IN') => {
    let status = 200, data;
    service.issue({ sessionID: 'browser', headers: { cookie: 'session=one' }, body: { language: lang } }, { set() { return this; }, status(code) { status = code; return this; }, json(value) { data = value; } });
    return { status, ticket: data?.ticket, data };
  };
  const connect = (value, headers) => new Promise(resolve => {
    const ws = new WebSocket(`${origin.replace('http:', 'ws:')}/voice-assistant/live?ticket=${value}`, { headers });
    ws.once('open', () => resolve(ws)); ws.once('error', () => resolve(null));
  });
  try {
    assert.equal(ticket('kn-IN').status, 400);
    assert.equal(ticket('hi-IN').status, 200);
    assert.equal(await connect(ticket().ticket, { origin: 'https://attacker.example', cookie: 'session=one' }), null);
    assert.equal(await connect(ticket().ticket, { origin, cookie: 'session=other' }), null);
    const value = ticket().ticket; const ws = await connect(value, { origin, cookie: 'session=one' }); assert.ok(ws);
    ws.close(); await new Promise(resolve => ws.once('close', resolve)); await tick();
    assert.equal(await connect(value, { origin, cookie: 'session=one' }), null);
  } finally {
    service.close(); await new Promise(resolve => server.close(resolve));
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = oldKey;
    if (oldUrl === undefined) delete process.env.APP_URL; else process.env.APP_URL = oldUrl;
  }
});
