import {env} from 'cloudflare:workers';
import {decrypt} from '@/lib/integrations/vault';
import {TASK_TOOL_NAMES, runTaskTool} from './task-tools';
import {fetchPublic, publicUrl} from '@/lib/integrations/net';
import {mcpToolDefs, runMcpTool} from './mcp';
export {publicUrl}; // still importable from here

// Tools ("abilities") an agent may call. Built-ins live here; custom tools are
// the user's own HTTPS endpoints stored in the `tools` table. A nametag lists
// which tools its role may use (roles.tools). The Manager runs every call on
// the server; models only ask for them.

export type ToolParam = {name: string; type: 'string' | 'number' | 'boolean'; description: string; required: boolean};
// `schema` and `mcp` are set for tools that come from a connected MCP server: the server's own input schema is
// passed to the model as it is, and the call goes through agents/tools/mcp.ts (which holds anything risky for approval).
export type ToolDef = {name: string; label: string; description: string; params: ToolParam[]; kind: 'builtin' | 'custom'; id?: string;
  schema?: Record<string, unknown>; mcp?: {serverId: string; tool: string; approval: 'ask' | 'auto'; server: string}};
export type ToolResult = {ok: boolean; output: string};
type CustomRow = {id: string; name: string; description: string; url: string; method: string; params: string; secret_header: string; secret_cipher: string | null; enabled: number};

export const TOOL_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const MAX_OUTPUT = 12000;

// ---------- Built-in tools ----------
export const BUILTIN_TOOLS: ToolDef[] = [
  {name: 'web_fetch', label: 'Web fetch', kind: 'builtin', description: 'Read a public web page and return its title and text. Use for docs, references and facts that may be newer than your training.',
    params: [{name: 'url', type: 'string', description: 'Full http(s) address of a public page', required: true}]},
];


