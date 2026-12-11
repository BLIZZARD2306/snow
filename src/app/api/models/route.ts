import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {encrypt, isLocalEndpoint, validEndpoint} from '@/lib/integrations/vault';
import {checkModel, scanModel, type ModelRow} from '@/agents/core/agent';

export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) => Response.json(value, {status});
const COLUMNS = 'id,label,model,endpoint,specialization,key_hint,enabled,context_limit,created_at,updated_at,health,health_detail,health_latency,checked_at';
const ROW = 'id,model,endpoint,key_cipher,context_limit,specialization,health,checked_at';

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  try {
    const result = await env.DB!.prepare(`SELECT ${COLUMNS} FROM models WHERE owner=? ORDER BY created_at`).bind(user.userId).all();
    return json({models: result.results});
  } catch { return json({error: 'Model registry is unavailable'}, 503); }
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({error: 'Invalid origin'}, 403);
  const db = env.DB!;
  try {
    const body: any = await req.json();

    if (body.action === 'delete') {
      await db.prepare('DELETE FROM models WHERE id=? AND owner=?').bind(body.id, user.userId).run();
      return json({ok: true});
    }

    // Copy an entry, including its encrypted key, so the key is never re-typed.
    if (body.action === 'duplicate') {
      const source: any = await db.prepare('SELECT * FROM models WHERE id=? AND owner=?').bind(body.id, user.userId).first();
      if (!source) return json({error: 'Model not found'}, 404);
      const specialization = String(body.specialization || source.specialization).trim().slice(0, 80);
      if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u.test(specialization)) throw Error('Enter a role name using letters, numbers, spaces, dots, slashes, or hyphens.');
      const copy = {id: crypto.randomUUID(), model: source.model, endpoint: source.endpoint, key_cipher: source.key_cipher, context_limit: source.context_limit, specialization};
      await db.prepare('INSERT INTO models(id,owner,label,model,endpoint,specialization,key_cipher,key_hint,enabled,context_limit,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .bind(copy.id, user.userId, source.model, source.model, source.endpoint, specialization, source.key_cipher, source.key_hint, 1, source.context_limit, new Date().toISOString()).run();
      return json({ok: true, id: copy.id, specialization, health: await scanModel(copy)});
    }

    // Manager check-up: one model by id, or every enabled model.
    if (body.action === 'check') {
      const rows = body.id
        ? await db.prepare(`SELECT ${ROW} FROM models WHERE id=? AND owner=?`).bind(body.id, user.userId).all<ModelRow>()
        : await db.prepare(`SELECT ${ROW} FROM models WHERE owner=? AND enabled=1`).bind(user.userId).all<ModelRow>();
      if (body.id && !rows.results.length) return json({error: 'Model not found'}, 404);
      const results = await Promise.all(rows.results.map(async model => ({id: model.id, ...await (body.deep ? checkModel(model) : scanModel(model))})));
      return json({ok: true, results});
    }

    const id = body.id || crypto.randomUUID();
    const old: any = body.id ? await db.prepare('SELECT * FROM models WHERE id=? AND owner=?').bind(id, user.userId).first() : null;
    if (body.id && !old) return json({error: 'Model not found'}, 404);
    const model = String(body.model || '').trim().slice(0, 160);
    if (!model) throw Error('Model is required.');
    const endpoint = validEndpoint(String(body.endpoint || 'https://api.openai.com/v1'));
    const specialization = String(body.specialization || 'General').trim().slice(0, 80);
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u.test(specialization)) throw Error('Enter a role name using letters, numbers, spaces, dots, slashes, or hyphens.');
    const limit = body.contextLimit === undefined || body.contextLimit === null || body.contextLimit === '' ? (old?.context_limit || 32000) : Number(body.contextLimit);
    if (!Number.isInteger(limit) || limit < 2048 || limit > 2000000) throw Error('Context limit must be between 2,048 and 2,000,000.');
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    // Local model servers usually need no key; a placeholder keeps the stored shape the same.
    if (!apiKey && !old && !isLocalEndpoint(endpoint)) throw Error('API key is required.');
    if (apiKey.length > 4096) throw Error('API key is too long.');
    const cipher = apiKey ? await encrypt(apiKey) : old ? old.key_cipher : await encrypt('local');
    const hint = apiKey ? apiKey.slice(-4) : old ? old.key_hint : 'none';
    const enabled = body.enabled === false ? 0 : 1;
    const now = new Date().toISOString();

    // Flipping the on/off switch is not an edit; changing anything else is.
    const edited = !old || apiKey !== '' || model !== old.model || endpoint !== old.endpoint || specialization !== old.specialization || limit !== old.context_limit;
    const updatedAt = old ? (edited ? now : old.updated_at) : null;
    await db.prepare(`INSERT INTO models(id,owner,label,model,endpoint,specialization,key_cipher,key_hint,enabled,context_limit,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET label=excluded.label,model=excluded.model,endpoint=excluded.endpoint,specialization=excluded.specialization,key_cipher=excluded.key_cipher,key_hint=excluded.key_hint,enabled=excluded.enabled,context_limit=excluded.context_limit,updated_at=excluded.updated_at`)
      .bind(id, user.userId, model, model, endpoint, specialization, cipher, hint, enabled, limit, now, updatedAt).run();

    // New or edited models get checked right away so a bad key shows immediately.
    let health;
    if (enabled && edited) health = await scanModel({id, model, endpoint, key_cipher: cipher, context_limit: limit, specialization});
    return json({ok: true, id, health});
  } catch (error) { return json({error: error instanceof Error ? error.message : 'Could not save model'}, 400); }
}
