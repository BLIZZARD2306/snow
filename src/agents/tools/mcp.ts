import {env} from 'cloudflare:workers';
import {decrypt, isLocalEndpoint, localModelsAllowed} from '@/lib/integrations/vault';
import {fetchPublic} from '@/lib/integrations/net';
import type {ToolDef, ToolResult} from './tools';

// A small client for remote MCP servers (Model Context Protocol, "streamable HTTP"): initialize, list tools, call a tool.
// Servers are the user's own connections (GitHub, Supabase, anything with an https MCP endpoint and a token).
//
// Safety rules baked in here:
//  * every tool starts switched off; only tools the user allowed are ever offered to an agent
//  * a tool that can change something is held for the user's approval (pending_actions) instead of running
//  * addresses must be public https, like every other outgoing request; local servers only when local endpoints are enabled
//  * tokens are encrypted at rest, never sent back to the browser; results are untrusted data and size-limited

const PROTOCOL = '2025-06-18';
const MAX_RESULT = 12000;
const MAX_ARGS = 20000;
export const SERVER_NAME = /^[a-z][a-z0-9]{1,19}$/;

export type McpToolSetting = {name: string; description: string; schema: Record<string, unknown>; readOnly: boolean | null; enabled: boolean; approval: 'ask' | 'auto'};
export type McpServerRow = {
  id: string; owner: string; name: string; label: string; url: string; secret_header: string; secret_prefix: string; secret_cipher: string | null; secret_hint: string;
  extra_headers: string; enabled: number; tools: string; tools_synced_at: string | null; last_error: string; created_at: string; updated_at: string | null;
};

const ok = (output: string): ToolResult => ({ok: true, output});
const fail = (output: string): ToolResult => ({ok: false, output});
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding', 'mcp-session-id', 'mcp-protocol-version']);

// The tools of the known services that fit SNOW's job: agents read code, docs and data while they build. Repos,
// branches, pushes and pull requests are left out because SNOW's own Ship flow does them, and so is the rest
// (teams, labels, Copilot, edge functions). Any other MCP server keeps its full list.
const SNOW_TOOLS: Record<string, Set<string>> = {
  github: new Set(['get_file_contents', 'search_code', 'search_repositories', 'get_latest_release', 'list_commits', 'get_commit',
    'list_pull_requests', 'pull_request_read', 'list_issues', 'issue_read', 'search_issues', 'run_secret_scanning']),
  supabase: new Set(['search_docs', 'list_tables', 'list_extensions', 'list_migrations', 'execute_sql', 'get_advisors',
    'get_project_url', 'get_publishable_keys', 'generate_typescript_types']),
};
export const fitsSnow = (server: string, tool: string) => !SNOW_TOOLS[server] || SNOW_TOOLS[server].has(tool);
export const pickedBySnow = (server: string) => !!SNOW_TOOLS[server];

// SNOW's picks for a known service are always on (there is no switch for them); tools of other servers keep the user's switch.
export function parseTools(raw: string, server = ''): McpToolSetting[] {
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(t => fitsSnow(server, t?.name)).map(t => pickedBySnow(server) ? {...t, enabled: true} : t) : [];
  } catch { return []; }
}
export const parseExtraHeaders = (raw: string): Record<string, string> => {
  try {
    const data = JSON.parse(raw || '{}');
    return Object.fromEntries(Object.entries(data).filter(([k, v]) => /^[A-Za-z0-9-]{1,60}$/.test(k) && !FORBIDDEN_HEADERS.has(k.toLowerCase()) && k.toLowerCase() !== 'authorization' && typeof v === 'string' && v.length <= 200)) as Record<string, string>;
  } catch { return {}; }
};

// ---------- transport ----------
const isLocal = (url: string) => localModelsAllowed() && isLocalEndpoint(url);

