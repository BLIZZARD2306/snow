// Multiple-choice questions SNOW asks before planning, the way Claude asks in chat: each question has short options,
// one marked recommended, an "Other" answer for anything not listed, and a "go with your recommendations" shortcut.
// They travel inside the assistant message as a ```snow-questions fence, so the chat stores them like any message
// and the browser shows them as a card. The user's answer comes back as a normal message starting "My answers:".
//
// A kit can carry its own questions (## Questions), so SNOW asks them without a model call:
//   ? name | Store name | What is the store called? It goes on the receipt and the header. [text]
//   ? payments | Payments | Which payments does the store take? [multi]
//   - Cash: always on *
//   - GCash *
// "?" starts a question (id | header | question, then [multi] or [text]); "-" is an option ("label: detail"); "*" marks
// the recommended option.

export type QuestionOption = {label: string; detail?: string; recommended?: boolean};
export type Question = {id: string; header: string; question: string; multi?: boolean; text?: boolean; placeholder?: string; options: QuestionOption[]};
export type QuestionSet = {intro: string; kit?: string; questions: Question[]};

export const ANSWERS_PREFIX = 'My answers:';
const FENCE_LANG = 'snow-questions';

export function parseQuestionSpec(spec: string): Question[] {
  const out: Question[] = [];
  for (const raw of spec.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('?')) {
      const flags = /\[(multi|text)\]/gi, kinds = [...line.matchAll(flags)].map(m => m[1].toLowerCase());
      const [id, header, question] = line.slice(1).replace(flags, '').split('|').map(s => s.trim());
      if (id && header && question) out.push({id: id.slice(0, 40), header: header.slice(0, 16), question: question.slice(0, 300), multi: kinds.includes('multi') || undefined, text: kinds.includes('text') || undefined, options: []});
    } else if (line.startsWith('-') && out.length) {
      let body = line.slice(1).trim();
      const recommended = /\*\s*$/.test(body);
      body = body.replace(/\*\s*$/, '').trim();
      const q = out[out.length - 1];
      if (/^placeholder\s*:/i.test(body)) { q.placeholder = body.replace(/^placeholder\s*:\s*/i, '').slice(0, 80); continue; }
      const [label, ...rest] = body.split(/:\s+/);
      if (label) q.options.push({label: label.slice(0, 60), detail: rest.join(': ').slice(0, 160) || undefined, recommended: recommended || undefined});
    }
  }
  return out.filter(q => q.text || q.options.length >= 2).slice(0, 6);
}

// Questions a model wrote (the Curator's JSON), cleaned to the same shape.
export function cleanQuestions(value: unknown): Question[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 6).map((raw, i) => { // a kit may ask up to 6; the Curator is told to ask at most 4
    const q = raw as Record<string, unknown>;
    const options = (Array.isArray(q.options) ? q.options : []).slice(0, 5).map(o => {
      const opt = (typeof o === 'string' ? {label: o} : o) as Record<string, unknown>;
      return {label: String(opt.label || '').slice(0, 60), detail: opt.detail || opt.description ? String(opt.detail || opt.description).slice(0, 160) : undefined, recommended: opt.recommended === true || undefined};
    }).filter(o => o.label);
    return {id: String(q.id || `q${i + 1}`).replace(/[^\w-]/g, '').slice(0, 40) || `q${i + 1}`, header: String(q.header || `Question ${i + 1}`).slice(0, 16), question: String(q.question || '').slice(0, 300),
      multi: q.multi === true || q.multiSelect === true || undefined, text: q.text === true || undefined, placeholder: typeof q.placeholder === 'string' ? q.placeholder.slice(0, 80) : undefined, options};
  }).filter(q => q.question && (q.text || q.options.length >= 2));
}

export const questionsMessage = (set: QuestionSet) => `${set.intro}\n\n\`\`\`${FENCE_LANG}\n${JSON.stringify({kit: set.kit, questions: set.questions})}\n\`\`\``;

export function readQuestions(content: string): {kit?: string; questions: Question[]} | null {
  const m = new RegExp('```' + FENCE_LANG + '[ \\t]*\\r?\\n([\\s\\S]*?)```').exec(content);
  if (!m) return null;
  try { const data = JSON.parse(m[1]); return {kit: typeof data.kit === 'string' ? data.kit : undefined, questions: cleanQuestions(data.questions)}; } catch { return null; }
}

// What the user sends back. Choices are written out in words, so the planner (and later the page builder) reads them
// like any message, e.g. "- Store name: Maria's Bakery".
export function formatAnswers(questions: Question[], answers: Record<string, string[]>, useRecommended = false) {
  const lines = questions.map(q => {
    const picked = useRecommended && !answers[q.id]?.length ? q.options.filter(o => o.recommended).map(o => o.label) : answers[q.id] || [];
    return `- ${q.header}: ${picked.length ? picked.join(', ') : q.text ? 'left empty' : 'you decide'}`;
  });
  return `${ANSWERS_PREFIX}${useRecommended ? ' (going with your recommendations where I left it open)' : ''}\n${lines.join('\n')}`;
}

// The project brief as SNOW stores it. The planner sometimes drops the user's answers or adds a design of its own
// ("saved in the browser, no server"), so SNOW copies every answer line in itself, and when a kit with a ready-made
// server builds the app, sentences that rule the server out are taken out (the kit's server is the plan).
export function briefWithAnswers(brief: string, history: string[], kit?: {name: string; server?: string}) {
  let out = brief.trim();
  if (kit?.server) {
    const sentences = out.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter(s => !/local\s*storage|no server|without a server|server(-|\s)?less|(saved|stored|kept) (only )?in the browser|browser storage/i.test(s));
    if (kept.length < sentences.length) out = kept.join(' ');
    out += `\nPlan: ${kit.name}, its page templates and SNOW's ready-made server (${kit.server}), which keeps the data.`;
  }
  const answers = [...history].reverse().find(c => c.startsWith(ANSWERS_PREFIX));
  for (const m of (answers || '').matchAll(/^-\s*([^:\n]{1,40}):\s*(.+)$/gm)) {
    const [, header, value] = m;
    if (!new RegExp(`^${header.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`, 'mi').test(out)) out += `\n${header.trim()}: ${value.trim()}`;
  }
  return out;
}
