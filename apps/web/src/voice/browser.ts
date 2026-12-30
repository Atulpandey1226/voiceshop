// The browser's own recogniser (Web Speech API): what the shop has used so far.
//
// Unchanged behaviour — it keeps restarting itself after the silence timeout, and keeps words
// that were still interim when a session ended, so a half-heard item is not lost.
// Note: Chrome's recogniser may send audio to Google's servers; disclosed in the privacy notice.

import { isSpeaking } from './speak';
import type { Engine, ListenOptions, Listener } from './types';

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
};

const Ctor = () => (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

export const browserEngine: Engine = {
  id: 'browser',
  available: () => typeof window !== 'undefined' && !!Ctor(),
  listen(opts: ListenOptions): Listener {
    const C = Ctor();
    let stopped = false;
    let rec: Rec | null = null;
    let pendingText = '';
    let done = false;
    const finish = () => {
      if (done) return;
      if (pendingText && !isSpeaking()) opts.onPhrase([pendingText]);
      done = true;
      opts.onInterim?.('');
      opts.onState?.(false);
      opts.onStopped?.();
    };
    const start = () => {
      rec = new C() as Rec;
      rec.lang = opts.lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.onresult = (e: any) => {
        if (done) return;
        let live = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          const alts = Array.from({ length: r.length ?? 1 }, (_, k) => String(r[k]?.transcript ?? '').trim().slice(0, 500)).filter(Boolean);
          if (!alts.length || isSpeaking()) continue;
          if (r.isFinal) opts.onPhrase(alts);
          else live += `${alts[0]} `;
        }
        pendingText = live.trim();
        opts.onInterim?.(pendingText);
      };
      rec.onerror = (e: any) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          stopped = true;
          opts.onError?.('Mic ki permission nahi mili.');
        } else if (e.error !== 'no-speech' && e.error !== 'aborted') opts.onError?.(`Mic error: ${String(e.error).slice(0, 40)}`);
      };
      rec.onend = () => {
        // a session can end before its last words became final: keep them instead of losing the item
        if (pendingText) {
          const t = pendingText;
          pendingText = '';
          opts.onInterim?.('');
          if (!done && !isSpeaking()) opts.onPhrase([t]);
        }
        // browsers end sessions after silence; restart while the user wants to listen
        if (!stopped) setTimeout(() => !stopped && start(), 100);
        else finish();
      };
      try {
        rec.start();
        opts.onState?.(true);
      } catch {
        /* already started */
      }
    };
    start();
    return {
      stop() {
        stopped = true;
        rec?.stop();
        setTimeout(finish, 1500); // normally onend comes first
      },
    };
  },
};
