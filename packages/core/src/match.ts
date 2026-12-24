import { editDistance, squash } from './normalize';
import { SAME_ITEM } from './vocabulary';

export interface CatalogueEntry {
  id: string;
  name: string;
  aliases?: string[];
  /** recent sales count; small boost for frequently sold items */
  popularity?: number;
}

export interface MatchCandidate {
  id: string;
  name: string;
  score: number;
}

export interface MatchResult {
  best?: MatchCandidate;
  candidates: MatchCandidate[];
  /** true when the user should be asked to pick */
  ambiguous: boolean;
}

// Catalogue names are compared for every spoken phrase; normalising them once keeps big shops fast.
const keys = new Map<string, string>();
function key(name: string): string {
  let k = keys.get(name);
  if (k === undefined) {
    if (keys.size > 50_000) keys.clear();
    keys.set(name, (k = squash(name)));
  }
  return k;
}

function tokenMatch(q: string, k: string): boolean {
  if (q === k) return true;
  if (q.length < 4 || k.length < 4) return false;
  return editDistance(q, k, 1) <= 1;
}

function scoreKey(query: string, name: string): number {
  if (!query || !name) return 0;
  if (query === name) return 1;
  const qt = query.split(' ');
  const kt = name.split(' ');
  const qInK = qt.every((t) => kt.some((k) => tokenMatch(t, k)));
  const kInQ = kt.every((k) => qt.some((t) => tokenMatch(t, k)));
  if (qInK && kInQ) return 0.95;
  if (qInK) return 0.8 + 0.1 * (qt.length / kt.length);
  if (kInQ) return 0.75 + 0.1 * (kt.length / qt.length);
  const maxLen = Math.max(query.length, name.length);
  const d = editDistance(query.replace(/ /g, ''), name.replace(/ /g, ''), Math.ceil(maxLen * 0.34));
  const ratio = 1 - d / maxLen;
  return ratio >= 0.7 ? 0.5 + (ratio - 0.7) : 0;
}

// word or phrase → its other names ("shakkar" → cheeni, sugar...)
const OTHER_NAMES = new Map<string, string[]>();
for (const line of SAME_ITEM) {
  const names = [...new Set(line.split(',').map((n) => squash(n)))];
  for (const n of names) OTHER_NAMES.set(n, [...(OTHER_NAMES.get(n) ?? []), ...names.filter((x) => x !== n)]);
}
/** Every word of `a` is a word of `b`, letter for letter. */
function hasWords(a: string, b: string): boolean {
  const padded = ` ${b} `;
  return a.split(' ').every((t) => padded.includes(` ${t} `));
}

/** A general other name counts a little less than what the shop itself calls the item. */
const OTHER_NAME_WEIGHT = 0.94;

/** The query with one known word or phrase swapped for its other names: "peanut oil" → "moongfali oil", "peanut tel"... */
function otherQueries(q: string): string[] {
  const t = q.split(' ');
  const out = new Set<string>();
  const swap = (words: string[], depth: number) => {
    for (let i = 0; i < words.length; i++)
      for (let n = 1; n <= 4 && i + n <= words.length; n++)
        for (const o of OTHER_NAMES.get(words.slice(i, i + n).join(' ')) ?? []) {
          const next = [...words.slice(0, i), ...o.split(' '), ...words.slice(i + n)];
          const s = next.join(' ');
          if (s === q || out.has(s) || out.size >= 40) continue;
          out.add(s);
          if (depth > 1) swap(next, depth - 1);
        }
  };
  if (t.length <= 5) swap(t, t.length > 1 ? 2 : 1);
  return [...out];
}

/** Match a spoken item phrase against the shop's catalogue. */
export function matchItem(query: string, catalogue: CatalogueEntry[], limit = 6): MatchResult {
  const q = squash(query);
  const others = otherQueries(q);
  const scored: MatchCandidate[] = [];
  const exactIds = new Set<string>();
  let topExact = 0;
  for (const e of catalogue) {
    const names = [key(e.name), ...(e.aliases ?? []).map(key)];
    let best = 0;
    let exact = false;
    for (const n of names) {
      const s = scoreKey(q, n);
      if (s > best) best = s;
      if (s > 0 && hasWords(q, n)) exact = true;
    }
    if (best < OTHER_NAME_WEIGHT) {
      // the list's own spellings are known, so no fuzzy comparison here: that keeps big shops fast
      for (const o of others)
        for (const n of names) {
          const all = hasWords(o, n);
          if (!all && !hasWords(n, o)) continue;
          best = Math.max(best, scoreKey(o, n) * OTHER_NAME_WEIGHT);
          if (all) exact = true;
        }
    }
    if (best <= 0) continue;
    const boost = e.popularity ? Math.min(0.03, Math.log10(1 + e.popularity) * 0.01) : 0;
    const score = Math.min(1, best + boost);
    scored.push({ id: e.id, name: e.name, score });
    if (exact) {
      exactIds.add(e.id);
      topExact = Math.max(topExact, score);
    }
  }
  // the very word beats a one-letter near miss: "paani" is Paani Bottle, not Paneer
  if (topExact >= 0.75) for (const c of scored) if (!exactIds.has(c.id)) c.score = Math.min(c.score, topExact - 0.07);
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const candidates = scored.slice(0, limit);
  const [first, second] = candidates;
  if (!first || first.score < 0.55) return { candidates, ambiguous: candidates.length > 0 };
  // an exact name beats a one-letter near miss ("dalia" / "dalda"); two exact names still ask
  const ambiguous = !!second && first.score - second.score < 0.06 && !(first.score === 1 && second.score < 1);
  return { best: first, candidates, ambiguous };
}

/** Customer lookup by name or nickname ("sharma", "sharma ji", "pappu"). */
export function matchCustomer(
  query: string,
  customers: Array<{ id: string; name: string; nickname?: string | null }>,
): MatchResult {
  const cleaned = query.replace(/\b(ji|jee|bhai|bhaiya|aunty|uncle|sir|madam|didi|sahab|saab)\b/gi, ' ');
  return matchItem(
    cleaned,
    customers.map((c) => ({
      id: c.id,
      name: c.name,
      aliases: [c.name.replace(/\b(ji|jee)\b/gi, ' '), ...(c.nickname ? [c.nickname] : [])],
    })),
  );
}
