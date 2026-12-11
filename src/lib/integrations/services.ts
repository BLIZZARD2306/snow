import {env} from 'cloudflare:workers';
import {decrypt} from './vault';

// Accounts SNOW uses with its own built-in tools rather than over MCP (Vercel's MCP server only accepts apps Vercel has
// reviewed). The token lives encrypted in service_accounts; this file checks it and hands it to the tools that need it.

export const SERVICES = ['vercel'] as const;
export type Service = typeof SERVICES[number];
export type VercelMeta = {username?: string; teamId?: string; teamSlug?: string; teamName?: string};
export type ServiceRow = {owner: string; service: string; key_cipher: string | null; key_hint: string; meta: string; checked_at: string | null; last_error: string; updated_at: string};

const VERCEL_API = 'https://api.vercel.com';

export async function loadService(owner: string, service: Service) {
  return await env.DB!.prepare('SELECT * FROM service_accounts WHERE owner=? AND service=?').bind(owner, service).first<ServiceRow>();
}

export function parseMeta<T = Record<string, unknown>>(raw: string | null | undefined): T {
  try { const value = JSON.parse(raw || '{}'); return value && typeof value === 'object' ? value : {} as T; } catch { return {} as T; }
}

async function vercelGet(token: string, path: string) {
  const response = await fetch(`${VERCEL_API}${path}`, {headers: {Authorization: `Bearer ${token}`, Accept: 'application/json'}, signal: AbortSignal.timeout(15000)});
  const data = await response.json().catch(() => ({})) as any;
  return {status: response.status, ok: response.ok, data};
}

// Asks Vercel who the token belongs to and which team it reaches. A token limited to one team only sees that team.
export async function checkVercel(token: string): Promise<VercelMeta> {
  const teams = await vercelGet(token, '/v2/teams?limit=20');
  if (teams.status === 401 || teams.status === 403) throw Error('Vercel rejected this token. Check that you copied all of it and that it has not expired.');
  if (!teams.ok) throw Error(`Vercel answered ${teams.status}: ${String(teams.data?.error?.message || 'unexpected reply').slice(0, 200)}`);
  const list: any[] = Array.isArray(teams.data?.teams) ? teams.data.teams : [];
  const user = await vercelGet(token, '/v2/user');
  const meta: VercelMeta = {username: user.ok ? String(user.data?.user?.username || '') : ''};
  if (list.length) { meta.teamId = String(list[0].id); meta.teamSlug = String(list[0].slug || ''); meta.teamName = String(list[0].name || ''); }
  return meta;
}

// For the deploy tool: the decrypted token and the team every request should be made in.
export async function vercelAccess(owner: string) {
  const row = await loadService(owner, 'vercel');
  if (!row?.key_cipher) throw Error('Vercel is not connected. Add your Vercel token in Tools first.');
  return {token: await decrypt(row.key_cipher), meta: parseMeta<VercelMeta>(row.meta)};
}
