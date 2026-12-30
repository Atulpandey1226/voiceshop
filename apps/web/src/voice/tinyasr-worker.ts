/// <reference lib="webworker" />
// TinyASR in a worker: recognition must not block the till.
//
// This file only moves bytes. All the hard parts — the streaming pass, re-decodes, Silero VAD and
// end-of-turn detection — are inside the library, which is why the shop gets sentence boundaries
// for free instead of us guessing at pauses.
//
// Single-threaded on purpose: the threaded build needs cross-origin isolation (COOP/COEP), which
// would change how the whole app is served. One thread already runs far faster than real time.
//
// Audio in: 16 kHz mono float32. Events out: the library's own JSON.

type Exports = Record<string, any>;

let ex: Exports | null = null;
let MEM: WebAssembly.Memory | null = null;
let vadBytes: Uint8Array | null = null;
let model = 0; // tinyasr_models pointer
let session = 0;

const BEAM = 1; // greedy; beam 4 is ~20% slower in wasm for little gain on short shop phrases

const mem = () => new Uint8Array(MEM!.buffer);

function str(p: number): string | null {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}

function put(b: Uint8Array): [number, number] {
  const p = ex!.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}
const cstr = (s: string): [number, number] => put(new TextEncoder().encode(`${s}\0`));
const free = ([p, n]: [number, number]) => ex!.tinyasr_dealloc(p, n);

function withPcm<T>(a: Float32Array, f: (p: number) => T): T {
  const p = ex!.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM!.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    ex!.tinyasr_dealloc(p, a.length * 4);
  }
}

function loadModel(buf: ArrayBuffer) {
  const a = put(new Uint8Array(buf));
  const v = put(vadBytes!);
  const err = ex!.tinyasr_alloc(256);
  const m = ex!.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const e = str(err);
  ex!.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || 'could not load the language model');
  model = m;
}

function startSession(lang: string) {
  const l = cstr(lang);
  const err = ex!.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = ex!.tinyasr_session_new(model, l[0], ex!.tinyasr_clock(), BEAM, 0, err, 512);
  const e = str(err);
  free(l);
  ex!.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || 'could not start listening');
  session = p;
}

function endSession(): unknown[] {
  if (!session) return [];
  const ev = JSON.parse(str(ex!.tinyasr_session_finish(session)) || '[]');
  ex!.tinyasr_session_free(session);
  session = 0;
  return ev;
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      vadBytes = new Uint8Array(m.vad);
      const now = () => performance.now() / 1000;
      const inst = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now } });
      ex = inst.exports as Exports;
      MEM = ex.memory as WebAssembly.Memory;
      loadModel(m.model);
      (self as any).postMessage({ type: 'ready' });
    } else if (m.type === 'start') {
      endSession();
      startSession(m.lang);
    } else if (m.type === 'audio') {
      if (!session) return;
      const ev = JSON.parse(str(withPcm(m.pcm, (p) => ex!.tinyasr_session_push(session, p, m.pcm.length))) || '[]');
      if (ev.length) (self as any).postMessage({ type: 'events', ev });
    } else if (m.type === 'stop') {
      const ev = endSession();
      (self as any).postMessage({ type: 'events', ev });
      (self as any).postMessage({ type: 'stopped' });
    }
  } catch (err) {
    (self as any).postMessage({ type: 'error', text: String((err as Error)?.message || err) });
  }
};
