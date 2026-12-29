// The mic every screen shares: the button, the typed box, the live words, the replies.
//
// `useMic` + `MicRow` are the parts. The Bill screen and the Stock screen put their own handler behind them
// (a bill being built, a shelf count waiting for "done"); every other tab gets `<ShopMic>`, which answers
// questions and makes changes through shop-commands.ts — the same rules, so a sentence means the same thing
// wherever it is spoken.
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseCommand, pickTranscript, resolveQty, schemas, type CatalogueEntry, type ItemPhrase } from '@voiceshop/core';
import { api, ApiError, newId } from './api';
import type { Me } from './App';
import { Chat, type ChatMessage } from './Chat';
import { ConfirmCard } from './ConfirmCard';
import { QuickAdd } from './screens/billing/ItemSearch';
import { shopCommand, toCatalogue, type Ask, type Goal } from './shop-commands';
import type { Customer, Item } from './types';
import { Button, ErrorText, Icon, qtyText, useAsync } from './ui';
import { listen, speak, speechSupported, type Listener } from './voice';

export interface Mic {
  listening: boolean;
  /** words heard so far in the phrase being spoken */
  interim: string;
  toggle: () => void;
  stop: () => void;
}

/**
 * Holds one recognition session for the screen that owns it. The callbacks are read fresh on every phrase,
 * so the handler always sees the current bill / count / item list even though the session was started once.
 */
export function useMic(opts: {
  lang: string;
  /** what the shop calls its items, so the best of Chrome's guesses is chosen */
  catalogue: CatalogueEntry[];
  onPhrase: (text: string) => void;
  /** listening is starting: a chance to fetch what the handler will need */
  onStart?: () => void;
  /** the mic was switched off and the last phrase has been delivered */
  onStopped?: () => void;
  onError: (e: unknown) => void;
}): Mic {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const listener = useRef<Listener | null>(null);
  const live = useRef(opts);
  live.current = opts;
  // leaving the screen (or the tab) must not leave the mic on
  useEffect(() => () => listener.current?.stop(), []);
  const stop = () => {
    listener.current?.stop();
    listener.current = null;
    setListening(false);
  };
  return {
    listening,
    interim,
    stop,
    toggle() {
      if (listening) return stop();
      live.current.onStart?.();
      listener.current = listen({
        lang: live.current.lang,
        onPhrase: (alts) => live.current.onPhrase(pickTranscript(alts, live.current.catalogue)),
        onInterim: setInterim,
        onState: setListening,
        onStopped: () => live.current.onStopped?.(),
        onError: (m) => live.current.onError(new Error(m)),
      });
    },
  };
}

/** The mic button and the box for the same sentence typed instead — how the browser tests drive the app. */
export function MicRow({ mic, small, onText, placeholder = 'Boliye ya likhiye…' }: {
  mic: Mic;
  /** the smaller button, for screens where the mic is not the main thing */
  small?: boolean;
  onText: (text: string) => void;
  placeholder?: string;
}) {
  const [typed, setTyped] = useState('');
  return (
    <div className="voice-row">
      {speechSupported() ? (
        <button className={`mic ${small ? 'small-mic' : ''} ${mic.listening ? 'on' : ''}`} onClick={mic.toggle} aria-pressed={mic.listening}
          aria-label={mic.listening ? 'Stop listening' : 'Start listening'}>
          <Icon name="mic" />
        </button>
      ) : (
        <p className="muted small">Is browser mein voice nahi hai (Chrome use karein). Yahan likh kar bhi chalega.</p>
      )}
      <form className="typed" onSubmit={(e) => { e.preventDefault(); const t = typed.trim(); setTyped(''); if (t) onText(t); }}>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={placeholder} maxLength={300} aria-label="Type a command" />
        <Button type="submit" kind="ghost">↵</Button>
      </form>
    </div>
  );
}

const HELP = 'Boliye: "cheeni kitni bachi hai", "doodh ka rate 68 karo", "Sharma ji ka khata kholo", "Gupta traders ko kitna dena hai", "aaj kitna bika", "hafte ke hisaab se", "atta par kitna munafa", "bijli ka bill 1200".';
const FOR_BILL = 'Bill banane ke liye "bill par jao" boliye.';
const FOR_COUNT = 'Bill ke liye "bill par jao", ginti ke liye "stock par jao" boliye.';

/**
 * The mic on every tab that has no mic of its own (Saman, Khata, Hisaab, More). It does not touch the bill
 * or collect a count — those belong to their own screens — but every other spoken command works here, so the
 * shopkeeper never has to find the right screen first.
 */
