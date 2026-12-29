import { useState } from 'react';
import { marginText } from '@voiceshop/core';
import { api } from '../api';
import type { Me } from '../App';
import { Button, ErrorText, Modal, qtyText, rs, toPaise, useAction, useAsync } from '../ui';

interface Row {
  item_id: string; name: string; unit: string; qty_milli: number; sales_paise: number; sales_with_cost_paise: number;
  cost_paise: number; profit_paise: number; margin_bp: number | null; cost_known: boolean; cost_partial: boolean;
  price_paise: number | null; item_cost_paise: number | null; suggested_price_paise: number; at_loss: boolean; archived: boolean;
}
interface Missing { item_id: string; name: string; unit: string; qty_milli: number; sales_paise: number; price_paise: number | null; suggested_cost_paise: number }
interface ProfitReport {
  margin_bp: number;
  totals: { profit_paise: number; margin_bp: number | null; sales_with_cost_paise: number; cost_paise: number; items: number; items_without_cost: number; sales_without_cost_paise: number };
  items: Row[];
  without_cost: Missing[];
  at_loss: Array<{ item_id: string; name: string; price_paise: number | null; item_cost_paise: number | null }>;
}

/** Profit per item: what it sold for, what those goods cost, and the price the shop's margin suggests. */
export default function Profit({ me, period, reloadKey }: { me: Me; period: string; /** a spoken command changed something */ reloadKey?: number }) {
  const perms = me.current_shop!.permissions;
  const r = useAsync(() => api<ProfitReport>('GET', `/reports/profit?period=${period}`), [period, reloadKey]);
  const [fill, setFill] = useState(false);
  const d = r.data;
  const reload = () => r.reload();
  return (
    <section aria-label="Munafa">
      <h3>Munafa, item ke hisaab se</h3>
      <ErrorText error={r.error} />
      {d && (
        <>
          <p className="muted small">
            Kharid daam bill ke waqt ka liya jaata hai, isliye aaj daam badalne se purana munafa nahi badalta.
            Sujhaya gaya daam = kharid daam + {marginText(d.margin_bp)}% (More → Dukaan settings mein badlein).
          </p>
          {d.totals.items === 0 && <p className="muted">Is waqt tak koi bikri nahi hui.</p>}
          {d.totals.items > 0 && (
            <div className="line total">
              <span>Bikri {rs(d.totals.sales_with_cost_paise)} − kharid {rs(d.totals.cost_paise)}</span>
              <strong>{rs(d.totals.profit_paise)}{d.totals.margin_bp !== null ? ` (${marginText(d.totals.margin_bp)}%)` : ''}</strong>
            </div>
          )}
          {d.totals.items_without_cost > 0 && (
            <div className="subcard">
              <p className="small">
                <strong>{d.totals.items_without_cost} item</strong> ka kharid daam nahi likha, isliye {rs(d.totals.sales_without_cost_paise)} ki bikri ka munafa pata nahi chalta:{' '}
                {d.without_cost.slice(0, 6).map((x) => x.name).join(', ')}{d.without_cost.length > 6 ? ' …' : ''}
              </p>
            </div>
          )}
          {perms.includes('item.edit') && <Button kind="ghost" onClick={() => setFill(true)}>Kharid daam bharein</Button>}
          {d.at_loss.length > 0 && (
            <p className="error" role="alert">
              Ghaate mein bik raha hai: {d.at_loss.map((x) => `${x.name} (${rs(x.price_paise ?? 0)} mein bechte hain, ${rs(x.item_cost_paise ?? 0)} ka aata hai)`).join(', ')}
            </p>
          )}
          {d.items.filter((i) => i.cost_known || i.cost_partial).map((i) => (
            <ItemRow key={i.item_id} row={i} canPrice={perms.includes('item.price') && perms.includes('item.edit')} onSaved={reload} />
          ))}
        </>
      )}
      {fill && <FillCosts onClose={() => (setFill(false), reload())} />}
    </section>
  );
}

