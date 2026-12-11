import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {encrypt, isLocalEndpoint, localModelsAllowed} from '@/lib/integrations/vault';
import {publicUrl} from '@/lib/integrations/net';
import {discoverTools, executeTool, loadServers, mergeTools, parseExtraHeaders, parseTools, pickedBySnow, SERVER_NAME, type McpServerRow} from '@/agents/tools/mcp';

// Connected services (MCP servers) and the actions agents have asked to run. Secrets are encrypted on the way in and
// never sent back: the browser only learns that a token exists and its last four characters.
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => Response.json(body, {status});
const HEADER_NAME = /^[A-Za-z0-9-]{1,60}$/;

const view = (s: McpServerRow) => ({
  id: s.id, name: s.name, label: s.label, url: s.url, hasToken: !!s.secret_cipher, tokenHint: s.secret_hint, header: s.secret_header, prefix: s.secret_prefix,
  extraHeaders: Object.keys(parseExtraHeaders(s.extra_headers)), enabled: !!s.enabled, picked: pickedBySnow(s.name), lastError: s.last_error, syncedAt: s.tools_synced_at,
  tools: parseTools(s.tools, s.name).map(t => ({name: t.name, description: t.description, readOnly: t.readOnly, enabled: t.enabled, approval: t.approval})),
});

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  try {
    const servers = (await loadServers(user.userId, true)).map(view);
    const rows = await env.DB!.prepare('SELECT id,server_id,tool,args,summary,requested_by,status,result,created_at,decided_at FROM pending_actions WHERE owner=? ORDER BY created_at DESC LIMIT 40').bind(user.userId).all<any>();
    const actions = rows.results.map(a => ({...a, args: String(a.args).slice(0, 1500), result: String(a.result).slice(0, 1500)}));
    return json({servers, actions, pending: actions.filter(a => a.status === 'pending').length, localAllowed: localModelsAllowed()});
  } catch { return json({servers: [], actions: [], pending: 0, localAllowed: false}); } // not migrated yet
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({error: 'Invalid origin'}, 403);
  const db = env.DB!, owner = user.userId;
  try {
    const b: any = await req.json();
    const load = async (id: unknown) => (await loadServers(owner, true)).find(s => s.id === id);

    if (b.action === 'save') {
      const old = b.id ? await load(b.id) : undefined;
      if (b.id && !old) return json({error: 'Service not found'}, 404);
      const name = String(b.name || '').trim().toLowerCase();
      if (!SERVER_NAME.test(name)) throw Error('The short name uses 2 to 20 lowercase letters and numbers, starting with a letter (for example github). It becomes part of each tool name.');
      const taken = (await loadServers(owner, true)).find(s => s.name === name && s.id !== old?.id);
      if (taken) throw Error('You already have a service with that short name.');
      const url = String(b.url || '').trim();
      if (!(localModelsAllowed() && isLocalEndpoint(url))) publicUrl(url, true); // public https only, like every other outgoing request
      const header = String(b.secretHeader || 'Authorization').trim();
      if (!HEADER_NAME.test(header)) throw Error('Enter a header name such as Authorization.');
      const prefix = typeof b.secretPrefix === 'string' ? b.secretPrefix.slice(0, 20) : 'Bearer ';
      const token = typeof b.token === 'string' ? b.token.trim() : '';
      if (token.length > 4096) throw Error('The token is too long.');
      const cipher = token ? await encrypt(token) : old?.secret_cipher ?? null;
      const hint = token ? token.slice(-4) : old?.secret_hint ?? '';
      const extra: Record<string, string> = {};
      for (const [k, v] of Object.entries(b.extraHeaders && typeof b.extraHeaders === 'object' ? b.extraHeaders : {}).slice(0, 8)) {
        if (!HEADER_NAME.test(k) || typeof v !== 'string' || v.length > 200) throw Error(`Extra header "${k}" is not valid.`);
        extra[k] = v;
      }
      const clean = parseExtraHeaders(JSON.stringify(extra));
      const now = new Date().toISOString(), id = old?.id || crypto.randomUUID();
      await db.prepare(`INSERT INTO mcp_servers(id,owner,name,label,url,secret_header,secret_prefix,secret_cipher,secret_hint,extra_headers,enabled,tools,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,label=excluded.label,url=excluded.url,secret_header=excluded.secret_header,secret_prefix=excluded.secret_prefix,secret_cipher=excluded.secret_cipher,secret_hint=excluded.secret_hint,extra_headers=excluded.extra_headers,updated_at=excluded.updated_at`)
        .bind(id, owner, name, String(b.label || '').trim().slice(0, 40), url, header, prefix, cipher, hint, JSON.stringify(clean), 1, '[]', now, old ? now : null).run();
      return json({ok: true, id});
    }

    if (b.action === 'connect') {
      const server = await load(b.id);
      if (!server) return json({error: 'Service not found'}, 404);
      try {
        const found = await discoverTools(server);
        const merged = mergeTools(parseTools(server.tools, server.name), found);
        await db.prepare("UPDATE mcp_servers SET tools=?,tools_synced_at=?,last_error='' WHERE id=? AND owner=?").bind(JSON.stringify(merged), new Date().toISOString(), server.id, owner).run();
        return json({ok: true, tools: merged.length, readOnly: merged.filter(t => t.readOnly === true).length});
      } catch (error) {
        const message = (error instanceof Error ? error.message : 'Could not connect').slice(0, 300);
        await db.prepare('UPDATE mcp_servers SET last_error=? WHERE id=? AND owner=?').bind(message, server.id, owner).run();
        return json({error: message}, 400);
      }
    }

    if (b.action === 'tool') {
      const server = await load(b.id);
      if (!server) return json({error: 'Service not found'}, 404);
      const tools = parseTools(server.tools, server.name);
      const t = tools.find(x => x.name === b.tool);
      if (!t) return json({error: 'Tool not found'}, 404);
      if (typeof b.enabled === 'boolean') t.enabled = b.enabled;
      if (b.approval === 'ask' || b.approval === 'auto') t.approval = b.approval;
      await db.prepare('UPDATE mcp_servers SET tools=? WHERE id=? AND owner=?').bind(JSON.stringify(tools), server.id, owner).run();
      return json({ok: true});
    }

    if (b.action === 'toggle') {
      await db.prepare('UPDATE mcp_servers SET enabled=? WHERE id=? AND owner=?').bind(b.enabled === false ? 0 : 1, b.id, owner).run();
      return json({ok: true});
    }

    if (b.action === 'delete') {
      const server = await load(b.id);
      if (!server) return json({ok: true});
      // Take its tools off every nametag, so no role keeps a tool that no longer exists.
      const roles = await db.prepare('SELECT id,tools FROM roles WHERE owner=?').bind(owner).all<{id: string; tools: string}>();
      for (const role of roles.results) {
        let list: string[] = []; try { list = JSON.parse(role.tools || '[]'); } catch { /* skip */ }
        const kept = list.filter(t => !t.startsWith(`${server.name}__`));
        if (kept.length !== list.length) await db.prepare('UPDATE roles SET tools=? WHERE id=?').bind(JSON.stringify(kept), role.id).run();
      }
      await db.batch([db.prepare("DELETE FROM pending_actions WHERE owner=? AND server_id=? AND status='pending'").bind(owner, server.id), db.prepare('DELETE FROM mcp_servers WHERE id=? AND owner=?').bind(server.id, owner)]);
      return json({ok: true});
    }

    // The user's decision on an action an agent asked for. Approving runs it now, with the user's own token.
    if (b.action === 'approve' || b.action === 'reject') {
      const action = await db.prepare("SELECT * FROM pending_actions WHERE id=? AND owner=? AND status='pending'").bind(b.id, owner).first<any>();
      if (!action) return json({error: 'That request was already decided or no longer exists.'}, 404);
      const now = new Date().toISOString();
      if (b.action === 'reject') { await db.prepare("UPDATE pending_actions SET status='rejected',decided_at=? WHERE id=?").bind(now, action.id).run(); return json({ok: true}); }
      const server = await load(action.server_id);
      if (!server) { await db.prepare("UPDATE pending_actions SET status='failed',result=?,decided_at=? WHERE id=?").bind('The service was removed.', now, action.id).run(); return json({error: 'The service was removed.'}, 404); }
      let args: Record<string, unknown> = {}; try { args = JSON.parse(action.args); } catch { /* run with no inputs */ }
      const result = await executeTool(server, action.tool, args);
      await db.prepare('UPDATE pending_actions SET status=?,result=?,decided_at=? WHERE id=?').bind(result.ok ? 'done' : 'failed', result.output.slice(0, 12000), now, action.id).run();
      return json({ok: true, ran: result.ok, output: result.output.slice(0, 1500)});
    }

    return json({error: 'Unsupported action'}, 400);
  } catch (error) { return json({error: error instanceof Error ? error.message : 'Request failed'}, 400); }
}
