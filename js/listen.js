// MicListener: owns the microphone, measures loudness for the waveform, and cuts the
// stream into speech segments (16 kHz mono Float32) at natural pauses.
// Used by the Gemini and offline engines, which transcribe one segment at a time.

const TARGET_RATE = 16000;

export class MicListener {
  /**
   * @param {object} o
   * @param {(pcm: Float32Array) => void} o.onSegment  called with each finished speech segment
   * @param {(speaking: boolean) => void} [o.onSpeech] speech started / stopped
   * @param {number} [o.minSpeechMs] keep collecting across short pauses until this much speech
   * @param {number} [o.pauseMs]     silence that ends a segment once minSpeechMs is reached
   * @param {number} [o.longPauseMs] silence that always ends a segment
   * @param {number} [o.maxMs]       hard cap on segment length
   */
  constructor(o) {
    this.o = { minSpeechMs: 1200, pauseMs: 650, longPauseMs: 1400, maxMs: 15000, onSpeech: () => {}, ...o };
    this.buf = []; this.bufLen = 0; this.pre = [];
    this.speaking = false; this.inSegment = false; this.speechMs = 0; this.silenceMs = 0;
    this.noise = 0.004; this.paused = false; this.level = 0;
  }

  async open(stream) {
    this.stream = stream || await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ac = new AC();
    if (this.ac.state === 'suspended') await this.ac.resume().catch(() => {});
    this.src = this.ac.createMediaStreamSource(this.stream);
    this.analyser = this.ac.createAnalyser();
    this.analyser.fftSize = 1024; this.analyser.smoothingTimeConstant = 0.6;
    this.src.connect(this.analyser);
    // ScriptProcessor is old but works in every browser without an extra worklet file
    this.proc = this.ac.createScriptProcessor(4096, 1, 1);
    this.proc.onaudioprocess = e => this.onAudio(e.inputBuffer.getChannelData(0));
    this.src.connect(this.proc);
    const mute = this.ac.createGain(); mute.gain.value = 0; // processor must be connected to run
    this.proc.connect(mute); mute.connect(this.ac.destination);
    return this.stream;
  }

  onAudio(input) {
    if (this.paused) return;
    const frame = downsample(input, this.ac.sampleRate, TARGET_RATE);
    const ms = (frame.length / TARGET_RATE) * 1000;
    let s = 0; for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
    const rms = Math.sqrt(s / frame.length);
    this.level = rms;
    // adaptive noise floor: follows quiet quickly, loud slowly
    this.noise = rms < this.noise ? this.noise * 0.9 + rms * 0.1 : this.noise * 0.995 + rms * 0.005;
    const voiced = rms > Math.max(0.01, this.noise * 2.6);

    if (voiced) {
      if (!this.inSegment) { this.inSegment = true; this.buf = this.pre.slice(); this.bufLen = this.buf.reduce((n, f) => n + f.length, 0); }
      if (!this.speaking) { this.speaking = true; this.o.onSpeech(true); }
      this.speechMs += ms; this.silenceMs = 0;
    } else if (this.inSegment) {
      this.silenceMs += ms;
      if (this.speaking && this.silenceMs > 250) { this.speaking = false; this.o.onSpeech(false); }
    }

    if (this.inSegment) {
      this.buf.push(frame); this.bufLen += frame.length;
      const lenMs = (this.bufLen / TARGET_RATE) * 1000;
      const enough = this.speechMs >= this.o.minSpeechMs;
      if ((enough && this.silenceMs >= this.o.pauseMs) || this.silenceMs >= this.o.longPauseMs || lenMs >= this.o.maxMs) this.flush();
    } else {
      // keep ~300 ms before speech starts so the first syllable isn't clipped
      this.pre.push(frame);
      while (this.pre.length > 2) this.pre.shift();
    }
  }

  // end the current segment now (e.g. a structure chip was tapped mid-sentence)
  flush() {
    if (!this.inSegment) return false;
    const enoughSpeech = this.speechMs >= 250;
    const out = new Float32Array(this.bufLen);
    let off = 0; for (const f of this.buf) { out.set(f, off); off += f.length; }
    this.buf = []; this.bufLen = 0; this.pre = []; this.inSegment = false; this.speechMs = 0; this.silenceMs = 0;
    if (this.speaking) { this.speaking = false; this.o.onSpeech(false); }
    if (enoughSpeech) { this.o.onSegment(out); return true; }
    return false;
  }

  pause() { this.flush(); this.paused = true; }
  resume() { this.paused = false; }

  close({ keepStream = false } = {}) {
    this.flush();
    try { this.proc && (this.proc.onaudioprocess = null, this.proc.disconnect()); } catch {}
    try { this.src && this.src.disconnect(); } catch {}
    try { this.ac && this.ac.close(); } catch {}
    if (!keepStream) try { this.stream && this.stream.getTracks().forEach(t => t.stop()); } catch {}
  }
}

function downsample(input, from, to) {
  if (from === to) return new Float32Array(input);
  const ratio = from / to;
  const n = Math.floor(input.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.min(input.length, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += input[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}

// 16-bit PCM WAV, base64 — what Gemini accepts as inline audio
export function wavBase64(pcm, rate = TARGET_RATE) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  const bytes = new Uint8Array(buf); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
