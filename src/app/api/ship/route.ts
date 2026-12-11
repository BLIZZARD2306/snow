import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {deployToVercel, linkVercelToGithub, makeVercelPublic, unlinkVercelFromGithub, pushToGithub, renameGithub, setVercelAddress, shipFirst, shipHistory, siteLive} from '@/lib/integrations/ship';

// Push a project to GitHub or deploy it to Vercel, rename the repo or change the site's address. Only the signed-in
// user's own button press reaches this route, and that press is the approval; agents cannot call it.
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => Response.json(body, {status});

export async function GET(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  const params = new URL(req.url).searchParams, project = params.get('project') || '';
  try {
    const [history, live] = await Promise.all([shipHistory(user.userId, project), params.get('live') ? siteLive(user.userId, project) : Promise.resolve(null)]);
    return json({history, live});
  } catch { return json({history: [], live: null}); } // not migrated yet
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({error: 'Invalid origin'}, 403);
  try {
    const b: any = await req.json();
    const projectId = String(b.project || '');
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : undefined;
    if (b.action === 'ship') return json(await shipFirst(user.userId, projectId, {name, private: b.private !== false}));
    if (b.action === 'github') return json(await pushToGithub(user.userId, projectId, {name, private: b.private !== false}));
    if (b.action === 'vercel') return json(await deployToVercel(user.userId, projectId, {name}));
    if (b.action === 'rename-github') return json({ok: true, ...await renameGithub(user.userId, projectId, name || '')});
    if (b.action === 'vercel-address') return json({ok: true, ...await setVercelAddress(user.userId, projectId, name || '')});
    if (b.action === 'vercel-public') return json({ok: true, ...await makeVercelPublic(user.userId, projectId)});
    if (b.action === 'link') return json({ok: true, ...await linkVercelToGithub(user.userId, projectId)});
    if (b.action === 'unlink') return json({ok: true, ...await unlinkVercelFromGithub(user.userId, projectId)});
    return json({error: 'Unsupported action'}, 400);
  } catch (error) { return json({error: error instanceof Error ? error.message : 'Request failed'}, 400); }
}
