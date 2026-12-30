// TinyASR: speech recognition that runs in this browser, with no network once the model is here.
//
// Why it exists next to the browser engine: Chrome's recogniser sends audio to Google and stops
// working when the shop's line drops. A kirana shop's line drops. After the first download this
// engine keeps billing by voice through an outage, and costs nothing per phrase.
//
// The library decides where one phrase ends (its own VAD and end-of-turn detection), so what
// arrives here is already sentence-shaped — the same shape the browser engine produces.

import { loadAssets, asrLang } from './assets';
import { isSpeaking } from './speak';
import type { Engine, ListenOptions, Listener } from './types';

interface Word { text: string; start?: number; join?: boolean }

/** TinyASR's words -> one line of text. `join` marks a word glued to the one before. */
function toText(words: Word[]): string {
  return words
    .map((w, i) => (i && !w.join ? ' ' : '') + String(w.text ?? ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

// The mic at the device's own rate, resampled to 16 kHz inside the worklet. Opening an
// AudioContext straight at 16 kHz gives silence on some Android setups, so we never do that.
const WORKLET = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.t=0;this.p=0;this.q=0;this.o=[]}
process(i){const c=i[0][0];if(!c)return true;const r=this.r,n=c.length,x=new Float32Array(n);
for(let j=0;j<n;j++){const a=j>0?c[j-1]:this.p,b=c[j],d=j+1<n?c[j+1]:c[j];x[j]=r>=2?(a+b+d)/3:b}
let t=this.t;while(t<n-1){const k=Math.floor(t),f=t-k,a=k<0?this.q:x[k];this.o.push(a+(x[k+1]-a)*f);t+=r}
this.t=t-n;this.p=c[n-1];this.q=x[n-1];
if(this.o.length>=640){const o=Float32Array.from(this.o);this.o=[];this.port.postMessage(o,[o.buffer])}return true}}
registerProcessor("vs-pcm",P)`;

export const tinyasrEngine: Engine = {
  id: 'tinyasr',
  available: () =>
    typeof window !== 'undefined' &&
    typeof AudioWorkletNode === 'function' &&
    typeof WebAssembly === 'object' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof (window as any).DecompressionStream === 'function',

  listen(opts: ListenOptions): Listener {
    let stopped = false;
    let done = false;
    let worker: Worker | null = null;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let open: Word[] = [];

    const finish = () => {
      if (done) return;
      done = true;
      opts.onInterim?.('');
      opts.onState?.(false);
      opts.onStopped?.();
    };

    const shutdown = () => {
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
      worker?.terminate();
      worker = null;
      stream = null;
      ctx = null;
    };

    (async () => {
      try {
        const lang = asrLang(opts.lang);
        const assets = await loadAssets(opts.lang, (what, f) => !stopped && opts.onLoading?.(what, f));
        if (stopped) return;

        worker = new Worker(new URL('./tinyasr-worker.ts', import.meta.url), { type: 'module' });
        await new Promise<void>((resolve, reject) => {
          worker!.onmessage = (e) => {
            if (e.data.type === 'ready') resolve();
            else if (e.data.type === 'error') reject(new Error(e.data.text));
          };
          worker!.onerror = () => reject(new Error('speech engine failed to start'));
          worker!.postMessage({ type: 'init', wasm: assets.wasm, vad: assets.vad, model: assets.model }, [assets.wasm, assets.vad, assets.model]);
        });
        if (stopped) return shutdown();

        // From here the worker only reports results.
        worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'error') return opts.onError?.(`Sunne mein dikkat: ${String(m.text).slice(0, 60)}`);
          if (m.type === 'stopped') return finish();
          if (m.type !== 'events') return;
          for (const ev of m.ev as any[]) {
            // While the shop's own reply plays, the mic hears the speaker: drop it.
            if (isSpeaking()) continue;
            if (ev.type === 'commit' || ev.type === 'replace') {
              const text = toText(ev.words ?? []);
              open = [];
              opts.onInterim?.('');
              if (text) opts.onPhrase([text]);
            } else if (ev.type === 'partial') {
              open = [...(ev.open ?? []), ...(ev.tail ?? [])];
              opts.onInterim?.(toText(open));
            }
          }
        };

        // The model was trained on raw audio, so the browser's clean-up is switched off.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        if (stopped) return shutdown();

        ctx = new AudioContext();
        await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })));
        const node = new AudioWorkletNode(ctx, 'vs-pcm');
        node.port.onmessage = (e) => worker?.postMessage({ type: 'audio', pcm: e.data }, [e.data.buffer]);
        ctx.createMediaStreamSource(stream).connect(node);
        if (ctx.state === 'suspended') await ctx.resume();

        worker.postMessage({ type: 'start', lang });
        opts.onLoading?.('', null);
        opts.onState?.(true);
      } catch (err) {
        const msg = String((err as Error)?.message || err);
        shutdown();
        opts.onError?.(
          /denied|not allowed|NotAllowed/i.test(msg)
            ? 'Mic ki permission nahi mili.'
            : `Offline sunna shuru nahi hua: ${msg.slice(0, 60)}`,
        );
        finish();
      }
    })();

    return {
      stop() {
        if (stopped) return;
        stopped = true;
        // Ask for the last phrase, then close down whether or not it arrives.
        try {
          worker?.postMessage({ type: 'stop' });
        } catch {
          /* already gone */
        }
        stream?.getTracks().forEach((t) => t.stop());
        setTimeout(() => {
          shutdown();
          finish();
        }, 1200);
      },
    };
  },
};
