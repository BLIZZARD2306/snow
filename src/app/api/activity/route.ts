import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';

// A project's Activity log: everything that happened to it, newest first, merged from the tables that already record
// it: the user's commands and block results (project_events), agent reports, files written, messages between agents,
// and pushes or deploys (deployments). Read-only.
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => Response.json(body, {status});
type Entry = {at: string; kind: 'you' | 'agent' | 'file' | 'message' | 'ship'; actor: string; text: string; detail?: string; status?: string; url?: string};
const LIMIT = 300;

const SHIP_TEXT: Record<string, string> = {github: 'Pushed to GitHub', vercel: 'Deployed to Vercel', link: 'Linked GitHub and Vercel'};

async function safe<T>(work: Promise<{results: T[]}>): Promise<T[]> { try { return (await work).results; } catch { return []; } } // a table not migrated yet

export async function GET(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  const db = env.DB!, owner = user.userId, project = new URL(req.url).searchParams.get('project') || '';
  const p = await db.prepare('SELECT id,created_at,title FROM projects WHERE id=? AND owner=?').bind(project, owner).first<{id: string; created_at: string; title: string}>();
  if (!p) return json({error: 'Project not found'}, 404);
  const q = (sql: string) => db.prepare(sql).bind(owner, project);

  const [events, reports, files, messages, ships] = await Promise.all([
    safe(q(`SELECT kind,actor,summary,created_at FROM project_events WHERE owner=? AND project_id=? ORDER BY created_at DESC LIMIT ${LIMIT}`).all<any>()),
    safe(q(`SELECT instance_id,category,summary,status,created_at FROM reports WHERE owner=? AND project_id=? ORDER BY created_at DESC LIMIT ${LIMIT}`).all<any>()),
    safe(q(`SELECT path,role,instance_id,created_at,updated_at FROM project_files WHERE owner=? AND project_id=? ORDER BY updated_at DESC LIMIT ${LIMIT}`).all<any>()),
    safe(q(`SELECT sender,recipient,content,created_at FROM agent_messages WHERE owner=? AND project_id=? ORDER BY created_at DESC LIMIT ${LIMIT}`).all<any>()),
    safe(q(`SELECT target,ref,url,status,detail,requested_by,created_at FROM deployments WHERE owner=? AND project_id=? ORDER BY created_at DESC LIMIT ${LIMIT}`).all<any>()),
  ]);

  const entries: Entry[] = [
    {at: p.created_at, kind: 'you', actor: 'you', text: 'Created the project'},
    ...events.map(e => ({at: e.created_at, kind: e.actor === 'you' ? 'you' as const : 'agent' as const, actor: e.actor, text: e.summary})),
    ...reports.map(r => ({at: r.created_at, kind: 'agent' as const, actor: r.category || r.instance_id, text: `Reported: ${String(r.summary || '').slice(0, 200)}`, status: r.status})),
    ...files.map(f => ({at: f.updated_at || f.created_at, kind: 'file' as const, actor: f.role || f.instance_id, text: `${f.updated_at && f.updated_at !== f.created_at ? 'Updated' : 'Wrote'} ${f.path}`})),
    ...messages.map(m => ({at: m.created_at, kind: 'message' as const, actor: m.sender, text: `To ${m.recipient}: ${String(m.content || '').replace(/\s+/g, ' ').slice(0, 180)}`})),
    ...ships.map(s => ({at: s.created_at, kind: 'ship' as const, actor: s.requested_by || 'you',
      text: s.target === 'link' && !s.ref ? 'Unlinked GitHub and Vercel' : s.status === 'done' ? `${SHIP_TEXT[s.target] || s.target}${s.ref ? ` · ${s.ref}` : ''}` : `${SHIP_TEXT[s.target] || s.target} failed`,
      detail: s.detail, status: s.status, url: s.status === 'done' ? s.url : ''})),
  ];
  entries.sort((a, b) => b.at.localeCompare(a.at));
  return json({entries: entries.slice(0, LIMIT)});
}
