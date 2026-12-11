import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';

// Lessons employees learned from their own mistakes (see agents/core/lessons.ts). The user can read
// them on the Team page and delete one that is wrong, since the Manager can learn the wrong thing too.
export const dynamic = 'force-dynamic';
const result = (body: unknown, status = 200) => Response.json(body, {status});

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return result({error: 'Sign in required'}, 401);
  try {
    const rows = await env.DB!.prepare('SELECT id,role,lesson,source,project_id,created_at FROM lessons WHERE owner=? ORDER BY created_at DESC LIMIT 300').bind(user.userId).all();
    return result({lessons: rows.results});
  } catch { return result({lessons: []}); } // not migrated yet
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return result({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return result({error: 'Invalid origin'}, 403);
  const body = await req.json().catch(() => ({})) as {action?: string; id?: string};
  if (body.action !== 'delete' || !body.id) return result({error: 'Unsupported lesson action'}, 400);
  const deleted = await env.DB!.prepare('DELETE FROM lessons WHERE id=? AND owner=?').bind(body.id, user.userId).run();
  return deleted.meta.changes ? result({ok: true}) : result({error: 'Lesson not found'}, 404);
}