function ItemRow({ row, canPrice, onSaved }: { row: Row; canPrice: boolean; onSaved: () => void }) {
  const [err, setErr] = useState<unknown>(null);
  const act = useAction();
  const suggest = row.suggested_price_paise;
  // Only worth offering when the shelf price earns less than the shop's own margin. Where it already earns
  // more, suggesting CP + margin would cut the shop's profit, so nothing is offered.
  const offer = canPrice && !row.archived && suggest > 0 && row.price_paise !== null && suggest > row.price_paise;
  return (
    <div className="line">
      <div>
        <strong>{row.name}</strong> <span className="muted small">{qtyText(row.qty_milli, row.unit)}</span>
        {row.cost_partial && <span className="tag warn">aadha</span>}
        <div className="muted small">
          Bikri {rs(row.sales_with_cost_paise)} · kharid {rs(row.cost_paise)}
          {row.price_paise !== null && row.item_cost_paise !== null && ` · abhi ${rs(row.price_paise)} / ${rs(row.item_cost_paise)} per ${row.unit}`}
        </div>
        {offer && (
          <div className="muted small">
            Is margin par {rs(suggest)} per {row.unit} banta hai
            <Button kind="ghost" disabled={act.busy} onClick={() => void act.run(async () => {
              await api('PATCH', `/items/${row.item_id}`, { price_paise: suggest });
              onSaved();
            }, setErr)}>Yahi daam rakho</Button>
          </div>
        )}
        <ErrorText error={err} />
      </div>
      <div className="right">
        <div className={row.profit_paise < 0 ? 'error' : ''}>{rs(row.profit_paise)}</div>
        {row.margin_bp !== null && <div className="muted small">{marginText(row.margin_bp)}%</div>}
      </div>
    </div>
  );
}

/**
 * Fill in the purchase prices nobody wrote down, busiest item first. The suggestion in each box is only
 * what today's selling price implies at the shop's margin: it is a placeholder, never saved on its own.
 */
export function FillCosts({ onClose }: { onClose: () => void }) {
  const list = useAsync(() => api<{ margin_bp: number; total: number; items: Missing[] & Array<{ id: string }> }>('GET', '/items/without-cost'), []);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [err, setErr] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const act = useAction();
  const rows = (list.data?.items ?? []) as Array<Missing & { id: string; stock_milli: number }>;
  const filled = rows
    .map((x) => ({ id: x.id, paise: toPaise(vals[x.id] ?? '') }))
    .filter((x): x is { id: string; paise: number } => x.paise !== null && x.paise > 0);
  const save = () => act.run(async (client_id) => {
    if (!filled.length) throw new Error('Kam se kam ek kharid daam likhiye.');
    const r = await api<{ saved: number; items: Array<{ name: string; at_loss: boolean }> }>('POST', '/items/costs', {
      client_id, items: filled.slice(0, 200).map((x) => ({ item_id: x.id, cost_paise: x.paise })),
    });
    const loss = r.items.filter((x) => x.at_loss).map((x) => x.name);
    setDone(`${r.saved} item ka kharid daam likh diya.${loss.length ? ` Dhyan dein, inka bikri daam kharid se kam hai: ${loss.join(', ')}.` : ''}`);
    setVals({});
    list.reload();
  }, setErr);
  return (
    <Modal title="Kharid daam bharein" onClose={onClose}>
      <p className="muted small">
        Sabse zyada bikne wale pehle. Box mein dikh raha daam sirf andaaza hai (abhi ka bikri daam, margin hata kar) —
        jab tak aap khud nahi likhte, kuch save nahi hota.
      </p>
      <ErrorText error={list.error} />
      {done && <p className="ok" role="status">{done}</p>}
      {list.data && rows.length === 0 && <p className="ok">Sab item ka kharid daam likha hua hai.</p>}
      {rows.map((x) => (
        <div key={x.id} className="line">
          <div>
            <strong>{x.name}</strong>
            <div className="muted small">
              {x.price_paise !== null ? `${rs(x.price_paise)} per ${x.unit}` : 'daam nahi'}
              {x.sales_paise > 0 ? ` · 30 din mein ${rs(x.sales_paise)} bika` : ' · nahi bika'}
            </div>
          </div>
          <div className="right row">
            <input
              inputMode="decimal"
              aria-label={`${x.name} ka kharid daam`}
              placeholder={x.suggested_cost_paise ? String(x.suggested_cost_paise / 100) : '0'}
              value={vals[x.id] ?? ''}
              onChange={(e) => setVals((v) => ({ ...v, [x.id]: e.target.value }))}
            />
            {x.suggested_cost_paise > 0 && (
              <Button kind="ghost" label={`${x.name}: andaaza bhar do`} onClick={() => setVals((v) => ({ ...v, [x.id]: String(x.suggested_cost_paise / 100) }))}>
                {rs(x.suggested_cost_paise)}
              </Button>
            )}
          </div>
        </div>
      ))}
      {list.data && list.data.total > rows.length && <p className="muted small">Aur {list.data.total - rows.length} item baaki hain. Inko save karne ke baad agle dikhenge.</p>}
      <ErrorText error={err} />
      {rows.length > 0 && <Button big disabled={act.busy || !filled.length} onClick={() => void save()}>{filled.length ? `${filled.length} item save karo` : 'Save'}</Button>}
    </Modal>
  );
}