async function headers(server: McpServerRow, session?: string) {
  const h: Record<string, string> = {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'SNOW-agent/1.0', ...parseExtraHeaders(server.extra_headers)};
  if (server.secret_cipher) h[server.secret_header || 'Authorization'] = `${server.secret_prefix ?? ''}${await decrypt(server.secret_cipher)}`;
  if (session) { h['Mcp-Session-Id'] = session; h['MCP-Protocol-Version'] = PROTOCOL; }
  return h;
}

async function post(server: McpServerRow, body: unknown, session?: string): Promise<Response> {
  const init = {method: 'POST', headers: await headers(server, session), body: JSON.stringify(body)};
  return isLocal(server.url) ? fetch(server.url, {...init, redirect: 'manual', signal: AbortSignal.timeout(30000)}) : fetchPublic(server.url, init, true, 30000);
}

async function readReply(response: Response, id: number): Promise<any> {
  const type = response.headers.get('content-type') || '';
  const text = (await response.text()).slice(0, 2_000_000);
  if (response.status === 401 || response.status === 403) throw Error('The server rejected the token (check that it is valid and has the permissions this service needs).');
  if (!response.ok) throw Error(`The server answered HTTP ${response.status}: ${text.replace(/\s+/g, ' ').slice(0, 240)}`);
  let messages: any[] = [];
  if (type.includes('text/event-stream')) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
      if (data) { try { messages.push(JSON.parse(data)); } catch { /* not JSON: ignore */ } }
    }
  } else {
    try { const parsed = JSON.parse(text); messages = Array.isArray(parsed) ? parsed : [parsed]; } catch { throw Error('The server did not answer in the MCP format. Check the address.'); }
  }
  const reply = messages.find(m => m && m.id === id);
  if (!reply) throw Error('The server sent no answer to the request.');
  if (reply.error) throw Error(String(reply.error.message || 'The server returned an error.').slice(0, 300));
  return reply.result;
}

// Opens a session: initialize, then the "initialized" notification. Returns the session id if the server uses one.
async function open(server: McpServerRow): Promise<string | undefined> {
  const response = await post(server, {jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: PROTOCOL, capabilities: {}, clientInfo: {name: 'snow', version: '1.0'}}});
  const session = response.headers.get('mcp-session-id') || undefined;
  await readReply(response, 1);
  const note = await post(server, {jsonrpc: '2.0', method: 'notifications/initialized'}, session);
  await note.text().catch(() => '');
  return session;
}

async function request(server: McpServerRow, method: string, params: unknown, session?: string, id = 2): Promise<any> {
  return readReply(await post(server, {jsonrpc: '2.0', id, method, params}, session), id);
}

// ---------- discovering and calling tools ----------
export type Discovered = {name: string; description: string; schema: Record<string, unknown>; readOnly: boolean | null};
export async function discoverTools(server: McpServerRow): Promise<Discovered[]> {
  const session = await open(server);
  const found: Discovered[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const result = await request(server, 'tools/list', cursor ? {cursor} : {}, session, 10 + page);
    for (const t of Array.isArray(result?.tools) ? result.tools : []) {
      if (typeof t?.name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(t.name) || !fitsSnow(server.name, t.name)) continue;
      const hint = t.annotations?.readOnlyHint;
      found.push({name: t.name, description: String(t.description || t.title || '').slice(0, 600), schema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : {type: 'object', properties: {}},
        readOnly: typeof hint === 'boolean' ? hint : null});
    }
    cursor = typeof result?.nextCursor === 'string' ? result.nextCursor : undefined;
    if (!cursor) break;
  }
  return found.slice(0, 200);
}

// Merge a fresh tool list with what the user already decided: new tools start OFF and ask-first unless the server
// itself says they only read; known tools keep their settings.
export function mergeTools(old: McpToolSetting[], found: Discovered[]): McpToolSetting[] {
  const known = new Map(old.map(t => [t.name, t]));
  return found.map(f => {
    const had = known.get(f.name);
    return {name: f.name, description: f.description, schema: f.schema, readOnly: f.readOnly, enabled: had?.enabled ?? false, approval: had?.approval ?? (f.readOnly === true ? 'auto' : 'ask')};
  });
}

