/* AudioWorklet: mono PCM16 at 16 kHz, 40 ms frames. */
class NobiCapture extends AudioWorkletProcessor {
  constructor() { super(); this.samples = []; this.phase = 0; this.total = 0; this.count = 0; }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const sample of input) {
      this.total += sample; this.count++; this.phase += 16000;
      if (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        this.samples.push(Math.round(Math.max(-1, Math.min(1, this.total / this.count)) * 32767));
        this.total = this.count = 0;
        if (this.samples.length === 640) {
          const buffer = new ArrayBuffer(1280), view = new DataView(buffer);
          this.samples.forEach((value, index) => view.setInt16(index * 2, value, true));
          this.port.postMessage(buffer, [buffer]); this.samples = [];
        }
      }
    }
    return true;
  }
}
registerProcessor('nobi-capture', NobiCapture);
