// The Stock tab's mic. Amounts ("cheeni 20 kilo") collect into a shelf count until "done", then one sheet to check and save.
// Everything else (goods in, damage, limits, khata, "khata dikhao"...) runs at once through shop-commands.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  countDone, LIST_CANCEL, normalise, parseStockCommand, pickTranscript, readCount, resolveQty, schemas,
  type ItemPhrase,
} from '@voiceshop/core';
import { api, ApiError, newId } from '../api';
import type { Me } from '../App';
import { Chat, type ChatMessage } from '../Chat';
import { ConfirmCard } from '../ConfirmCard';
import { shopCommand, toCatalogue, type Ask, type Goal } from '../shop-commands';
import type { Item } from '../types';
import { Button, ErrorText, Icon, qtyText, useAsync } from '../ui';
import { listen, speak, speechSupported, type Listener } from '../voice';
import { load, save } from './billing/draft';
import { QuickAdd } from './billing/ItemSearch';
import { countRows, mergeCounts, type AiCount } from './count-rows';
import { ReviewSheet, type ReviewRow } from './billing/ReviewSheet';

const AI_WAIT_MS = 7000;
const HELP = 'Boliye: "cheeni 20 kilo, maggi 30" phir "done" (ginti), "10 kilo cheeni aayi", "cheeni 5 kilo kam karo", "do ande toot gaye", "cheeni ki limit 5 kilo", "cheeni ka kharid daam 40", "kya khatam hai", "stock ki keemat".';

