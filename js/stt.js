// Speech engines for dictation.
//  browser — the browser's own live recognition (Chrome/Edge/Safari). Instant, but some
//            browsers (Brave, Chromium on Linux, in-app browsers) silently don't work.
//  gemini  — our mic recorder cuts speech at pauses; each piece is transcribed by Gemini
//            with the earlier text as context. Smartest punctuation, handles Hinglish.
//  offline — same recorder, transcribed by Whisper running in the browser. No key needed.
import { getSettings } from './store.js';
import * as ai from './ai.js';
import { wavBase64 } from './listen.js';

export const LANG_NAMES = {
  'en-IN': ['English (Indian accent)', 'english'], 'en-US': ['English', 'english'], 'en-GB': ['English (British)', 'english'],
  'hi-IN': ['Hindi', 'hindi'], 'kn-IN': ['Kannada', 'kannada'], 'ta-IN': ['Tamil', 'tamil'], 'te-IN': ['Telugu', 'telugu'],
  'ml-IN': ['Malayalam', 'malayalam'], 'ja-JP': ['Japanese', 'japanese'],
};
export const ENGINE_LABEL = { browser: 'Browser', gemini: 'Gemini', offline: 'Offline' };

const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
export function offlineModel() {
  const m = getSettings().sttOffline || (isMobile ? 'tiny' : 'base');
  return m === 'tiny' ? 'Xenova/whisper-tiny' : 'Xenova/whisper-base';
}

// Which engine to start with. "auto" remembers if browser speech failed on this device before.
export function pickEngine(speechSupported) {
  const pref = getSettings().sttEngine || 'auto';
  if (pref === 'browser' && speechSupported) return 'browser';
  if (pref === 'gemini' && ai.hasKey()) return 'gemini';
  if (pref === 'offline') return 'offline';
  if (speechSupported && localStorage.getItem('nai.sttBroken') !== '1') return 'browser';
  return ai.hasKey() ? 'gemini' : 'offline';
}
export const fallbackEngine = () => (ai.hasKey() ? 'gemini' : 'offline');

// ---------- Whisper worker ----------
let worker = null; let rid = 0; const waits = new Map(); let state = 'idle';
const files = {};
export const offlineState = () => state;

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./whisper-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'progress') {
      files[m.file] = [m.loaded, m.total];
      const v = Object.values(files);
      const pct = Math.round(100 * v.reduce((a, x) => a + x[0], 0) / Math.max(1, v.reduce((a, x) => a + x[1], 0)));
      document.dispatchEvent(new CustomEvent('stt-progress', { detail: pct }));
      return;
    }
    const w = waits.get(m.id); if (!w) return;
    waits.delete(m.id);
    if (m.type === 'error') { state = 'error'; w.reject(new Error(m.message)); } else { state = 'ready'; w.resolve(m); }
  };
  worker.onerror = () => { state = 'error'; waits.forEach(w => w.reject(new Error('Offline model crashed'))); waits.clear(); worker = null; };
  return worker;
}
const call = (msg, transfer) => new Promise((resolve, reject) => {
  const id = ++rid; waits.set(id, { resolve, reject }); getWorker().postMessage({ id, ...msg }, transfer || []);
});

export async function loadOffline() {
  if (state === 'ready') return;
  state = 'loading';
  document.dispatchEvent(new CustomEvent('stt-progress', { detail: 0 }));
  await call({ type: 'load', model: offlineModel() });
  state = 'ready';
  document.dispatchEvent(new CustomEvent('stt-progress', { detail: 100 }));
}

// Whisper sometimes "hears" these in near-silence
const HALLUCINATION = /^(\s*[[(].*[\])]\s*|thank you\.?|thanks for watching!?|you\.?|bye\.?|\.+|subtitles by.*|ok\.?)$/i;

async function offlineText(pcm, lang) {
  const language = (LANG_NAMES[lang] || LANG_NAMES['en-IN'])[1];
  const copy = new Float32Array(pcm);
  const r = await call({ type: 'transcribe', model: offlineModel(), audio: copy, language }, [copy.buffer]);
  const t = (r.text || '').trim();
  return HALLUCINATION.test(t) ? '' : t;
}

let geminiDownToast = 0;
/** Transcribe one segment. Gemini first when chosen; on failure (quota, offline) fall back to Whisper. */
export async function transcribe(pcm, engine, { lang = 'en-IN', context = '', onNotice = () => {} } = {}) {
  if (engine === 'gemini' && ai.hasKey()) {
    try {
      const t = await ai.transcribeAudio(wavBase64(pcm), { langName: (LANG_NAMES[lang] || LANG_NAMES['en-IN'])[0], context });
      return HALLUCINATION.test(t) ? '' : t;
    } catch (e) {
      if (Date.now() - geminiDownToast > 30000) { geminiDownToast = Date.now(); onNotice('Gemini didn’t answer (' + String(e.message).slice(0, 60) + ') — using the offline model for this part.'); }
    }
  }
  return offlineText(pcm, lang);
}