export default function ShopMic({ me, go, onChanged }: { me: Me; go: (g: Goal) => void; /** something was saved: the screen on view should re-read its data */ onChanged?: () => void }) {
  const shop = me.current_shop!;
  const info = useAsync(() => api('GET', '/shops/current'), []);
  const settings = schemas.ShopSettings.parse(info.data?.shop?.settings ?? {});
  // Items: only `fresh()` ever sets them, and it sets the ref first, so a command that had to fetch
  // the list uses it straight away instead of waiting for the re-render.
  const [items, setItems] = useState<Item[]>([]);
  const itemsRef = useRef(items);
  const [log, setLog] = useState<ChatMessage[]>([]);
  const [err, setErr] = useState<unknown>(null);
  const [ask, setAskState] = useState<Ask | null>(null);
  const askRef = useRef<Ask | null>(null);
  const setAsk = (a: Ask | null) => { askRef.current = a; setAskState(a); };
  const [adding, setAdding] = useState<{ phrase: ItemPhrase; pricePaise?: number | undefined } | null>(null);
  const addingRef = useRef(adding);
  addingRef.current = adding;
  const catalogue = useMemo(() => toCatalogue(items), [items]);
  // the item list is read when the mic is switched on (or the first command is typed), not on every tab visit
  const loaded = useRef(false);

  const say = (text: string) => {
    setLog((l) => [...l.slice(-60), { who: 'app', text }]);
    if (settings.speak_replies) speak(text, settings.language === 'en' ? 'en-IN' : 'hi-IN');
  };
  const failed = (e: unknown) => {
    setErr(e);
    if (e instanceof ApiError) say(e.message);
  };
  const fresh = async () => {
    const r = await api<{ items: Item[] }>('GET', '/items');
    loaded.current = true;
    itemsRef.current = r.items;
    setItems(r.items);
    return r.items;
  };
  const needItems = async () => {
    if (!loaded.current) await fresh().catch(() => {});
  };
  const changed = () => onChanged?.();

  const yes = async () => {
    const a = askRef.current;
    if (!a) return;
    setAsk(null); // first, so a second tap or a second "haan" does nothing
    try {
      say(await a.run());
      await fresh();
      changed();
    } catch (e) {
      failed(e);
    }
  };
  const no = () => {
    if (!askRef.current) return;
    setAsk(null);
    say('Theek hai, nahi kiya.');
  };
  const yesRef = useRef(yes);
  yesRef.current = yes;
  // Medium risk goes ahead after 2 s unless stopped; high risk waits for "haan" (the same as the other mics).
  useEffect(() => {
    if (!ask) return;
    say(ask.risk === 'medium' ? ask.text : `${ask.text} Haan ya nahi?`);
    if (ask.risk !== 'medium') return;
    const t = setTimeout(() => void yesRef.current(), 2000);
    return () => clearTimeout(t);
  }, [ask]);

  const handle = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    if (addingRef.current) return; // the new-item form is open: shop noise must not change it
    setErr(null);
    await needItems();
    setLog((l) => [...l.slice(-60), { who: 'you', text }]);
    const [c] = parseCommand(text).commands;
    if (askRef.current) {
      if (c?.intent === 'CONFIRM') return yes();
      if (c?.intent === 'DENY') return no();
      if (askRef.current.risk === 'high') return say('Pehle "haan" ya "nahi" boliye.');
      setAsk(null); // any other command stops one that is counting down
    }
    if (!c || c.intent === 'UNKNOWN') return say(HELP);
    if (c.intent === 'HELP') return say(HELP);
    if (c.intent === 'CONFIRM' || c.intent === 'DENY') return say('Abhi kuch poochha nahi hai.');
    if (c.intent === 'ADD_ITEM') {
      if (!shop.permissions.includes('item.create')) return say('Iski permission nahi hai. Malik se kahiye.');
      return setAdding({ phrase: { query: c.name, qty: c.qty ?? {} }, pricePaise: c.pricePaise });
    }
    try {
      const r = await shopCommand(c, { shop, items: itemsRef.current, customers: async () => (await api<{ customers: Customer[] }>('GET', '/customers')).customers, fresh });
      // the bill and the shelf count belong to their own screens; say where to go instead of guessing
      if (!r) return say(c.intent === 'ADD_TO_BILL' ? FOR_COUNT : c.intent === 'REMOVE_LINE' ? `Saman ki list se hatane ke liye boliye: "${c.item} item hatao".` : FOR_BILL);
      if ('say' in r) return say(r.say);
      if ('open' in r) return go(r.open);
      setAsk(r.confirm);
    } catch (e) {
      failed(e);
    }
  };
  // the mic callback is made once; it must always reach the latest state
  const handleRef = useRef(handle);
  handleRef.current = handle;
  // one phrase at a time: the next waits until the server has answered for this one
  const queue = useRef(Promise.resolve());
  const hear = (text: string) => { queue.current = queue.current.then(() => handleRef.current(text)).catch(failed); };

  const mic = useMic({
    lang: settings.language === 'en' ? 'en-IN' : 'hi-IN',
    catalogue,
    onPhrase: hear,
    onStart: () => void needItems(),
    onError: setErr,
  });

  return (
    <section className="shop-mic" aria-label="Bol kar kaam">
      <MicRow mic={mic} small onText={hear} />
      {!log.length && <p className="muted small">Kuch bhi poochiye: “cheeni kitni bachi hai”, “Sharma ji ka khata kholo”, “aaj kitna bika”.</p>}
      <ErrorText error={err} />
      <Chat messages={log} live={mic.interim} />
      {ask && <ConfirmCard text={ask.text} risk={ask.risk} onYes={() => void yes()} onNo={no} />}
      {adding && (
        <QuickAdd phrase={adding.phrase} pricePaise={adding.pricePaise} onClose={() => setAdding(null)}
          onCreated={(it) => {
            const q = adding.phrase.qty.milli !== undefined ? resolveQty(adding.phrase.qty, it) : undefined;
            setAdding(null);
            say(`${it.name} bana diya.`);
            void fresh();
            changed();
            if (!q?.ok || !shop.permissions.includes('stock.in')) return;
            const client_id = newId(); // "naya item Kurkure 20 rupaye 30 piece"
            setAsk({ risk: 'medium', text: `Maal aaya: ${it.name} +${qtyText(q.qty_milli, it.unit)}`, run: async () => {
              await api('POST', '/stock/in', { client_id, lines: [{ item_id: it.id, qty_milli: q.qty_milli }] });
              return 'Stock badh gaya.';
            } });
          }} />
      )}
    </section>
  );
}
