// Tap-to-add search, and the quick "new item" form used when a spoken item is not in the catalogue.
import { useState } from 'react';
import { matchItem, SHOP_TYPES, STARTER_ITEMS, type ItemPhrase, type StarterItem } from '@voiceshop/core';
import { api } from '../../api';
import { properName } from '../../shop-commands';
import { Button, ErrorText, Field, Modal, toPaise, useAction } from '../../ui';
import type { Item } from '../../types';

export function ItemSearch({ items, onAdd }: { items: Item[]; onAdd: (i: Item) => void }) {
  const [q, setQ] = useState('');
  const hits = q.trim() ? matchItem(q, items.map((i) => ({ id: i.id, name: i.name, aliases: i.aliases.map((a) => a.alias) }))).candidates : [];
  return (
    <div className="search">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Saman dhoondo" aria-label="Search items" maxLength={60} />
      {hits.length > 0 && (
        <div className="hits">
          {hits.map((h) => (
            <button key={h.id} onClick={() => { onAdd(items.find((i) => i.id === h.id)!); setQ(''); }}>{h.name}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The ready-list item that was meant, so a new "aataa" becomes Atta in kg and not "Aataa" in pieces. */
function known(name: string): StarterItem | undefined {
  for (const t of SHOP_TYPES) {
    const list = STARTER_ITEMS.filter((i) => i.shop_type === t);
    const m = matchItem(name, list.map((i) => ({ id: i.key, name: i.name, aliases: i.aliases })));
    if (m.best && !m.ambiguous && m.best.score >= 0.9) return list.find((i) => i.key === m.best!.id);
  }
  return undefined;
}

/** kg / litre if that is how it was asked for, otherwise pieces. */
function unitSaid(u: ItemPhrase['qty']['unit']): 'pcs' | 'kg' | 'l' {
  return u === 'kg' || u === 'g' || u === 'bora' ? 'kg' : u === 'l' || u === 'ml' ? 'l' : 'pcs';
}

export function QuickAdd({ phrase, pricePaise, onClose, onCreated }: { phrase: ItemPhrase; /** said with the name: "naya item Kurkure 20 rupaye" */ pricePaise?: number | undefined; onClose: () => void; onCreated: (i: Item) => void }) {
  const name = phrase.query;
  const [ready] = useState(() => known(name));
  const [n, setN] = useState(ready?.name ?? properName(name));
  const [price, setPrice] = useState(pricePaise !== undefined ? String(pricePaise / 100) : ready ? String(ready.price_paise / 100) : '');
  const [unit, setUnit] = useState<'pcs' | 'kg' | 'l'>(ready?.unit ?? unitSaid(phrase.qty.unit));
  const [err, setErr] = useState<unknown>(null);
  const act = useAction();
  return (
    <Modal title="Naya item" onClose={onClose}>
      {ready && pricePaise === undefined && <p className="small warn">Ready list se mila. Daam andaaza hai, check karein.</p>}
      <Field label="Naam"><input value={n} maxLength={60} onChange={(e) => setN(e.target.value)} /></Field>
      <Field label="Daam (₹ per piece / kg / litre)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
      <div className="seg">
        {(['pcs', 'kg', 'l'] as const).map((u) => <button key={u} className={unit === u ? 'on' : ''} onClick={() => setUnit(u)}>{u}</button>)}
      </div>
      <ErrorText error={err} />
      <Button big disabled={act.busy || toPaise(price) === null || !n.trim()} onClick={() => void act.run(async () => {
        const r = await api('POST', '/items', { name: n, unit, price_paise: toPaise(price), aliases: [...new Set([name, ...(ready?.aliases ?? [])])].filter((a) => a.length <= 40), ...(ready && unit === ready.unit ? { units: ready.units } : {}), needs_details: true });
        onCreated(r.item);
      }, setErr)}>Banao</Button>
    </Modal>
  );
}
