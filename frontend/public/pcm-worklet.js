// Runs on the audio thread. Converts mic audio (usually 44.1/48 kHz float)
// into 16 kHz mono 16-bit PCM, posted in ~100 ms chunks, which is what
// Sarvam's realtime speech-to-text expects.
const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 1600; // 100 ms at 16 kHz
// Keep speech (up to about 7 kHz) and remove what 16 kHz can't hold (above 8 kHz).
// Without this, a 10 kHz hiss would come out as a false 6 kHz sound, right where
// "s" and "sh" are.
const CUTOFF_HZ = 7600;
const TAPS = 95;

/** Windowed-sinc low-pass filter coefficients (Blackman window), summing to 1. */
function lowPass(sampleRate, cutoff, taps) {
  const fc = cutoff / sampleRate;
  const mid = (taps - 1) / 2;
  const h = new Float32Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const x = i - mid;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
    h[i] = sinc * w;
    sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  return h;
}

class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.pos = 0; // fractional read position into the incoming stream
    this.out = new Int16Array(CHUNK_SAMPLES);
    this.outLen = 0;
    // No filter needed if the mic already runs at 16 kHz.
    this.taps = sampleRate > TARGET_RATE ? lowPass(sampleRate, CUTOFF_HZ, TAPS) : null;
    // The last samples of the previous block, so the filter runs smoothly across blocks.
    this.history = new Float32Array(this.taps ? TAPS - 1 : 0);
    this.buffer = new Float32Array(0);
    this.filtered = new Float32Array(0);
  }

  /** Filters one block, carrying the filter's state over to the next block. */
  filter(channel) {
    const taps = this.taps;
    if (!taps) return channel;
    const n = channel.length;
    const keep = this.history.length;
    if (this.buffer.length !== keep + n) {
      this.buffer = new Float32Array(keep + n);
      this.filtered = new Float32Array(n);
    }
    this.buffer.set(this.history, 0);
    this.buffer.set(channel, keep);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = 0; k < taps.length; k++) acc += taps[k] * this.buffer[i + k];
      this.filtered[i] = acc;
    }
    this.history.set(this.buffer.subarray(n));
    return this.filtered;
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    const channel = this.filter(input);

    // Linear-interpolation resampling.
    while (this.pos < channel.length - 1) {
      const i = Math.floor(this.pos);
      const frac = this.pos - i;
      const sample = channel[i] * (1 - frac) + channel[i + 1] * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.out[this.outLen++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      if (this.outLen === CHUNK_SAMPLES) {
        this.port.postMessage(this.out.buffer.slice(0));
        this.outLen = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= channel.length;

    // Report loudness (of the raw mic signal) so the UI can animate the mic button.
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    this.port.postMessage({ level: Math.sqrt(sum / input.length) });
    return true;
  }
}

registerProcessor('pcm-processor', PcmProcessor);
