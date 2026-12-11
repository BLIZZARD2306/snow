import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';

export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) => Response.json(value, {status});

// A project's deliverables.
//   ?project=ID            → list (path, size, who made it, when)
//   ?project=ID&path=P     → one file with content
//   ?project=ID&all=1      → every file with content (for zip download and preview)
export async function GET(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  const url = new URL(req.url);
  const projectId = url.searchParams.get('project') || '';
  const db = env.DB!;
  const project = await db.prepare('SELECT id FROM projects WHERE id=? AND owner=?').bind(projectId, user.userId).first();
  if (!project) return json({error: 'Project not found'}, 404);

  const path = url.searchParams.get('path');
  if (path) {
    const file = await db.prepare('SELECT path,content,role,instance_id,updated_at FROM project_files WHERE owner=? AND project_id=? AND path=?').bind(user.userId, projectId, path).first();
    return file ? json({file}) : json({error: 'File not found'}, 404);
  }
  const all = url.searchParams.get('all') === '1';
  const rows = await db.prepare(`SELECT path,${all ? 'content,' : ''}length(content) AS size,role,instance_id,created_at,updated_at FROM project_files WHERE owner=? AND project_id=? ORDER BY path`).bind(user.userId, projectId).all();
  return json({files: rows.results});
}
