import {env} from 'cloudflare:workers';
import {parseTemplate, type Template} from './templates';

// The design templates SNOW has synced from the Master Notes RAG (table design_templates), parsed and keyed by
// name. Empty when nothing has been synced yet or the table isn't migrated, and every caller treats that as
// "no templates": projects then build exactly as they did before templates existed.
export async function loadTemplates(owner: string): Promise<Map<string, Template>> {
  const map = new Map<string, Template>();
  try {
    const rows = await env.DB!.prepare('SELECT content FROM design_templates WHERE owner=? ORDER BY name').bind(owner).all<{content: string}>();
    for (const row of rows.results) { const t = parseTemplate(row.content); if (t) map.set(t.name, t); }
  } catch { /* not migrated yet */ }
  return map;
}