export default function StockVoice({ me, items, setItems, reload, go }: { me: Me; items: Item[]; setItems: (d: { items: Item[] }) => void; reload: () => void; go: (g: Goal) => void }) {
  const shop = me.current_shop!;
  const canCount = shop.permissions.includes('stock.adjust') || shop.pin_permissions.includes('stock.adjust');
  const info = useAsync(() => api('GET', '/shops/current'), []);
  const settings = schemas.ShopSettings.parse(info.data?.shop?.settings ?? {});
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [typed, setTyped] = useState('');
  const [log, setLog] = useState<ChatMessage[]>([]);
  const [err, setErr] = useState<unknown>(null);
  const [ask, setAskState] = useState<Ask | null>(null);
  const askRef = useRef<Ask | null>(null);
  const setAsk = (a: Ask | null) => { askRef.current = a; setAskState(a); };
  const [adding, setAdding] = useState<{ phrase: ItemPhrase; pricePaise?: number | undefined } | null>(null);
  // the count so far survives a reload or a quick look at another tab
  const countKey = `vs.count.${shop.id}`;
  const [heard, setHeardState] = useState<string[]>(() => load(countKey, []));
  const heardRef = useRef(heard);
  const setHeard = (h: string[]) => { heardRef.current = h; setHeardState(h); save(countKey, h); };
  const [review, setReview] = useState<{ id: string; rows: ReviewRow[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [thinking, setThinking] = useState(false);
  const listener = useRef<Listener | null>(null);
  const catalogue = useMemo(() => toCatalogue(items), [items]);
  const catalogueRef = useRef(catalogue);
  catalogueRef.current = catalogue;

  useEffect(() => () => listener.current?.stop(), []);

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
    setItems(r);
    return r.items;
  };

  const yes = async () => {
    const a = askRef.current;
    if (!a) return;
    setAsk(null); // first, so a second tap or "haan" does nothing
    try {
      say(await a.run());
    } catch (e) {
      failed(e);
    }
    reload();
  };
  const no = () => {
    if (!askRef.current) return;
    setAsk(null);
    say('Theek hai, nahi kiya.');
  };
  const yesRef = useRef(yes);
  yesRef.current = yes;
  // Medium risk goes ahead after 2 s unless stopped; high risk waits for "haan" (same as the Bill screen).
  useEffect(() => {
    if (!ask) return;
    say(ask.risk === 'medium' ? ask.text : `${ask.text} Haan ya nahi?`);
    if (ask.risk !== 'medium') return;
    const t = setTimeout(() => void yesRef.current(), 2000);
    return () => clearTimeout(t);
  }, [ask]);

  /** AI reads the count first. Null when it is off, slow, out of quota or down: the app's own rules are enough then. */
  const askAi = async (parts: string[]): Promise<AiCount | null> => {
    if (!settings.ai_enabled) return null;
    const slow = new Promise<null>((ok) => setTimeout(() => ok(null), AI_WAIT_MS));
    const r = await Promise.race([api<{ items: AiCount }>('POST', '/ai/count', { text: parts.join(', ').slice(0, 3000) }).then((x) => x.items, () => null), slow]);
    return r?.length ? r : null;
  };
  const finishing = useRef(false);
  const finishCount = async () => {
    if (finishing.current) return;
    finishing.current = true;
    setThinking(settings.ai_enabled);
    try {
      const parts = heardRef.current;
      const [now, ai] = await Promise.all([fresh(), askAi(parts)]);
      const own = countRows(readCount(parts, toCatalogue(now)), now);
      const rows = ai ? mergeCounts(ai, own, now) : own;
      if (!rows.length) return say('Koi item samajh nahi aaya. Phir se boliye.');
      setErr(null);
      setReview({ id: newId(), rows });
      say(`${ai ? 'AI ne padha: ' : settings.ai_enabled ? 'AI abhi nahi mila, app ne khud padha: ' : ''}${rows.length} item. Check karke "Stock save karo" dabaiye.`);
    } catch (e) {
      failed(e);
    } finally {
      finishing.current = false;
      setThinking(false);
    }
  };
  const saveCount = async (rows: ReviewRow[], learn: Array<{ id: string; said: string }>) => {
    if (!review || saving) return;
    setSaving(true);
    setErr(null);
    try {
      await api('POST', '/stock/changes', { client_id: review.id, lines: rows.map((r) => ({ item_id: r.item_id, reason: 'count_adjust', counted_milli: Math.round(Number(r.qty) * 1000) })) });
      await Promise.all(learn.map((l) => api('POST', `/items/${l.id}/aliases`, { alias: l.said, source: 'learned' }).catch(() => {})));
      setReview(null);
      setHeard([]);
      say(`${rows.length} item ka stock save ho gaya.`);
      reload();
    } catch (e) {
      setErr(e); // the sheet stays open, nothing was saved
    } finally {
      setSaving(false);
    }
  };

  const handle = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    if (adding) return; // the form is open: shop noise must not change it
    setErr(null);
    const n = normalise(text);
    if (review) {
      if (/^(?:cancel|nahi|ruko|band karo)$/.test(n)) return setReview(null);
      return say('Pehle list check karke save ya cancel kijiye.');
    }
    setLog((l) => [...l.slice(-60), { who: 'you', text }]);
    const [c] = parseStockCommand(text).commands;
    if (askRef.current) {
      if (c?.intent === 'CONFIRM') return yes();
      if (c?.intent === 'DENY') return no();
      if (askRef.current.risk === 'high') return say('Pehle "haan" ya "nahi" boliye.');
      setAsk(null); // any other command stops one that is counting down
    }
    const before = countDone(text);
    if (before !== null && (before || heardRef.current.length)) {
      if (before) setHeard([...heardRef.current, before]);
      return finishCount();
    }
    if (heardRef.current.length && LIST_CANCEL.test(n)) {
      setHeard([]);
      return say('Ginti hata di. Phir se boliye.');
    }
    if (!c || c.intent === 'UNKNOWN' || c.intent === 'STOCK_COUNT') {
      if (!canCount) return say('Ginti ki permission nahi hai. Malik se kahiye.');
      return setHeard([...heardRef.current, text]); // "20 kilo" after a pause belongs to the item before it
    }
    if (c.intent === 'UNDO' && heardRef.current.length) {
      setHeard(heardRef.current.slice(0, -1));
      return say('Pichhla hata diya.');
    }
    if (c.intent === 'HELP') return say(HELP);
    if (c.intent === 'ADD_ITEM') {
      if (!shop.permissions.includes('item.create')) return say('Iski permission nahi hai. Malik se kahiye.');
      return setAdding({ phrase: { query: c.name, qty: c.qty ?? {} }, pricePaise: c.pricePaise });
    }
    if (c.intent === 'CONFIRM' || c.intent === 'DENY') return say('Abhi kuch poochha nahi hai.');
    try {
      const r = await shopCommand(c, { shop, items, customers: async () => (await api('GET', '/customers')).customers, fresh });
      if (!r) return say(c.intent === 'REMOVE_LINE' ? `Saman ki list se hatane ke liye boliye: "${c.item} item hatao".` : 'Yeh bill ka kaam hai. "Bill par jao" boliye.');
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

  const toggleMic = () => {
    if (listening) {
      listener.current?.stop();
      listener.current = null;
      return setListening(false);
    }
    listener.current = listen({
      lang: settings.language === 'en' ? 'en-IN' : 'hi-IN',
      onPhrase: (alts) => hear(pickTranscript(alts, catalogueRef.current)),
      onInterim: setInterim,
      onState: setListening,
      onError: (m) => setErr(new Error(m)),
    });
  };

  return (
    <section aria-label="Bol kar stock">
      <div className="voice-row">
        {speechSupported() && (
          <button className={`mic small-mic ${listening ? 'on' : ''}`} onClick={toggleMic} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Start listening'}><Icon name="mic" /></button>
        )}
        <form className="typed" onSubmit={(e) => { e.preventDefault(); hear(typed); setTyped(''); }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Boliye ya likhiye…" maxLength={300} aria-label="Type a command" />
          <Button type="submit" kind="ghost">↵</Button>
        </form>
      </div>
      {!heard.length && !log.length && <p className="muted small">Ginti: “cheeni 20 kilo, maggi 30” phir “done”. Ya “10 kilo cheeni aayi”, “kya khatam hai”.</p>}
      {heard.length > 0 && (
        <div className="heard" aria-live="polite">
          <div className="small muted">Ginti (abhi save nahi hui). Aur boliye, phir "done".</div>
          {heard.map((h, i) => (
            <div key={i} className="heard-row">
              <span>{h}</span>
              <button type="button" className="plain" aria-label={`${h} hatao`} onClick={() => setHeard(heard.filter((_, j) => j !== i))}><Icon name="close" /></button>
            </div>
          ))}
          <div className="row">
            <Button onClick={() => void finishCount()}>✓ Check karo</Button>
            <Button kind="ghost" onClick={() => setHeard([])}>Sab hatao</Button>
          </div>
        </div>
      )}
      {!review && <ErrorText error={err} />}
      <Chat messages={log} live={interim} thinking={thinking} />
      {ask && <ConfirmCard text={ask.text} risk={ask.risk} onYes={() => void yes()} onNo={no} />}
      {review && <ReviewSheet key={review.id} count rows={review.rows} items={items} busy={saving} error={err} onClose={() => { setErr(null); setReview(null); }} onAccept={(rows, learn) => void saveCount(rows, learn)} />}
      {adding && (
        <QuickAdd phrase={adding.phrase} pricePaise={adding.pricePaise} onClose={() => setAdding(null)}
          onCreated={(it) => {
            const q = adding.phrase.qty.milli !== undefined ? resolveQty(adding.phrase.qty, it) : undefined;
            setAdding(null);
            say(`${it.name} bana diya.`);
            reload();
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
