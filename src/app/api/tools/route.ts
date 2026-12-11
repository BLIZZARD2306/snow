import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {encrypt} from '@/lib/integrations/vault';
import {mcpToolDefs} from '@/agents/tools/mcp';
import {BUILTIN_TOOLS, customTools, publicUrl, runTool, TOOL_NAME, type ToolDef, type ToolParam} from '@/agents/tools/tools';

export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) => Response.json(value, {status});
const PARAM_NAME = /^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,60}$/;

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  const rows = await env.DB!.prepare('SELECT id,name,description,url,method,params,secret_header,secret_hint,enabled,created_at,updated_at FROM tools WHERE owner=? ORDER BY name').bind(user.userId).all<{params: string}>();
  const custom = rows.results.map(row => { let params: ToolParam[] = []; try { params = JSON.parse(row.params); } catch { /* keep empty */ } return {...row, params}; });
  // Tools from connected services (only the ones the user switched on), so they can be given to roles under Abilities.
  const mcp = (await mcpToolDefs(user.userId)).map(t => ({name: t.name, label: t.label, description: t.description}));
  return json({builtin: BUILTIN_TOOLS, custom, mcp});
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({error: 'Invalid origin'}, 403);
  const db = env.DB!;
  try {
    const body: any = await req.json();

    if (body.action === 'delete') {
      await db.prepare('DELETE FROM tools WHERE id=? AND owner=?').bind(body.id, user.userId).run();
      return json({ok: true});
    }

    // Run a tool directly with sample inputs (no model involved, no tokens).
    if (body.action === 'test') {
      let def: ToolDef | undefined = BUILTIN_TOOLS.find(t => t.name === body.name) || (await mcpToolDefs(user.userId)).find(t => t.name === body.name);
      if (!def) {
        const row = (await customTools(user.userId, true)).find(r => r.id === body.id || r.name === body.name);
        if (row) { let params: ToolParam[] = []; try { params = JSON.parse(row.params); } catch { /* keep empty */ } def = {name: row.name, label: row.name, description: row.description, params, kind: 'custom', id: row.id}; }
      }
      if (!def) return json({error: 'Tool not found'}, 404);
      const started = Date.now();
      const result = await runTool(user.userId, def, body.args && typeof body.args === 'object' ? body.args : {});
      return json({ok: true, result, ms: Date.now() - started});
    }

    // Save (create or edit) a custom tool.
    const id = body.id || crypto.randomUUID();
    const old: any = body.id ? await db.prepare('SELECT * FROM tools WHERE id=? AND owner=?').bind(id, user.userId).first() : null;
    if (body.id && !old) return json({error: 'Tool not found'}, 404);
    const name = String(body.name || '').trim();
    if (!TOOL_NAME.test(name)) throw Error('Tool names use lowercase letters, numbers and underscores, starting with a letter (e.g. lookup_order).');
    if (BUILTIN_TOOLS.some(t => t.name === name)) throw Error('That name belongs to a built-in tool.');
    const clash = await db.prepare('SELECT id FROM tools WHERE owner=? AND name=?').bind(user.userId, name).first<{id: string}>();
    if (clash && clash.id !== id) throw Error('You already have a tool with this name.');
    const description = String(body.description || '').trim().slice(0, 1000);
    if (description.length < 10) throw Error('Describe what the tool does so agents know when to use it.');
    const url = publicUrl(String(body.url || ''), true).toString();
    const method = body.method === 'GET' ? 'GET' : 'POST';
    const params: ToolParam[] = (Array.isArray(body.params) ? body.params : []).slice(0, 12).map((p: any) => ({
      name: String(p.name || '').trim(), type: ['number', 'boolean'].includes(p.type) ? p.type : 'string',
      description: String(p.description || '').trim().slice(0, 300), required: !!p.required,
    }));
    for (const p of params) if (!PARAM_NAME.test(p.name)) throw Error(`Input name "${p.name}" must use letters, numbers and underscores.`);
    if (new Set(params.map(p => p.name)).size !== params.length) throw Error('Each input needs a different name.');
    const secretHeader = String(body.secretHeader || '').trim();
    if (secretHeader && !HEADER_NAME.test(secretHeader)) throw Error('Enter a header name such as Authorization or X-Api-Key.');
    const secret = typeof body.secret === 'string' ? body.secret.trim() : '';
    if (secret.length > 4096) throw Error('The secret is too long.');
    // Secrets are encrypted like API keys and never sent back; blank keeps the saved one.
    const cipher = !secretHeader ? null : secret ? await encrypt(secret) : old?.secret_cipher ?? null;
    const hint = !secretHeader ? '' : secret ? secret.slice(-4) : old?.secret_hint ?? '';
    if (secretHeader && !cipher) throw Error('Enter the secret value for that header.');
    const now = new Date().toISOString();
    await db.prepare(`INSERT INTO tools(id,owner,name,description,url,method,params,secret_header,secret_cipher,secret_hint,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,url=excluded.url,method=excluded.method,params=excluded.params,secret_header=excluded.secret_header,secret_cipher=excluded.secret_cipher,secret_hint=excluded.secret_hint,enabled=excluded.enabled,updated_at=excluded.updated_at`)
      .bind(id, user.userId, name, description, url, method, JSON.stringify(params), secretHeader, cipher, hint, body.enabled === false ? 0 : 1, now, old ? now : null).run();
    // Renaming a tool keeps it assigned on every nametag that had it.
    if (old && old.name !== name) {
      const roles = await db.prepare('SELECT id,tools FROM roles WHERE owner=?').bind(user.userId).all<{id: string; tools: string}>();
      for (const role of roles.results) {
        let list: string[] = []; try { list = JSON.parse(role.tools || '[]'); } catch { /* skip */ }
        if (list.includes(old.name)) await db.prepare('UPDATE roles SET tools=? WHERE id=?').bind(JSON.stringify(list.map(t => t === old.name ? name : t)), role.id).run();
      }
    }
    return json({ok: true, id});
  } catch (error) { return json({error: error instanceof Error ? error.message : 'Could not save tool'}, 400); }
}
