// The contract every speech engine behind `listen()` must meet.
//
// Nothing outside this folder knows which engine is running: ShopMic calls `listen()` and gets
// phrases back. That is the whole point of the seam — Chrome's recogniser and TinyASR are
// interchangeable, and a third one would be too.

export interface Listener {
  stop(): void;
}

export interface ListenOptions {
  /** BCP-47 tag the shop speaks, e.g. hi-IN */
  lang: string;
  /** transcripts for one finished phrase, best first */
  onPhrase: (alternatives: string[]) => void;
  onInterim?: (text: string) => void;
  onState?: (on: boolean) => void;
  /** after stop(): the last phrase has been delivered */
  onStopped?: () => void;
  onError?: (msg: string) => void;
  /** engine is still getting ready (downloading or loading a model) */
  onLoading?: (what: string, progress: number | null) => void;
}

export type EngineId = 'browser' | 'tinyasr';

export interface Engine {
  id: EngineId;
  /** can this engine run here at all (API present, secure context ...) */
  available(): boolean;
  listen(opts: ListenOptions): Listener;
}
