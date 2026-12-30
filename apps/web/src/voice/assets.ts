// Getting TinyASR's files, once.
//
// The runtime (~850 KB) ships with the app. The language pack (~32 MB) and the voice-activity
// model (~1.9 MB) are too big to ship, so they are fetched from Hugging Face on first use and
// kept in the Cache API. After that first download the shop needs no network to hear anything:
// that is the whole reason for using TinyASR in a kirana shop.

const HF = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models';
const CACHE = 'voiceshop-asr-v1';

/** Which pack holds which language. Hindi, Marathi and Urdu share one file. */
const PACKS: Record<string, string> = {
  hi: 'hi-mr-ur.tzf.gz',
  mr: 'hi-mr-ur.tzf.gz',
  ur: 'hi-mr-ur.tzf.gz',
  en: 'en-ru-uk.tzf.gz',
};

/**
 * The language code TinyASR wants, from the tag the app uses.
 * `hi` (not `hi-Deva`) is deliberate: it writes Devanagari but keeps English words as English,
 * which is how a shop actually speaks — "do kilo Maggi", "Parle G ka rate".
 */
export function asrLang(tag: string): string {
  const base = String(tag || 'hi').toLowerCase().split('-')[0] ?? 'hi';
  return base in PACKS ? base : 'hi';
}

export function packFor(tag: string): string {
  return PACKS[asrLang(tag)] ?? 'hi-mr-ur.tzf.gz';
}

/** Is the pack for this language already downloaded? Lets the UI say "first use needs 32 MB". */
export async function isCached(tag: string): Promise<boolean> {
  if (!('caches' in window)) return false;
  try {
    const c = await caches.open(CACHE);
    return !!(await c.match(`${HF}/${packFor(tag)}`)) && !!(await c.match(`${HF}/silero_vad.onnx.gz`));
  } catch {
    return false;
  }
}

async function cached(url: string, onProgress?: (fraction: number | null) => void): Promise<ArrayBuffer> {
  const store = 'caches' in window ? await caches.open(CACHE).catch(() => null) : null;
  const hit = await store?.match(url);
  if (hit) return hit.arrayBuffer();

  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url.split('/').pop()}: ${res.status}`);
  // Keep a copy for next time before reading the body (a Response body is read once).
  await store?.put(url, res.clone()).catch(() => {});

  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !onProgress) return res.arrayBuffer();

  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(total ? got / total : null);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out.buffer;
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  // Every browser that can run the worklet has DecompressionStream.
  const ds = new (window as any).DecompressionStream('gzip');
  return new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer();
}

export interface AsrAssets {
  wasm: ArrayBuffer;
  vad: ArrayBuffer;
  model: ArrayBuffer;
}

/** Fetches (or reads from cache) everything the worker needs for one language. */
export async function loadAssets(tag: string, onProgress?: (what: string, fraction: number | null) => void): Promise<AsrAssets> {
  onProgress?.('engine', null);
  const wasmRes = await fetch('/tinyasr/tinyasr.wasm');
  if (!wasmRes.ok) throw new Error(`speech engine missing (${wasmRes.status})`);
  const wasm = await wasmRes.arrayBuffer();

  onProgress?.('vad', null);
  const vad = await gunzip(await cached(`${HF}/silero_vad.onnx.gz`, (f) => onProgress?.('vad', f)));

  onProgress?.('model', 0);
  const model = await gunzip(await cached(`${HF}/${packFor(tag)}`, (f) => onProgress?.('model', f)));

  return { wasm, vad, model };
}
