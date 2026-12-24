// Stock tab: what needs attention, the full stock list, and one sheet per item (goods in, count, damage, history).
import { useState } from 'react';
import type { Goal } from '../shop-commands';
import { api } from '../api';
import type { Me } from '../App';
import type { Item } from '../types';
import StockVoice from './StockVoice';
import SupplierBills from './SupplierBills';
import { Button, ErrorText, Field, Modal, rs, stockText, toPaise, useAction, useAsync } from '../ui';

const GROUPS: Array<[string, string]> = [
  ['out_of_stock', 'Khatam'],
  ['finishing_soon', 'Jaldi khatam (7 din)'],
  ['below_low_level', 'Kam stock'],
  ['needs_count', 'Ginti karni hai'],
  ['not_sold_14d', '14 din se nahi bika'],
  ['never_stocked', 'Stock abhi nahi daala'],
];
const SHORT_LIST = 8;

export default function Stock({ me, goal, go }: { me: Me; goal: Goal | null; go: (g: Goal) => void }) {
  const shop = me.current_shop!;
  const data = useAsync(() => api('GET', '/stock/update'), []);
  const all = useAsync(() => api<{ items: Item[] }>('GET', '/items'), []);
  const [view, setView] = useState<'alerts' | 'all'>('alerts');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Item | null>(goal?.item ?? null);
  const [full, setFull] = useState<Record<string, boolean>>({});
  const [bills, setBills] = useState(goal?.screen === 'wholesalers');
  const reload = () => { data.reload(); all.reload(); };
  const canIn = shop.permissions.includes('stock.in');
  const canAdjust = shop.permissions.includes('stock.adjust') || shop.pin_permissions.includes('stock.adjust');
  const canCost = shop.permissions.includes('cost.view');
  if (bills && canIn && canCost)
    return (
      <div className="screen">
        <Button kind="ghost" onClick={() => { setBills(false); reload(); }}>‹ Stock</Button>
        <SupplierBills />
      </div>
    );
  const items = all.data?.items ?? [];
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = items.filter((i) => words.every((w) => [i.name, ...i.aliases.map((a) => a.alias)].some((n) => n.toLowerCase().includes(w))));
  const value = items.reduce((s, i) => s + (i.stock_milli > 0 ? Math.round((i.stock_milli * (i.cost_paise ?? 0)) / 1000) : 0), 0);
  const noCost = items.filter((i) => i.stock_milli > 0 && !i.cost_paise).length;
  /** Asked for by voice on this screen: stay here (and keep the mic on) when it is about stock. */
  const goHere = (g: Goal) => {
    if (g.screen === 'wholesalers' && canIn && canCost) setBills(true);
    else if (g.screen === 'stock') setOpen(g.item ?? null);
    else go(g);
  };
  const openRow = (id: string) => setOpen(items.find((i) => i.id === id) ?? null);
  return (
    <div className="screen">
      {all.data && <StockVoice me={me} items={items} setItems={all.set} reload={reload} go={goHere} />}
      {canIn && canCost && <Button kind="ghost" onClick={() => setBills(true)}>Wholesaler ke bill / maal jodo</Button>}
      <div className="seg">
        <button className={view === 'alerts' ? 'on' : ''} aria-pressed={view === 'alerts'} onClick={() => setView('alerts')}>Dhyan dein</button>
        <button className={view === 'all' ? 'on' : ''} aria-pressed={view === 'all'} onClick={() => setView('all')}>Poora stock</button>
      </div>
      <ErrorText error={data.error ?? all.error} />
      {view === 'alerts' && data.data && all.data && (
        <>
          {GROUPS.every(([k]) => !data.data[k]?.length) && <p className="muted">Sab theek hai. Koi item kam nahi.</p>}
          {GROUPS.map(([k, label]) => {
            const rows: any[] = data.data[k] ?? [];
            if (!rows.length) return null;
            return (
              <section key={k}>
                <h3>{label} ({rows.length})</h3>
                {(full[k] ? rows : rows.slice(0, SHORT_LIST)).map((r) => (
                  <button key={r.id} className="list-row" onClick={() => openRow(r.id)}>
                    <span>{r.name}</span>
                    <span className="muted">{stockText(r.stock_milli, r.unit)}{r.days_left !== null && k === 'finishing_soon' ? ` · ${r.days_left} din` : ''}</span>
                  </button>
                ))}
                {!full[k] && rows.length > SHORT_LIST && <Button kind="ghost" onClick={() => setFull({ ...full, [k]: true })}>{`Aur ${rows.length - SHORT_LIST} dikhao`}</Button>}
              </section>
            );
          })}
        </>
      )}
      {view === 'all' && all.data && (
        <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Item dhoondo" aria-label="Stock mein dhoondo" maxLength={60} />
          {canCost && value > 0 && (
            <p className="small muted">Stock ki keemat (kharid daam par): <strong>{rs(value)}</strong>{noCost ? `. ${noCost} item ka kharid daam nahi hai.` : ''}</p>
          )}
          {!found.length && <p className="muted">{q ? 'Koi item nahi mila.' : 'Abhi koi item nahi hai. Saman mein item jodiye.'}</p>}
          {found.map((i) => (
            <button key={i.id} className="list-row" onClick={() => setOpen(i)}>
              <span>{i.name} {i.needs_count && <span className="tag warn">ginti</span>}</span>
              <span className={i.stock_milli <= i.low_level_milli ? 'low' : 'muted'}>{stockText(i.stock_milli, i.unit)}</span>
            </button>
          ))}
        </>
      )}
      {open && <ItemStock item={open} canIn={canIn} canAdjust={canAdjust} canCost={canCost} onClose={() => setOpen(null)} onDone={() => (setOpen(null), reload())} />}
    </div>
  );
}

