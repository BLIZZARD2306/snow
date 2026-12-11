// How the Manager chooses a model for a job: by what the job needs, not by age.
// Shared by the server (agents/core/agent.ts) and the UI (Agent box labels, side panel),
// so what the screen says is exactly what the Manager will do.

export type Rankable = {
  id: string; specialization: string; enabled: number | boolean; created_at: string; context_limit: number; endpoint?: string;
  health?: string | null; health_latency?: number | null; checked_at?: string | null;
};

// Busy/rate-limited flags expire: after this long the model gets a fresh chance.
export const TRANSIENT_FLAG_MS = 15 * 60 * 1000;
const isLocal = (m: Rankable) => !!m.endpoint && /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(m.endpoint);
const TRANSIENT = new Set(['rate_limited', 'provider_down', 'bad_output']);
const HARD = new Set(['auth', 'not_found', 'unreachable']); // stay until the entry is edited or re-checked

// 0 = working or unknown, 1 = recently busy, 2 = broken
export function healthRank(m: Rankable, now = Date.now()) {
  if (!m.health || !m.checked_at) return 0;
  if (HARD.has(m.health)) return 2;
  if (TRANSIENT.has(m.health) && now - Date.parse(m.checked_at) < TRANSIENT_FLAG_MS) return 1;
  return 0;
}

// Every enabled model allowed to serve `role`, best first:
// 1. health  2. exact role over General  3. context window fits the job  4. measured speed  5. age (tie-break)
export function rankModels<T extends Rankable>(models: T[], role: string, opts: {neededTokens?: number; exactOnly?: boolean} = {}): T[] {
  const wanted = role.toLowerCase();
  const now = Date.now();
  const exact = (m: T) => m.specialization.toLowerCase() === wanted;
  // The Builder may use any enabled model: its own (or Gemini) first, every other model only as a fallback.
  const open = wanted === 'builder' && !opts.exactOnly;
  const eligible = models.filter(m => m.enabled && (exact(m) || open || (!opts.exactOnly && m.specialization.toLowerCase() === 'general')));
  const fits = (m: T) => !opts.neededTokens || m.context_limit >= opts.neededTokens;
  return eligible.sort((a, b) =>
    healthRank(a, now) - healthRank(b, now)
    || Number(!exact(a)) - Number(!exact(b))
    || Number(!fits(a)) - Number(!fits(b))
    || b.context_limit - a.context_limit // the model with the most room first: one big model makes fewer mistakes than several small ones
    || Number(isLocal(a)) - Number(isLocal(b)) // local models are the fallback: slower, but always there
    || (a.health_latency ?? Infinity) - (b.health_latency ?? Infinity)
    || a.created_at.localeCompare(b.created_at));
}

// Plain-language reason the top pick won, for the UI.
export function whyChosen<T extends Rankable>(ranked: T[]): string {
  const [top, next] = ranked;
  if (!top) return '';
  if (!next) return 'only option';
  const now = Date.now();
  if (healthRank(top, now) < healthRank(next, now)) return 'working while others are busy';
  if (top.specialization.toLowerCase() !== next.specialization.toLowerCase() && top.specialization.toLowerCase() !== 'general') return 'made for this role';
  if ((top.health_latency ?? Infinity) < (next.health_latency ?? Infinity)) return 'fastest';
  return 'added first';
}
