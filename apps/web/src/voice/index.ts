// Which recogniser the shop uses, and the one `listen()` the rest of the app calls.
//
// Default is unchanged: the browser's recogniser. TinyASR is opt-in from Settings, because the
// first use costs a ~32 MB download and the shopkeeper should choose when to spend it. Once it
// is on, the shop hears nothing from the network again.

import { browserEngine } from './browser';
import { tinyasrEngine } from './tinyasr';
import type { Engine, EngineId, ListenOptions, Listener } from './types';

export type { Listener, ListenOptions, EngineId } from './types';
export { speak, isSpeaking } from './speak';
export { isCached as asrModelCached, packFor as asrPackFor } from './assets';

const KEY = 'voiceshop.asr';
const ENGINES: Engine[] = [browserEngine, tinyasrEngine];

export interface EngineChoice {
  id: EngineId;
  label: string;
  hint: string;
  available: boolean;
}

export function engineChoices(): EngineChoice[] {
  return [
    {
      id: 'browser',
      label: 'Browser (Chrome)',
      hint: 'Internet chahiye. Aawaz Google ke server par jaati hai.',
      available: browserEngine.available(),
    },
    {
      id: 'tinyasr',
      label: 'Is phone par (offline)',
      hint: 'Pehli baar ~32 MB download. Uske baad bina internet ke chalta hai, aawaz kahin nahi jaati.',
      available: tinyasrEngine.available(),
    },
  ];
}

export function getEngineId(): EngineId {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'tinyasr' || v === 'browser') return v;
  } catch {
    /* private mode */
  }
  return 'browser';
}

export function setEngineId(id: EngineId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode: this session only */
  }
}

function chosen(): Engine {
  const want = ENGINES.find((e) => e.id === getEngineId());
  if (want?.available()) return want;
  // Asked for an engine this device cannot run: fall back rather than go deaf.
  return ENGINES.find((e) => e.available()) ?? browserEngine;
}

/** True when *some* engine can listen here. */
export function speechSupported(): boolean {
  return ENGINES.some((e) => e.available());
}

export function listen(opts: ListenOptions): Listener {
  return chosen().listen(opts);
}
