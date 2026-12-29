import { useState } from 'react';
import { bucketLabel, changeText, groupName, groupOf, shortBucketLabel, type TrendGroup } from '@voiceshop/core';
import { api } from '../api';
import type { Me } from '../App';
import { ErrorText, rs, useAsync } from '../ui';

type Group = TrendGroup;

interface Bucket {
  bucket: string; bills: number; net_sales_paise: number; expenses_paise: number; average_bill_paise: number;
  profit_paise?: number; gross_profit_paise?: number; margin_bp?: number | null; items_without_cost?: number;
  sales_change_bp: number | null; profit_change_bp?: number | null;
}
interface TrendReport {
  group: Group; count: number; current_bucket: string; shows_cost: boolean;
  buckets: Bucket[];
  totals: { bills: number; net_sales_paise: number; expenses_paise: number; profit_paise?: number };
  average_per_bucket_paise: number;
  best_bucket: { bucket: string; net_sales_paise: number } | null;
}

const TABS: Array<[Group, string]> = [['day', 'Din'], ['week', 'Hafta'], ['month', 'Mahina']];
const capital = (w: string) => w[0]!.toUpperCase() + w.slice(1);

/** The same shop day by day, week by week or month by month, each against the one before it. */
export default function Trend({ me, reloadKey }: { me: Me; /** a spoken command changed something */ reloadKey?: number }) {
  const showCost = me.current_shop!.permissions.includes('cost.view');
  const [group, setGroup] = useState<Group>('day');
  const r = useAsync(() => api<TrendReport>('GET', `/reports/trend?group=${group}`), [group, reloadKey]);
  const d = r.data;
  const one = groupOf[group]; // din / hafte / mahine
  return (
    <section aria-label="Din, hafta, mahina">
      <h3>{capital(one)} ke hisaab se</h3>
      <div className="seg">
        {TABS.map(([k, l]) => <button key={k} className={group === k ? 'on' : ''} onClick={() => setGroup(k)}>{l}</button>)}
      </div>
      <ErrorText error={r.error} />
      {d && (
        <>
          <p className="muted small">
            Pichhle {d.count} {one}. Aakhri {groupName[d.group]} abhi chal raha hai, isliye woh poora nahi hai.
          </p>
          {d.totals.bills === 0 && <p className="muted">In {d.count} {one} mein koi bikri nahi hui.</p>}
          {d.totals.bills > 0 && (
            <>
              <TrendBars rows={d.buckets} group={d.group} best={d.best_bucket?.bucket} />
              <div className="line">
                <span>Kul {d.count} {one} mein</span>
                <span>{rs(d.totals.net_sales_paise)}{d.totals.profit_paise !== undefined ? ` · munafa ${rs(d.totals.profit_paise)}` : ''}</span>
              </div>
              <div className="line">
                <span>Ek {one} ka average</span>
                <span>{rs(d.average_per_bucket_paise)}</span>
              </div>
              {d.best_bucket && (
                <div className="line">
                  <span>Sabse achha {one}</span>
                  <span>{bucketLabel(d.best_bucket.bucket, d.group)} · {rs(d.best_bucket.net_sales_paise)}</span>
                </div>
              )}
              {[...d.buckets].reverse().filter((b) => b.bills > 0 || b.expenses_paise > 0).map((b) => (
                <Row key={b.bucket} b={b} group={d.group} showCost={showCost && d.shows_cost} current={b.bucket === d.current_bucket} />
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}

function Row({ b, group, showCost, current }: { b: Bucket; group: Group; showCost: boolean; current: boolean }) {
  const sales = changeText(b.sales_change_bp);
  const profit = changeText(b.profit_change_bp);
  return (
    <div className="line">
      <div>
        <strong>{bucketLabel(b.bucket, group)}</strong>{current && <span className="tag">abhi chalu</span>}
        <div className="muted small">
          {b.bills} bill
          {showCost && b.profit_paise !== undefined && ` · munafa ${rs(b.profit_paise)}`}
          {b.expenses_paise > 0 && ` · kharcha ${rs(b.expenses_paise)}`}
          {showCost && b.items_without_cost ? ` · ${b.items_without_cost} item ka kharid daam nahi` : ''}
        </div>
      </div>
      <div className="right">
        <div>{rs(b.net_sales_paise)}</div>
        {sales && <div className={`small ${(b.sales_change_bp ?? 0) < 0 ? 'low' : 'muted'}`}>bikri {sales}{showCost && profit ? ` · munafa ${profit}` : ''}</div>}
      </div>
    </div>
  );
}

function TrendBars({ rows, group, best }: { rows: Bucket[]; group: Group; best?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.net_sales_paise));
  return (
    <div className="bars" role="img" aria-label={`${groupOf[group]} ke hisaab se bikri`}>
      {rows.map((r) => (
        <div key={r.bucket} className="bar-col" title={`${bucketLabel(r.bucket, group)}: ${rs(r.net_sales_paise)}`}>
          <div className={`bar ${best === r.bucket ? 'best' : ''}`} style={{ height: `${Math.round((Math.max(r.net_sales_paise, 0) / max) * 100)}%` }} />
          <span>{shortBucketLabel(r.bucket, group)}</span>
        </div>
      ))}
    </div>
  );
}