type Reason = 'in' | 'count_adjust' | 'damage' | 'expiry' | 'theft' | 'self_use';
const REASONS: Record<Reason, string> = { in: 'Maal aaya', count_adjust: 'Ginti', damage: 'Toota', expiry: 'Expire', theft: 'Chori', self_use: 'Ghar' };

function ItemStock({ item, canIn, canAdjust, canCost, onClose, onDone }: { item: Item; canIn: boolean; canAdjust: boolean; canCost: boolean; onClose: () => void; onDone: () => void }) {
  const options = (Object.keys(REASONS) as Reason[]).filter((r) => (r === 'in' ? canIn : canAdjust));
  const [reason, setReason] = useState<Reason>(canAdjust ? 'count_adjust' : 'in');
  const [qty, setQty] = useState('');
  const [pack, setPack] = useState('');
  const [cost, setCost] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const act = useAction();
  const packs = item.units.filter((u) => u.factor_milli > 0);
  // quantities can be typed in the item's own unit or in its packs ("2 peti")
  const factor = packs.find((u) => u.name === pack)?.factor_milli ?? 1000;
  const unit = pack || item.unit;
  const typed = qty.trim() ? Math.round(Number(qty) * factor) : NaN; // an empty box is "not typed yet", never 0
  const ok = Number.isFinite(typed) && typed >= 0 && (reason === 'count_adjust' || typed > 0);
  const after = !ok ? null : reason === 'count_adjust' ? typed : item.stock_milli + (reason === 'in' ? typed : -typed);
  const label = reason === 'count_adjust' ? `Shelf par kitna hai (${unit})` : reason === 'in' ? `Kitna aaya (${unit})` : `Kitna kam (${unit})`;
  const save = () => {
    if (!ok) return setErr(new Error('Quantity sahi daalein.'));
    const c = cost.trim() ? toPaise(cost) : undefined;
    if (reason === 'in' && c === null) return setErr(new Error('Kharid daam sahi daalein.'));
    void act.run(async (client_id) => {
      if (reason === 'in') await api('POST', '/stock/in', { client_id, lines: [{ item_id: item.id, qty_milli: typed, ...(c != null ? { unit_cost_paise: Math.round((c * 1000) / factor) } : {}) }] });
      else await api('POST', '/stock/adjust', { client_id, item_id: item.id, reason, ...(reason === 'count_adjust' ? { counted_milli: typed } : { qty_milli: typed }) });
      onDone();
    }, setErr);
  };
  return (
    <Modal title={item.name} onClose={onClose}>
      <p className="muted">Abhi stock: <strong>{stockText(item.stock_milli, item.unit)}</strong></p>
      {options.length > 0 && (
        <>
          <div className="seg wrap">
            {options.map((r) => <button key={r} className={reason === r ? 'on' : ''} aria-pressed={reason === r} onClick={() => setReason(r)}>{REASONS[r]}</button>)}
          </div>
          {packs.length > 0 && (
            <Field label="Kis hisaab se">
              <select value={pack} onChange={(e) => setPack(e.target.value)}>
                <option value="">{item.unit}</option>
                {packs.map((u) => <option key={u.name} value={u.name}>{`${u.name} (1 = ${stockText(u.factor_milli, item.unit)})`}</option>)}
              </select>
            </Field>
          )}
          <Field label={label}><input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          {reason === 'in' && canCost && <Field label={`Kharid daam ₹ / ${unit} (chahein to)`}><input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>}
          {after !== null && <p className="small" role="status">Naya stock: <strong>{stockText(after, item.unit)}</strong></p>}
          <ErrorText error={err} />
          <Button big disabled={act.busy} onClick={save}>Save</Button>
        </>
      )}
      <History item={item} />
    </Modal>
  );
}

const MOVES: Record<string, string> = {
  opening: 'Shuru ka stock', purchase: 'Maal aaya', sale: 'Bika', sale_return: 'Wapas aaya', void_reversal: 'Bill cancel',
  count_adjust: 'Ginti', damage: 'Toota / kharab', expiry: 'Expire', theft: 'Chori', self_use: 'Ghar ke liye',
};

function History({ item }: { item: Item }) {
  const [show, setShow] = useState(false);
  if (!show) return <Button kind="ghost" onClick={() => setShow(true)}>Purana hisaab dekho</Button>;
  return <Moves item={item} />;
}

function Moves({ item }: { item: Item }) {
  const d = useAsync(() => api<{ movements: Array<{ id: string; delta_milli: number; reason: string; occurred_at: string }> }>('GET', `/items/${item.id}/movements`), [item.id]);
  return (
    <section aria-label="Stock ka hisaab">
      <ErrorText error={d.error} />
      {d.data && !d.data.movements.length && <p className="muted small">Abhi koi hisaab nahi.</p>}
      {d.data?.movements.slice(0, 30).map((m) => (
        <div className="line small" key={m.id}>
          <span>{MOVES[m.reason] ?? m.reason} <span className="muted">{new Date(m.occurred_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></span>
          <span className={m.delta_milli < 0 ? 'warn' : 'ok'}>{m.delta_milli > 0 ? '+' : '−'}{stockText(Math.abs(m.delta_milli), item.unit)}</span>
        </div>
      ))}
    </section>
  );
}