const clip = (text: string) => text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n…(truncated)` : text;
const ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
function htmlToText(html: string) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() || '';
  const text = html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e: string) => e[0] === '#' ? String.fromCodePoint(parseInt(e.slice(e[1] === 'x' ? 2 : 1), e[1] === 'x' ? 16 : 10)) : ENTITIES[e.toLowerCase()] ?? m)
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
  return {title, text};
}

async function webFetch(args: Record<string, unknown>): Promise<ToolResult> {
  const response = await fetchPublic(String(args.url || ''), {headers: {'User-Agent': 'SNOW-agent/1.0 (+web_fetch tool)', Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5'}});
  if (!response.ok) return {ok: false, output: `The page returned HTTP ${response.status}.`};
  const type = response.headers.get('content-type') || '';
  if (!/text|json|xml/.test(type)) return {ok: false, output: `Unsupported content type: ${type || 'unknown'}.`};
  const body = (await response.text()).slice(0, 400000);
  if (!/html/.test(type)) return {ok: true, output: clip(body)};
  const {title, text} = htmlToText(body);
  return {ok: true, output: clip(`${title ? `Title: ${title}\n\n` : ''}${text}`)};
}

// ---------- Custom tools ----------
function parseParams(raw: string): ToolParam[] {
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list : []; } catch { return []; }
}
const toDef = (row: CustomRow): ToolDef => ({name: row.name, label: row.name, description: row.description, params: parseParams(row.params), kind: 'custom', id: row.id});

// Keep only declared arguments, with the declared types.
function cleanArgs(def: ToolDef, args: Record<string, unknown>) {
  const clean: Record<string, string | number | boolean> = {};
  for (const p of def.params) {
    const value = args[p.name];
    if (value === undefined || value === null || value === '') { if (p.required) throw Error(`Missing required input "${p.name}".`); continue; }
    if (p.type === 'number') { const n = Number(value); if (!Number.isFinite(n)) throw Error(`"${p.name}" must be a number.`); clean[p.name] = n; }
    else if (p.type === 'boolean') clean[p.name] = value === true || value === 'true';
    else clean[p.name] = String(value).slice(0, 4000);
  }
  return clean;
}

async function runCustom(row: CustomRow, args: Record<string, string | number | boolean>): Promise<ToolResult> {
  const headers: Record<string, string> = {Accept: 'application/json, text/plain;q=0.9, */*;q=0.5', 'User-Agent': 'SNOW-agent/1.0'};
  if (row.secret_header && row.secret_cipher) headers[row.secret_header] = await decrypt(row.secret_cipher);
  let target = row.url, body: string | undefined;
  if (row.method === 'GET') { const url = new URL(row.url); for (const [k, v] of Object.entries(args)) url.searchParams.set(k, String(v)); target = url.toString(); }
  else { headers['Content-Type'] = 'application/json'; body = JSON.stringify(args); }
  const response = await fetchPublic(target, {method: row.method, headers, body}, true);
  const text = (await response.text()).slice(0, 200000);
  let output = text;
  try { output = JSON.stringify(JSON.parse(text), null, 2); } catch { /* plain text */ }
  return {ok: response.ok, output: clip(response.ok ? output : `HTTP ${response.status}: ${output}`)};
}

// ---------- Loading and running ----------
export async function customTools(owner: string, includeDisabled = false): Promise<CustomRow[]> {
  const rows = await env.DB!.prepare(`SELECT id,name,description,url,method,params,secret_header,secret_cipher,enabled FROM tools WHERE owner=?${includeDisabled ? '' : ' AND enabled=1'} ORDER BY name`).bind(owner).all<CustomRow>();
  return rows.results;
}

// The tools a role may use, from its nametag's abilities list.
export async function toolsForRole(owner: string, role: string): Promise<ToolDef[]> {
  const row = await env.DB!.prepare('SELECT tools FROM roles WHERE owner=? AND lower(name)=lower(?)').bind(owner, role).first<{tools: string}>();
  let names: string[] = [];
  try { names = JSON.parse(row?.tools || '[]'); } catch { names = []; }
  if (!names.length) return [];
  const custom = (await customTools(owner)).map(toDef);
  return [...BUILTIN_TOOLS, ...custom, ...await mcpToolDefs(owner)].filter(def => names.includes(def.name));
}

// The server's own JSON schema, cleaned up so any model accepts it (an object with properties; no $schema key).
function schemaFor(schema: Record<string, unknown>) {
  const {$schema: _drop, ...rest} = schema as Record<string, unknown>;
  return {...rest, type: 'object', properties: rest.properties && typeof rest.properties === 'object' ? rest.properties : {}};
}

export function openAiTool(def: ToolDef) {
  if (def.schema) return {type: 'function', function: {name: def.name, description: def.description, parameters: schemaFor(def.schema)}};
  return {type: 'function', function: {name: def.name, description: def.description, parameters: {
    type: 'object',
    properties: Object.fromEntries(def.params.map(p => [p.name, {type: p.type, description: p.description}])),
    required: def.params.filter(p => p.required).map(p => p.name),
  }}};
}

export async function runTool(owner: string, def: ToolDef, rawArgs: Record<string, unknown>): Promise<ToolResult> {
  try {
    // MCP tools carry the server's own schema, so their arguments pass through as given (size-limited in agents/tools/mcp.ts).
    if (def.mcp) return await runMcpTool(owner, def, rawArgs && typeof rawArgs === 'object' ? rawArgs : {});
    const args = cleanArgs(def, rawArgs || {});
    if (def.name === 'web_fetch') return await webFetch(args);
    if (TASK_TOOL_NAMES.has(def.name)) return await runTaskTool(owner, def.name, args);
    const row = def.id ? (await customTools(owner)).find(r => r.id === def.id) : undefined;
    if (!row) return {ok: false, output: 'This tool is no longer available.'};
    return await runCustom(row, args);
  } catch (error) {
    return {ok: false, output: error instanceof Error ? error.message : 'The tool failed.'};
  }
}
