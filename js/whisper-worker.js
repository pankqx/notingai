// Offline speech-to-text: OpenAI's Whisper model running inside the browser (transformers.js).
// No key, no server. First use downloads the model once (~40 MB tiny / ~80 MB base); the browser caches it.
let asr = null; let loadingKey = ''; let loading = null;

async function load(model) {
  if (asr && loadingKey === model) return asr;
  if (!loading || loadingKey !== model) {
    loadingKey = model;
    loading = (async () => {
      const { pipeline } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/+esm');
      asr = await pipeline('automatic-speech-recognition', model, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: p => {
          if (p.status === 'progress' && p.total) self.postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total });
        },
      });
      return asr;
    })().catch(e => { loading = null; asr = null; throw e; });
  }
  return loading;
}

self.onmessage = async e => {
  const { id, type, model, audio, language } = e.data;
  try {
    if (type === 'load') { await load(model); self.postMessage({ id, type: 'ready' }); return; }
    if (type === 'transcribe') {
      const run = await load(model);
      const opts = { task: 'transcribe', chunk_length_s: 30 };
      if (language) opts.language = language;
      const out = await run(audio, opts);
      self.postMessage({ id, type: 'text', text: (out && out.text) || '' });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', message: String((err && err.message) || err) });
  }
};
