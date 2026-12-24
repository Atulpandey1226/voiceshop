// The small circle in the header: how much of today's AI allowance is left. Tap it for the numbers.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AI_USED, api } from './api';
import { Modal } from './ui';

interface Usage { tokens_used: number; tokens_limit: number | null; requests_used: number; requests_left: number | null; requests_limit: number | null }

const num = (n: number) => n.toLocaleString('en-IN');

/** Percent left of whichever runs out first; null when the provider's limits are not known. */
export function percentLeft(u: Usage): number | null {
  const parts: number[] = [];
  if (u.tokens_limit) parts.push(1 - u.tokens_used / u.tokens_limit);
  if (u.requests_limit && u.requests_left !== null) parts.push(u.requests_left / u.requests_limit);
  return parts.length ? Math.round(Math.max(0, Math.min(1, ...parts)) * 100) : null;
}

export function AiMeter({ refreshKey }: { refreshKey: unknown }) {
  const [u, setU] = useState<Usage | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const load = () => void api<{ enabled: boolean; usage: Usage | null }>('GET', '/ai/status').then((s) => setU(s.enabled ? s.usage : null), () => {});
    load();
    window.addEventListener(AI_USED, load);
    return () => window.removeEventListener(AI_USED, load);
  }, [refreshKey]);
  if (!u) return null;
  const left = percentLeft(u);
  return (
    <>
      <button type="button" className="ai-meter" onClick={() => setOpen(true)} aria-label={left === null ? 'AI istemal' : `AI: ${left}% bacha hai`}>
        <svg viewBox="0 0 36 36" aria-hidden className={left !== null && left <= 20 ? 'few' : ''}>
          <circle cx="18" cy="18" r="15" className="track" />
          {!!left && <circle cx="18" cy="18" r="15" className="left" pathLength={100} strokeDasharray={`${left} 100`} transform="rotate(-90 18 18)" />}
          <text x="18" y="18" textAnchor="middle" dominantBaseline="central">{left ?? 'AI'}</text>
        </svg>
      </button>
      {/* outside the sticky header, or the bottom tabs would cover the sheet */}
      {open && createPortal(
        <Modal title="AI aaj" onClose={() => setOpen(false)}>
          <div>
            <div className="line"><span>Token kharch</span><strong>{num(u.tokens_used)}</strong></div>
            {u.tokens_limit !== null && <div className="line"><span>Token bache</span><strong>{num(Math.max(0, u.tokens_limit - u.tokens_used))} / {num(u.tokens_limit)}</strong></div>}
            <div className="line"><span>AI se poocha</span><strong>{num(u.requests_used)} baar</strong></div>
            {u.requests_left !== null && u.requests_limit !== null && <div className="line"><span>Aur pooch sakte hain</span><strong>{num(u.requests_left)} / {num(u.requests_limit)}</strong></div>}
          </div>
          <p className="muted small">Circle woh dikhata hai jo pehle khatam hoga. AI khatam ho jaye to bhi aam voice command chalte rahenge.</p>
        </Modal>,
        document.body,
      )}
    </>
  );
}
