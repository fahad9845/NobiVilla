/* Live audio controller. The browser speech implementation remains the fallback. */
window.NobiLive = class {
  constructor(ui) { this.ui = ui; this.sources = new Set(); this.epoch = 0; this.active = false; this.muted = false; this.speakerMuted = false; this.outputActive = false; }
  state(state, label) {
    this.ui.state(state, label || ({
      connecting: 'Connecting...',
      reconnecting: 'Reconnecting...',
      listening: 'Listening',
      thinking: 'Processing',
      speaking: 'Speaking',
      muted: 'Microphone Muted',
      idle: 'Conversation Ended'
    }[state] || 'Ready'));
  }
  async start(language, token) {
    if (this.active) return;
    this.active = true; const epoch = ++this.epoch;
    this.ui.retry?.(false);
    this.ui.active(true); this.state('connecting');
    try {
      if (!window.isSecureContext) throw new Error('Microphone access requires HTTPS or localhost. Open NobiVilla using a secure address.');
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw new Error('This browser cannot capture live audio. Open this page in Chrome or Edge, or use Browser voice or text input.');
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Audio playback is unsupported in this browser. Use text input.');
      this.context = new AudioContextClass();
      await this.context.resume();
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch (error) {
        // Some devices reject processing constraints but can still provide a raw stream.
        if (!['NotSupportedError', 'OverconstrainedError'].includes(error.name) || epoch !== this.epoch) throw error;
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (epoch !== this.epoch) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      stream.getAudioTracks().forEach(track => {
        track.onended = () => {
          if (epoch === this.epoch && this.active) this.fail('Microphone connection interrupted. Check your microphone and retry.');
        };
      });
      if (this.context.state === 'suspended') await this.context.resume();
      await this.context.audioWorklet.addModule('/js/voice-capture.js');
      if (epoch !== this.epoch) return;
      this.capture = new AudioWorkletNode(this.context, 'nobi-capture');
      this.input = this.context.createMediaStreamSource(stream);
      this.inputMeter = this.context.createAnalyser(); this.inputMeter.fftSize = 256;
      this.outputMeter = this.context.createAnalyser(); this.outputMeter.fftSize = 256;
      this.gain = this.context.createGain(); this.gain.gain.value = this.speakerMuted ? 0 : 1;
      this.gain.connect(this.outputMeter).connect(this.context.destination);
      this.silence = this.context.createGain(); this.silence.gain.value = 0;
      this.input.connect(this.inputMeter).connect(this.capture).connect(this.silence).connect(this.context.destination);
      this.capture.port.onmessage = ({ data }) => {
        if (this.ready && !this.muted && !this.outputActive && this.ws?.readyState === WebSocket.OPEN) {
          if (this.ws.bufferedAmount > 128000) return this.fail('Your connection is too slow for live audio.');
          this.ws.send(data);
        }
      };
      const response = await fetch('/voice-assistant/session', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': token, accept: 'application/json' }, body: JSON.stringify({ language }) });
      const data = await response.json();
      if (epoch !== this.epoch) return;
      if (!response.ok) throw new Error(data.error || 'Live voice is unavailable.');
      const url = new URL('/voice-assistant/live', location.href); url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'; url.searchParams.set('ticket', data.ticket);
      this.ws = new WebSocket(url);
      this.timeout = setTimeout(() => this.fail('Live connection timed out. Retry or use Browser voice.'), 20000);
      this.ws.onmessage = event => { if (epoch === this.epoch) this.receive(JSON.parse(event.data)); };
      this.ws.onerror = () => { if (epoch === this.epoch) this.fail('Live connection failed. Retry or use Browser voice or text.'); };
      this.ws.onclose = () => { if (epoch === this.epoch) this.fail('Conversation ended. Retry or use Browser voice or text.'); };
      this.animate();
    } catch (error) {
      if (epoch !== this.epoch) return;
      const messages = {
        NotAllowedError: 'Microphone permission denied. Allow microphone access for this site in your browser and Windows privacy settings, then click Retry. Text input is available.',
        NotFoundError: 'No microphone detected. Connect or enable a microphone, then click Retry. Text input is available.',
        NotReadableError: 'The microphone could not be opened. Check privacy settings and close other apps using it, then click Retry.',
        NotSupportedError: 'This browser could not open the microphone. Open NobiVilla in Chrome or Edge with microphone access enabled, or use text input.',
        OverconstrainedError: 'This microphone does not support the requested audio settings. Try another input device or use text input.'
      };
      this.fail(messages[error.name] || error.message);
    }
  }
  receive(message) {
    if (message.type === 'error') return this.fail(message.message);
    if (message.type === 'ready') { clearTimeout(this.timeout); this.ready = true; this.state(this.muted ? 'muted' : 'listening'); return; }
    if (message.type === 'state') { if (message.state === 'reconnecting') { this.ready = false; this.flush(); } this.state(message.state); }
    if (message.type === 'results') this.ui.results(message.result);
    const c = message.content;
    if (!c) return;
    if (c.interrupted) { this.flush(); this.userLine = this.modelLine = null; this.state(this.muted ? 'muted' : 'listening'); }
    if (c.inputTranscription?.text) { this.line('user', c.inputTranscription.text); this.state('thinking'); }
    if (c.outputTranscription?.text) this.line('model', c.outputTranscription.text);
    if (!c.interrupted) for (const part of c.modelTurn?.parts || []) {
      if (part.inlineData?.mimeType?.startsWith('audio/pcm')) this.play(part.inlineData);
    }
    if (c.turnComplete) { this.userLine = this.modelLine = null; if (!this.sources.size) this.state(this.muted ? 'muted' : 'listening'); }
  }
  line(role, text) {
    const key = role === 'user' ? 'userLine' : 'modelLine';
    if (!this[key]) this[key] = this.ui.message(role === 'user' ? 'user' : 'assistant', '');
    this[key].textContent += text;
    this[key].parentElement.scrollTop = this[key].parentElement.scrollHeight;
  }
  play(audio) {
    if (this.speakerMuted || !this.context) return;
    const raw = atob(audio.data), buffer = new ArrayBuffer(raw.length), view = new DataView(buffer);
    for (let i = 0; i < raw.length; i++) view.setUint8(i, raw.charCodeAt(i));
    const rate = Number(audio.mimeType.match(/rate=(\d+)/)?.[1] || 24000);
    if (rate < 8000 || rate > 48000 || raw.length % 2) return;
    const pcm = this.context.createBuffer(1, raw.length / 2, rate), samples = pcm.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    const source = this.context.createBufferSource(); source.buffer = pcm; source.connect(this.gain);
    this.outputActive = true;
    this.next = Math.max(this.context.currentTime, this.next || 0);
    if (this.next - this.context.currentTime > 20) return this.fail('Audio playback fell behind. Please restart.');
    source.start(this.next); this.next += pcm.duration; this.sources.add(source); this.state('speaking');
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
      if (!this.sources.size) {
        this.outputActive = false;
        if (this.active) this.state(this.muted ? 'muted' : 'listening');
      }
    };
  }
  flush() { for (const source of this.sources) { source.onended = null; try { source.stop(); } catch {} source.disconnect(); } this.sources.clear(); this.outputActive = false; this.next = 0; }
  text(text) { if (!this.ready) return false; this.flush(); this.ui.message('user', text); this.userLine = null; this.ws.send(JSON.stringify({ type: 'text', text })); this.state('thinking'); return true; }
  mute() { this.muted = !this.muted; this.stream?.getAudioTracks().forEach(track => { track.enabled = !this.muted; }); if (this.muted && this.ready) this.ws.send(JSON.stringify({ type: 'mute' })); return this.muted; }
  speaker(value) { this.speakerMuted = value; if (this.gain) this.gain.gain.value = value ? 0 : 1; if (value) this.flush(); }
  animate() {
    if (!this.active) return;
    if (this.muted && !this.sources.size) {
      this.ui.wave(0);
    } else {
      const values = new Uint8Array(256);
      const meter = this.sources.size ? this.outputMeter : this.inputMeter;
      meter.getByteTimeDomainData(values);
      const rms = Math.sqrt(values.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / values.length);
      this.ui.wave(Math.min(1, rms * 5));
    }
    this.frame = requestAnimationFrame(() => this.animate());
  }
  fail(message) { this.end(); this.ui.message('assistant', message); this.ui.retry?.(true); this.state('error', message); }
  end() {
    this.active = this.ready = false; this.epoch++; clearTimeout(this.timeout); cancelAnimationFrame(this.frame);
    this.flush(); this.ws?.close(); this.ws = null;
    this.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); }); this.stream = null;
    this.capture?.disconnect(); this.input?.disconnect(); this.silence?.disconnect();
    if (this.context && this.context.state !== 'closed') void this.context.close(); this.context = null;
    this.userLine = this.modelLine = null; this.muted = false;
    this.ui.wave(0); this.ui.active(false); this.state('idle', 'Conversation Ended');
  }
};
