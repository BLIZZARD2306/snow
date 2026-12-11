import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {decrypt, encrypt} from '@/lib/integrations/vault';
import {checkVercel, loadService, parseMeta, SERVICES, type Service, type ServiceRow} from '@/lib/integrations/services';

// Accounts used by SNOW's built-in tools (for now Vercel). Like connected services, the token is encrypted on the way
// in and never sent back: the browser only learns that one is saved, its last four characters and who it belongs to.
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => Response.json(body, {status});
const view = (service: Service, row: ServiceRow | null) => ({
  service, connected: !!row?.key_cipher, hint: row?.key_hint || '', meta: parseMeta(row?.meta), checkedAt: row?.checked_at || null, lastError: row?.last_error || '',
});

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  try {
    const services = await Promise.all(SERVICES.map(async s => view(s, await loadService(user.userId, s))));
    return json({services});
  } catch { return json({services: []}); } // not migrated yet
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({error: 'Invalid origin'}, 403);
  const db = env.DB!, owner = user.userId;
  try {
    const b: any = await req.json();
    const service = b.service as Service;
    if (!SERVICES.includes(service)) return json({error: 'Unknown service'}, 400);
    const now = new Date().toISOString();

    if (b.action === 'save') {
      const token = typeof b.token === 'string' ? b.token.trim() : '';
      if (!token) throw Error('Paste the token first.');
      if (token.length > 512 || /\s/.test(token)) throw Error('That does not look like a token. Copy it again from Vercel.');
      const meta = await checkVercel(token); // only saved once Vercel accepts it
      await db.prepare(`INSERT INTO service_accounts(owner,service,key_cipher,key_hint,meta,checked_at,last_error,updated_at) VALUES(?,?,?,?,?,?,'',?)
        ON CONFLICT(owner,service) DO UPDATE SET key_cipher=excluded.key_cipher,key_hint=excluded.key_hint,meta=excluded.meta,checked_at=excluded.checked_at,last_error='',updated_at=excluded.updated_at`)
        .bind(owner, service, await encrypt(token), token.slice(-4), JSON.stringify(meta), now, now).run();
      return json({ok: true, meta});
    }

    if (b.action === 'check') {
      const row = await loadService(owner, service);
      if (!row?.key_cipher) return json({error: 'No token saved yet.'}, 404);
      try {
        const meta = await checkVercel(await decrypt(row.key_cipher));
        await db.prepare("UPDATE service_accounts SET meta=?,checked_at=?,last_error='' WHERE owner=? AND service=?").bind(JSON.stringify(meta), now, owner, service).run();
        return json({ok: true, meta});
      } catch (error) {
        const message = (error instanceof Error ? error.message : 'Check failed').slice(0, 300);
        await db.prepare('UPDATE service_accounts SET last_error=?,checked_at=? WHERE owner=? AND service=?').bind(message, now, owner, service).run();
        return json({error: message}, 400);
      }
    }

    if (b.action === 'remove') {
      await db.prepare('DELETE FROM service_accounts WHERE owner=? AND service=?').bind(owner, service).run();
      return json({ok: true});
    }

    return json({error: 'Unsupported action'}, 400);
  } catch (error) { return json({error: error instanceof Error ? error.message : 'Request failed'}, 400); }
}
