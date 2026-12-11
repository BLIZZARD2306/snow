import {env} from 'cloudflare:workers';

// Lessons: what an employee learned from its own mistakes. Stored beside the
// nametags (SNOW's database), never in the RAG. The newest few are added to
// that role's instructions on every run, so the same mistake gets less likely.

const KEEP_PER_ROLE = 30;
const SHOWN_PER_RUN = 6;

export type Lesson = {id: string; role: string; lesson: string; source: string; project_id: string; created_at: string};

export async function lessonsFor(owner: string, role: string, limit = SHOWN_PER_RUN): Promise<string[]> {
  try {
    const rows = await env.DB!.prepare('SELECT lesson FROM lessons WHERE owner=? AND lower(role)=lower(?) ORDER BY created_at DESC LIMIT ?').bind(owner, role, limit).all<{lesson: string}>();
    return rows.results.map(r => r.lesson);
  } catch { return []; } // table not migrated yet: run without lessons
}

export const lessonsBlock = (lessons: string[]) => lessons.length
  ? `\nLessons from your own past mistakes in this factory (avoid repeating them):\n${lessons.map(l => `- ${l}`).join('\n')}\n`
  : '';

export async function addLesson(owner: string, role: string, lesson: string, source: string, projectId = '') {
  const text = lesson.replace(/\s+/g, ' ').trim().slice(0, 400);
  if (text.length < 12) return;
  try {
    const db = env.DB!;
    const same = await db.prepare('SELECT id FROM lessons WHERE owner=? AND lower(role)=lower(?) AND lower(lesson)=lower(?)').bind(owner, role, text).first();
    if (same) return;
    await db.prepare('INSERT INTO lessons(id,owner,role,lesson,source,project_id,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), owner, role, text, source.slice(0, 200), projectId, new Date().toISOString()).run();
    await db.prepare('DELETE FROM lessons WHERE owner=? AND lower(role)=lower(?) AND id NOT IN (SELECT id FROM lessons WHERE owner=? AND lower(role)=lower(?) ORDER BY created_at DESC LIMIT ?)')
      .bind(owner, role, owner, role, KEEP_PER_ROLE).run();
  } catch (error) { console.error('Could not save lesson', error); }
}
