import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {parseTemplate} from '@/lib/templates/templates';

// SNOW's copy of the design-system templates. The Master Notes RAG is the source of truth; the browser reads the
// templates through the local connector and posts them here (sync), so agents can fetch them server-side later
// without the connector being reachable. GET gives the catalog and each template's structure Check list.
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => Response.json(body, {status});
const MAX_TEMPLATES = 100, MAX_CHARS = 120000;

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  try {
    const rows = await env.DB!.prepare('SELECT name,content,synced_at FROM design_templates WHERE owner=? ORDER BY name').bind(user.userId).all<{name: string; content: string; synced_at: string}>();
    const templates = rows.results.map(r => ({row: r, t: parseTemplate(r.content)})).filter(x => x.t).map(({row, t}) => ({
      name: t!.name, category: t!.category, useWhen: t!.useWhen, variants: t!.variants.map(v => v.name), check: t!.check, syncedAt: row.synced_at,
    }));
    return json({count: templates.length, templates, syncedAt: templates.map(t => t.syncedAt).sort().pop() || null});
  } catch { return json({count: 0, templates: [], syncedAt: null}); } // table not migrated yet
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({error: 'Invalid origin'}, 403);
  if (Number(req.headers.get('content-length') || 0) > 4_000_000) return json({error: 'Request too large'}, 413);
  try {
    const body = await req.json() as {action?: string; templates?: {id?: number; content?: unknown}[]};
    if (body.action !== 'sync' || !Array.isArray(body.templates)) return json({error: 'Unsupported action'}, 400);
    const db = env.DB!, owner = user.userId, now = new Date().toISOString();
    const good: {name: string; category: string; useWhen: string; content: string; noteId: number | null}[] = [];
    let skipped = 0;
    for (const item of body.templates.slice(0, MAX_TEMPLATES)) {
      const content = typeof item?.content === 'string' ? item.content : '';
      const t = content.length <= MAX_CHARS ? parseTemplate(content) : null;
      if (!t) { skipped++; continue; }
      good.push({name: t.name, category: t.category, useWhen: t.useWhen.slice(0, 300), content, noteId: Number.isInteger(item.id) ? Number(item.id) : null});
    }
    if (!good.length) return json({error: 'No usable templates in that sync, so the existing copy was left alone.'}, 400);
    // The copy mirrors the source: upsert what arrived, remove what is no longer there.
    await db.batch([
      ...good.map(t => db.prepare(`INSERT INTO design_templates(id,owner,name,category,use_when,content,note_id,synced_at) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(owner,name) DO UPDATE SET category=excluded.category,use_when=excluded.use_when,content=excluded.content,note_id=excluded.note_id,synced_at=excluded.synced_at`)
        .bind(crypto.randomUUID(), owner, t.name, t.category, t.useWhen, t.content, t.noteId, now)),
      db.prepare(`DELETE FROM design_templates WHERE owner=? AND name NOT IN (${good.map(() => '?').join(',')})`).bind(owner, ...good.map(t => t.name)),
    ]);
    const total = await db.prepare('SELECT COUNT(*) AS n FROM design_templates WHERE owner=?').bind(owner).first<{n: number}>();
    return json({ok: true, synced: good.length, skipped, total: total?.n ?? good.length, syncedAt: now});
  } catch (error) { return json({error: error instanceof Error ? error.message : 'Sync failed'}, 400); }
}
