export type ModelHealth = 'unchecked' | 'healthy' | 'auth' | 'not_found' | 'rate_limited' | 'provider_down' | 'bad_output' | 'unreachable';

export type Model = {
  id: string; model: string; endpoint: string; specialization: string; key_hint: string;
  enabled: number; context_limit: number; created_at: string; updated_at: string | null;
  health: ModelHealth; health_detail: string; health_latency: number | null; checked_at: string | null;
};

// label, tag colour (matches .wf-tag[data-status]), and whether it needs attention
export const HEALTH: Record<ModelHealth, {label: string; tone: string; flag: boolean}> = {
  unchecked: {label: 'Not checked', tone: 'queued', flag: false},
  healthy: {label: 'Healthy', tone: 'complete', flag: false},
  auth: {label: 'Bad key', tone: 'failed', flag: true},
  not_found: {label: 'Model not found', tone: 'failed', flag: true},
  unreachable: {label: 'Unreachable', tone: 'failed', flag: true},
  rate_limited: {label: 'Rate limited', tone: 'held', flag: true},
  provider_down: {label: 'Provider busy', tone: 'held', flag: true},
  bad_output: {label: 'Bad output', tone: 'held', flag: true},
};

export const needsAttention = (m: Model) => !!m.enabled && (HEALTH[m.health] || HEALTH.unchecked).flag;

export const providerHost = (url: string) => { try { return new URL(url).hostname.replace(/^(api|generativelanguage)\./, ''); } catch { return url; } };

export function timeAgo(iso: string | null) {
  if (!iso) return '';
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!isFinite(seconds)) return '';
  const steps: [number, string][] = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30, 'day'], [12, 'month'], [Infinity, 'year']];
  let value = Math.max(0, seconds);
  for (const [size, unit] of steps) {
    if (value < size) { const n = Math.floor(value); return n < 1 && unit === 'second' ? 'just now' : `${n} ${unit}${n === 1 ? '' : 's'} ago`; }
    value /= size;
  }
  return '';
}
