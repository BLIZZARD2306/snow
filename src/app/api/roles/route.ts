import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {DEFAULT_ROLES} from '@/agents/nametags/defaults';

export const dynamic = 'force-dynamic';
type RoleRequest = {action?: 'save' | 'delete'; id?: string; name?: string; description?: string; tools?: unknown};
const TOOL_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const result = (body: unknown, status = 200) => Response.json(body, {status});

// shortcut: "new user" means no roles, chats or projects yet, so deleting every role before the first chat brings the defaults back; add a per-user flag if that matters.
async function seedDefaultRoles(owner: string) {
  const db = env.DB!;
  const used = await db.prepare('SELECT (SELECT count(*) FROM roles WHERE owner=?) + (SELECT count(*) FROM conversations WHERE owner=?) + (SELECT count(*) FROM projects WHERE owner=?) AS n').bind(owner, owner, owner).first<{n: number}>();
  if (used?.n) return;
  const now = new Date().toISOString();
  // NOT EXISTS keeps two first visits at the same moment from adding each role twice.
  await db.batch(DEFAULT_ROLES.map(r => db.prepare('INSERT INTO roles(id,owner,name,description,tools,created_at) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM roles WHERE owner=? AND lower(name)=lower(?))')
    .bind(crypto.randomUUID(), owner, r.name, r.description, JSON.stringify(r.tools), now, owner, r.name)));
}

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return result({error: 'Sign in required'}, 401);
  await seedDefaultRoles(user.userId);
  const rows = await env.DB!.prepare('SELECT id,name,description,tools,created_at FROM roles WHERE owner=? ORDER BY name').bind(user.userId).all<{tools: string}>();
  return result({roles: rows.results.map(row => { let tools: string[] = []; try { tools = JSON.parse(row.tools || '[]'); } catch { /* keep empty */ } return {...row, tools}; })});
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return result({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return result({error: 'Invalid origin'}, 403);
  let body: RoleRequest;
  try { body = await req.json() as RoleRequest; } catch { return result({error: 'Invalid role data'}, 400); }
  const db = env.DB!;
  const id = String(body.id || '');
  if (body.action === 'delete') {
    if (!id) return result({error: 'Choose a role to delete.'}, 400);
    const deleted = await db.prepare('DELETE FROM roles WHERE id=? AND owner=?').bind(id, user.userId).run();
    return deleted.meta.changes ? result({ok: true}) : result({error: 'Role not found'}, 404);
  }
  const name = String(body.name || '').trim();
  const description = String(body.description || '');
  if (name.length > 80 || !/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u.test(name)) return result({error: 'Enter a role name of up to 80 characters.'}, 400);
  if (description.length > 100000) return result({error: 'Agent instructions must be under 100,000 characters.'}, 400);
  if (!description.trim()) return result({error: 'Write or import the agent instructions before saving.'}, 400);
  if (id) {
    const existing = await db.prepare('SELECT id FROM roles WHERE id=? AND owner=?').bind(id, user.userId).first();
    if (!existing) return result({error: 'Role not found'}, 404);
  }
  const duplicate = await db.prepare('SELECT id FROM roles WHERE owner=? AND lower(name)=lower(?)').bind(user.userId, name).first<{id: string}>();
  if (duplicate && duplicate.id !== id) return result({error: 'This role already exists.'}, 409);
  // Abilities: the tool names this role may call (unknown names are dropped when the agent runs).
  const tools = JSON.stringify([...new Set(Array.isArray(body.tools) ? body.tools.map(String).filter(t => TOOL_NAME.test(t)) : [])].slice(0, 30));
  const savedId = id || crypto.randomUUID();
  if (id) await db.prepare('UPDATE roles SET name=?,description=?,tools=? WHERE id=? AND owner=?').bind(name, description, tools, id, user.userId).run();
  else await db.prepare('INSERT INTO roles(id,owner,name,description,tools,created_at) VALUES(?,?,?,?,?,?)').bind(savedId, user.userId, name, description, tools, new Date().toISOString()).run();
  return result({ok: true, id: savedId});
}