export async function executeTool(server: McpServerRow, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
  try {
    if (JSON.stringify(args).length > MAX_ARGS) return fail('The inputs are too large for one call.');
    const session = await open(server);
    const result = await request(server, 'tools/call', {name: tool, arguments: args}, session, 20);
    const parts: string[] = [];
    for (const item of Array.isArray(result?.content) ? result.content : []) {
      if (item?.type === 'text' && typeof item.text === 'string') parts.push(item.text);
      else if (item?.type === 'resource' && typeof item.resource?.text === 'string') parts.push(item.resource.text);
      else if (item?.type) parts.push(`[${item.type} content not shown]`);
    }
    if (!parts.length && result?.structuredContent) parts.push(JSON.stringify(result.structuredContent, null, 2));
    const text = parts.join('\n').trim() || '(the tool returned nothing)';
    return {ok: !result?.isError, output: text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n…(truncated)` : text};
  } catch (error) { return fail(error instanceof Error ? error.message : 'The call failed.'); }
}

// ---------- servers, tool definitions for agents, and the approval hold ----------
export async function loadServers(owner: string, includeDisabled = false): Promise<McpServerRow[]> {
  try {
    const rows = await env.DB!.prepare(`SELECT * FROM mcp_servers WHERE owner=?${includeDisabled ? '' : ' AND enabled=1'} ORDER BY name`).bind(owner).all<McpServerRow>();
    return rows.results;
  } catch { return []; } // not migrated yet
}

const toolName = (server: McpServerRow, tool: string) => `${server.name}__${tool}`.slice(0, 64);

// What agents may use: only enabled tools of enabled servers.
export async function mcpToolDefs(owner: string): Promise<ToolDef[]> {
  const defs: ToolDef[] = [];
  for (const server of await loadServers(owner)) {
    for (const t of parseTools(server.tools, server.name)) {
      if (!t.enabled) continue;
      defs.push({name: toolName(server, t.name), label: `${server.label || server.name}: ${t.name}`, kind: 'builtin', params: [], schema: t.schema,
        description: `[${server.label || server.name}${t.approval === 'ask' ? ', needs the user\'s approval' : ''}] ${t.description || t.name}`.slice(0, 900),
        mcp: {serverId: server.id, tool: t.name, approval: t.approval, server: server.name}});
    }
  }
  return defs;
}

const brief = (args: Record<string, unknown>) => { const s = JSON.stringify(args); return s.length > 240 ? `${s.slice(0, 240)}…` : s; };

// Called when an agent uses an MCP tool. Read-only tools run now. Anything else is saved as a pending action
// for the user to approve in SNOW, and the agent is told so, so it does not retry or pretend it ran.
export async function runMcpTool(owner: string, def: ToolDef, args: Record<string, unknown>, requestedBy = ''): Promise<ToolResult> {
  const mcp = def.mcp!;
  const server = (await loadServers(owner)).find(s => s.id === mcp.serverId);
  const setting = server ? parseTools(server.tools, server.name).find(t => t.name === mcp.tool) : undefined;
  if (!server || !setting?.enabled) return fail('This tool is switched off or no longer connected.');
  if (setting.approval === 'ask') {
    const id = crypto.randomUUID();
    await env.DB!.prepare('INSERT INTO pending_actions(id,owner,server_id,tool,args,summary,requested_by,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .bind(id, owner, server.id, setting.name, JSON.stringify(args).slice(0, MAX_ARGS), `${server.label || server.name}: ${setting.name} ${brief(args)}`.slice(0, 400), requestedBy.slice(0, 80), 'pending', new Date().toISOString()).run();
    return ok(`NOT RUN YET: "${setting.name}" changes something outside SNOW, so it was held for the user's approval (request ${id.slice(0, 8)}). The user approves it in SNOW → Tools. Do not call it again and do not say it was done; carry on with the rest of your task and mention that it is waiting for approval.`);
  }
  return executeTool(server, setting.name, args);
}
