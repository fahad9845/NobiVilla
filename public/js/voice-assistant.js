(() => {
  'use strict';
  const panel = document.getElementById('nobi-voice-panel');
  if (!panel) return;
  const toggle = document.getElementById('nobi-voice-toggle');
  const close = document.getElementById('nobi-voice-close');
  const mic = document.getElementById('nobi-voice-mic');
  const stop = document.getElementById('nobi-voice-stop');
  const retry = document.getElementById('nobi-voice-retry');
  const mute = document.getElementById('nobi-voice-mute');
  const language = document.getElementById('nobi-voice-language');
  const status = document.getElementById('nobi-voice-status');
  const transcript = document.getElementById('nobi-voice-transcript');
  const results = document.getElementById('nobi-voice-results');
  const form = document.getElementById('nobi-voice-form');
  const input = document.getElementById('nobi-voice-input');
  const token = document.querySelector('meta[name="csrf-token"]')?.content;
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supportedLanguages = ['en-IN', 'hi-IN'];
  const history = [];

  let recognition = null;
  let recognizing = false;
  let browserLoopActive = false;
  let browserMuted = false;
  let processing = false;
  let speaking = false;
  let speakerMuted = false;
  let interimBubble = null;
  let restartTimer = null;
  let noSpeechCount = 0;
  let lastMode = 'live';
  let meterStream = null;
  let meterCtx = null;
  let meterFrame = null;

  // Ensure previously saved Kannada ('kn-IN') or unsupported values fall back to English.
  try {
    const savedLang = localStorage.getItem('nv-voice-language');
    language.value = supportedLanguages.includes(savedLang) ? savedLang : 'en-IN';
    localStorage.setItem('nv-voice-language', language.value);
  } catch {
    if (!supportedLanguages.includes(language.value)) language.value = 'en-IN';
  }

  const start = document.getElementById('nobi-live-start');
  const end = document.getElementById('nobi-live-end');
  const micMute = document.getElementById('nobi-live-mute');

  function setWave(level) {
    panel.querySelectorAll('.nobi-voice-waveform i').forEach((bar, i) => {
      bar.style.height = `${4 + level * (i === 2 ? 24 : 16)}px`;
    });
  }

  function setConversationControls(active) {
    start.hidden = active;
    end.hidden = micMute.hidden = !active;
    mic.hidden = active;
    language.disabled = active;
    micMute.textContent = 'Mute mic';
    micMute.setAttribute('aria-pressed', 'false');
    panel.dataset.live = String(active);
  }

  const live = new window.NobiLive({
    state: setState,
    message: addMessage,
    active: setConversationControls,
    wave: setWave,
    retry: show => { retry.hidden = !show; },
    results(data) {
      results.replaceChildren();
      addPropertyCards(data.properties || (data.property ? [data.property] : []));
      if (data.actionUrl) {
        const link = document.createElement('a');
        link.href = data.actionUrl;
        link.textContent = 'Continue on NobiVilla';
        results.append(link);
      }
    }
  });

  start.addEventListener('click', () => {
    lastMode = 'live';
    retry.hidden = true;
    stopBrowserConversation(false);
    stopSpeaking();
    live.start(language.value, token);
  });

  end.addEventListener('click', () => {
    retry.hidden = true;
    if (live.active) live.end();
    if (browserLoopActive) stopBrowserConversation(true);
  });

  micMute.addEventListener('click', () => {
    if (live.active) {
      const value = live.mute();
      micMute.textContent = value ? 'Unmute mic' : 'Mute mic';
      micMute.setAttribute('aria-pressed', String(value));
      setState(value ? 'muted' : 'listening', value ? 'Microphone Muted' : 'Listening');
      return;
    }
    if (browserLoopActive) {
      browserMuted = !browserMuted;
      micMute.textContent = browserMuted ? 'Unmute mic' : 'Mute mic';
      micMute.setAttribute('aria-pressed', String(browserMuted));
      if (browserMuted) {
        pauseRecognition();
        stopMeter();
        setState('muted', 'Microphone Muted');
      } else {
        setState('listening', 'Listening');
        resumeBrowserListening();
      }
    }
  });

  retry.addEventListener('click', () => {
    retry.hidden = true;
    if (lastMode === 'browser') startBrowserConversation();
    else live.start(language.value, token);
  });

  function setState(value, label) {
    panel.dataset.state = value;
    status.querySelector('span:last-child').textContent = label;
  }

  function openPanel() {
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Close Nobi Voice');
  }

  function stopSpeaking() {
    window.speechSynthesis?.cancel();
    speaking = false;
    stop.hidden = true;
    if (!recognizing && !live.active && !browserLoopActive) setState('idle', 'Ready');
  }

  function closePanel() {
    live.end();
    stopBrowserConversation(true);
    stopSpeaking();
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open Nobi Voice');
  }

  function addMessage(role, text, pending = false) {
    const message = document.createElement('p');
    message.className = `nobi-voice-message ${role}${pending ? ' pending' : ''}`;
    message.textContent = text;
    transcript.append(message);
    transcript.scrollTop = transcript.scrollHeight;
    return message;
  }

  function clearInterim() {
    if (interimBubble) {
      interimBubble.remove();
      interimBubble = null;
    }
  }

  function updateInterim(text) {
    if (!text) { clearInterim(); return; }
    if (!interimBubble) interimBubble = addMessage('user', text, true);
    else interimBubble.textContent = text;
    transcript.scrollTop = transcript.scrollHeight;
  }

  function addPropertyCards(items) {
    for (const item of items.slice(0, 6)) {
      const card = document.createElement('article');
      card.className = 'nobi-voice-card';
      const image = document.createElement('img');
      image.src = item.image || '/images/property.svg';
      image.alt = item.title || 'NobiVilla property';
      image.loading = 'lazy';
      image.addEventListener('error', () => { image.src = '/images/property.svg'; }, { once: true });
      const copy = document.createElement('div');
      const title = document.createElement('h3');
      title.textContent = item.title;
      const location = document.createElement('p');
      location.textContent = item.location;
      const details = document.createElement('p');
      details.textContent = `${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(item.price)} / night · ${item.guests} guests`;
      const link = document.createElement('a');
      link.href = item.url;
      link.textContent = 'View property & booking';
      copy.append(title, location, details, link);
      card.append(image, copy);
      results.append(card);
    }
  }

  function addBookingCards(items, actionUrl) {
    for (const item of items.slice(0, 5)) {
      const card = document.createElement('article');
      card.className = 'nobi-voice-card nobi-voice-booking';
      const copy = document.createElement('div');
      const title = document.createElement('h3');
      title.textContent = item.title;
      const details = document.createElement('p');
      details.textContent = `${item.status} · ${item.checkIn || 'Date not set'} to ${item.checkOut || 'Date not set'}`;
      const link = document.createElement('a');
      link.href = item.url;
      link.textContent = 'Open booking';
      copy.append(title, details, link);
      card.append(copy);
      results.append(card);
    }
    if (actionUrl && !items.length) {
      const link = document.createElement('a');
      link.className = 'button secondary';
      link.href = actionUrl;
      link.textContent = 'Open My Bookings';
      results.append(link);
    }
  }

  function resumeBrowserListening() {
    if (!browserLoopActive || browserMuted || processing || speaking || recognizing) return;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      if (browserLoopActive && !browserMuted && !processing && !speaking && !recognizing) {
        startRecognitionTurn();
      }
    }, 250);
  }

  function speak(text) {
    if (speakerMuted || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      speaking = false;
      if (browserLoopActive) {
        if (browserMuted) setState('muted', 'Microphone Muted');
        else { setState('listening', 'Listening'); resumeBrowserListening(); }
      } else {
        setState('idle', 'Ready');
      }
      return;
    }
    pauseRecognition();
    stopMeter();
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language.value;
    utterance.rate = 0.96;
    utterance.pitch = 1;
    speaking = true;
    utterance.onstart = () => {
      speaking = true;
      stop.hidden = false;
      setState('speaking', 'Speaking');
    };
    const finishSpeech = (fallbackLabel) => {
      speaking = false;
      stop.hidden = true;
      if (browserLoopActive) {
        if (browserMuted) setState('muted', 'Microphone Muted');
        else { setState('listening', 'Listening'); resumeBrowserListening(); }
      } else {
        setState('idle', fallbackLabel);
      }
    };
    utterance.onend = () => finishSpeech('Ready');
    utterance.onerror = event => finishSpeech(event.error === 'canceled' ? 'Speech stopped' : 'Text response is available');
    window.speechSynthesis.speak(utterance);
  }

  async function send(message) {
    const clean = message.trim();
    if (!clean) return;
    if (live.active) {
      if (!live.text(clean)) addMessage('assistant', 'Please wait for the live connection.');
      return;
    }
    if (processing) return;
    processing = true;
    pauseRecognition();
    stopMeter();
    clearInterim();
    addMessage('user', clean);
    history.push({ role: 'user', content: clean });
    const pending = addMessage('assistant', 'Thinking...', true);
    setState('processing', 'Processing');
    results.replaceChildren();
    try {
      const response = await fetch('/voice-assistant/chat', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': token,
          accept: 'application/json'
        },
        body: JSON.stringify({ message: clean, language: language.value, history: history.slice(-8, -1) })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Nobi Voice is unavailable.');
      pending.remove();
      addMessage('assistant', data.text);
      history.push({ role: 'model', content: data.text });
      addPropertyCards(data.properties || []);
      addBookingCards(data.bookings || [], data.actionUrl);
      if (data.requiresLogin && data.actionUrl) {
        const link = document.createElement('a');
        link.className = 'button secondary';
        link.href = data.actionUrl;
        link.textContent = 'Sign in to view bookings';
        results.append(link);
      }
      processing = false;
      speak(data.text);
    } catch (error) {
      processing = false;
      pending.remove();
      addMessage('assistant', error.message);
      if (browserLoopActive && !browserMuted) {
        setState('listening', 'Listening');
        resumeBrowserListening();
      } else {
        setState('idle', 'Use text input to continue');
      }
    }
  }

  async function startMeter() {
    if (meterStream || !navigator.mediaDevices?.getUserMedia) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      meterStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      meterCtx = new AudioContextClass();
      if (meterCtx.state === 'suspended') await meterCtx.resume();
      const source = meterCtx.createMediaStreamSource(meterStream);
      const analyser = meterCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const values = new Uint8Array(256);
      const tick = () => {
        if (!meterStream || !recognizing || browserMuted) { setWave(0); return; }
        analyser.getByteTimeDomainData(values);
        const rms = Math.sqrt(values.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / values.length);
        setWave(Math.min(1, rms * 5));
        meterFrame = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      /* Fallback gracefully if secondary meter stream is unavailable; SpeechRecognition still runs. */
    }
  }

  function stopMeter() {
    cancelAnimationFrame(meterFrame);
    meterFrame = null;
    if (meterStream) {
      meterStream.getTracks().forEach(t => t.stop());
      meterStream = null;
    }
    if (meterCtx && meterCtx.state !== 'closed') void meterCtx.close();
    meterCtx = null;
    setWave(0);
  }

  function pauseRecognition() {
    clearTimeout(restartTimer);
    if (recognition) {
      const activeRec = recognition;
      recognition = null;
      recognizing = false;
      try {
        activeRec.onresult = null;
        activeRec.onerror = null;
        activeRec.onend = null;
        if (typeof activeRec.abort === 'function') activeRec.abort();
        else activeRec.stop?.();
      } catch {}
    }
  }

  function stopBrowserConversation(updateState = true) {
    browserLoopActive = false;
    browserMuted = false;
    noSpeechCount = 0;
    pauseRecognition();
    stopMeter();
    clearInterim();
    setConversationControls(false);
    mic.setAttribute('aria-pressed', 'false');
    mic.querySelector('span').textContent = 'Browser voice';
    if (updateState && !live.active) setState('idle', 'Conversation Ended');
  }

  function startRecognitionTurn() {
    if (!browserLoopActive || browserMuted || processing || speaking || recognizing) return;
    if (!SpeechRecognition) {
      stopBrowserConversation(false);
      setState('error', 'Speech recognition is unavailable in this browser. Use Chrome or Edge, or type below.');
      input.focus();
      return;
    }
    pauseRecognition();
    const rec = new SpeechRecognition();
    recognition = rec;
    rec.lang = language.value;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (recognition !== rec) return;
      recognizing = true;
      mic.setAttribute('aria-pressed', 'true');
      mic.querySelector('span').textContent = 'Listening';
      setState('listening', 'Listening');
      void startMeter();
    };

    rec.onresult = event => {
      if (recognition !== rec) return;
      noSpeechCount = 0;
      let finalText = '';
      let interimText = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        if (event.results[index].isFinal) finalText += event.results[index][0].transcript;
        else interimText += event.results[index][0].transcript;
      }
      if (interimText.trim()) updateInterim(interimText.trim());
      if (finalText.trim()) {
        clearInterim();
        input.value = '';
        pauseRecognition();
        void send(finalText.trim());
      }
    };

    rec.onerror = event => {
      if (recognition !== rec) return;
      recognizing = false;
      clearInterim();
      stopMeter();
      if (event.error === 'no-speech') {
        noSpeechCount += 1;
        if (noSpeechCount < 3 && browserLoopActive && !browserMuted) {
          setState('listening', 'No speech detected — listening...');
          return;
        }
        stopBrowserConversation(false);
        retry.hidden = false;
        setState('error', 'No speech detected. Click Retry or use text input.');
        return;
      }
      const fatalErrors = {
        'not-allowed': 'Microphone permission was denied. Allow microphone access and click Retry, or use text input.',
        'service-not-allowed': 'Microphone permission was denied. Allow microphone access and click Retry, or use text input.',
        'audio-capture': 'No microphone detected. Connect a microphone and click Retry.',
        'language-not-supported': 'Selected language is not supported by your browser speech recognition.',
        network: 'Speech recognition unavailable due to a network error. Click Retry or use text input.'
      };
      stopBrowserConversation(false);
      retry.hidden = false;
      setState('error', fatalErrors[event.error] || 'Microphone connection interrupted. Click Retry or use text input.');
    };

    rec.onend = () => {
      if (recognition !== rec) return;
      recognizing = false;
      recognition = null;
      stopMeter();
      if (browserLoopActive && !browserMuted && !processing && !speaking) {
        resumeBrowserListening();
      }
    };

    try {
      rec.start();
    } catch {
      recognizing = false;
      recognition = null;
      stopBrowserConversation(false);
      retry.hidden = false;
      setState('error', 'Speech recognition could not start. Click Retry.');
    }
  }

  async function startBrowserConversation() {
    lastMode = 'browser';
    retry.hidden = true;
    if (!window.isSecureContext) {
      setState('error', 'Microphone access requires HTTPS or localhost.');
      return;
    }
    if (!SpeechRecognition) {
      setState('error', 'Speech recognition is unavailable in this browser. Use Chrome or Edge, or type below.');
      input.focus();
      return;
    }
    if (browserLoopActive) {
      stopBrowserConversation(true);
      return;
    }
    live.end();
    stopSpeaking();
    browserLoopActive = true;
    browserMuted = false;
    noSpeechCount = 0;
    setConversationControls(true);
    setState('listening', 'Listening');
    startRecognitionTurn();
  }

  toggle.addEventListener('click', () => (panel.hidden ? openPanel() : closePanel()));
  close.addEventListener('click', closePanel);
  mic.addEventListener('click', startBrowserConversation);
  stop.addEventListener('click', () => {
    stopSpeaking();
    if (browserLoopActive && !browserMuted) {
      setState('listening', 'Listening');
      resumeBrowserListening();
    }
  });

  mute.addEventListener('click', () => {
    speakerMuted = !speakerMuted;
    live.speaker(speakerMuted);
    mute.setAttribute('aria-pressed', String(speakerMuted));
    mute.setAttribute('aria-label', speakerMuted ? 'Unmute voice' : 'Mute voice');
    if (speakerMuted) {
      stopSpeaking();
      if (browserLoopActive && !browserMuted) {
        setState('listening', 'Listening');
        resumeBrowserListening();
      }
    }
  });

  language.addEventListener('change', () => {
    if (!supportedLanguages.includes(language.value)) language.value = 'en-IN';
    try { localStorage.setItem('nv-voice-language', language.value); } catch {}
    if (browserLoopActive && !browserMuted && !processing && !speaking) {
      pauseRecognition();
      startRecognitionTurn();
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const message = input.value;
    input.value = '';
    void send(message);
  });

  window.addEventListener('pagehide', () => {
    live.end();
    stopBrowserConversation(false);
    window.speechSynthesis?.cancel();
  });
})();
