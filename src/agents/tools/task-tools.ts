import {env} from 'cloudflare:workers';
import {daysBetween, localNow, prettyDate, validZone} from '@/lib/helpers/dates';
import type {ToolDef, ToolResult} from './tools';

// The Scheduler's abilities. They are not in the Tools catalog: only the Scheduler agent is given them
// (mode "reminders"), so reminders are handled in chat. Output text is already in the Scheduler's fixed
// format; the agent is told to paste it as it is, which keeps every reply looking the same.

const p = (name: string, description: string, required = false, type: 'string' | 'number' = 'string') => ({name, type, description, required});
export const TASK_TOOLS: ToolDef[] = [
  {name: 'add_task', label: 'Add task', kind: 'builtin', description: "Save something the user owes, with a due date. Work out the date yourself from what the user said and today's date.",
    params: [p('title', 'Short name of the task', true), p('due_date', 'Due date as YYYY-MM-DD', true), p('notes', 'Optional detail the user gave')]},
  {name: 'list_tasks', label: 'List tasks', kind: 'builtin', description: "Show the user's open tasks in the standard layout. Paste the result into your reply exactly as returned.",
    params: [p('scope', '"due" (overdue, today and the next 3 days; the default) or "all" (every open task)')]},
  {name: 'complete_task', label: 'Complete task', kind: 'builtin', description: 'Mark an open task done. Give the task name (or part of it).',
    params: [p('task', 'The task name, or enough of it to identify it', true)]},
  {name: 'delete_task', label: 'Delete task', kind: 'builtin', description: 'Permanently remove a task. Only after the user has said, in this chat, that they want it deleted.',
    params: [p('task', 'The task name, or enough of it to identify it', true)]},
  {name: 'set_reminder_email', label: 'Set reminder email', kind: 'builtin', description: "Save the address the daily reminder email goes to, and optionally the hour (0-23, the user's local time) after which it is sent.",
    params: [p('email', "The user's email address", true), p('send_hour', 'Hour of day 0-23; default 8', false, 'number')]},
  {name: 'send_report', label: 'Email report now', kind: 'builtin', description: "Email today's due report to the user's saved address right now. Use when the user asks to be emailed. Does nothing if nothing is due.", params: []},
];
export const TASK_TOOL_NAMES = new Set(TASK_TOOLS.map(t => t.name));

type Row = {id: string; title: string; due_date: string; notes: string};
const SOON = 3;
const ok = (output: string): ToolResult => ({ok: true, output});
const fail = (output: string): ToolResult => ({ok: false, output});

async function zoneOf(owner: string) {
  const row = await env.DB!.prepare('SELECT timezone FROM scheduler_settings WHERE owner=?').bind(owner).first<{timezone: string}>();
  return row?.timezone && validZone(row.timezone) ? row.timezone : 'UTC';
}
const openTasks = (owner: string) => env.DB!.prepare("SELECT id,title,due_date,notes FROM tasks WHERE owner=? AND status='open' ORDER BY due_date,created_at").bind(owner).all<Row>().then(r => r.results);

async function find(owner: string, ref: string): Promise<Row | string> {
  const tasks = await openTasks(owner), wanted = ref.trim().toLowerCase();
  if (!wanted) return 'Say which task.';
  const exact = tasks.find(t => t.id === ref || t.title.toLowerCase() === wanted);
  if (exact) return exact;
  const part = tasks.filter(t => t.title.toLowerCase().includes(wanted));
  if (part.length === 1) return part[0];
  return part.length ? `More than one task matches "${ref}": ${part.map(t => `"${t.title}"`).join(', ')}. Ask the user which one.` : `No open task matches "${ref}".`;
}

// The standard layout, used for chat lists. Same sections and wording as the emailed report.
export function formatList(tasks: Row[], today: string, all: boolean) {
  const groups: [string, (t: Row) => boolean][] = [
    ['OVERDUE', t => t.due_date < today],
    ['DUE TODAY', t => t.due_date === today],
    [`COMING UP (next ${SOON} days)`, t => t.due_date > today && daysBetween(today, t.due_date) <= SOON],
    ...(all ? [['LATER', (t: Row) => daysBetween(today, t.due_date) > SOON] as [string, (t: Row) => boolean]] : []),
  ];
  let n = 0;
  const lines: string[] = [`**TASKS — ${prettyDate(today)}**`, ''];
  for (const [label, test] of groups) {
    const list = tasks.filter(test);
    lines.push(`**${label} (${list.length})**`);
    if (!list.length) { lines.push('- none', ''); continue; }
    for (const t of list) {
      const late = daysBetween(t.due_date, today);
      const when = t.due_date < today ? `was due ${prettyDate(t.due_date)} (${late} ${late === 1 ? 'day' : 'days'} late)` : t.due_date === today ? 'due today' : `due ${prettyDate(t.due_date)}`;
      lines.push(`${++n}. ${t.title} — ${when}${t.notes ? ` · ${t.notes}` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export async function runTaskTool(owner: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const db = env.DB!;
  const zone = await zoneOf(owner), {date: today} = localNow(zone);
  if (name === 'add_task') {
    const title = String(args.title || '').trim().slice(0, 160), due = String(args.due_date || '').trim();
    if (!title) return fail('The task needs a name.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due))) return fail("due_date must be YYYY-MM-DD. Work it out from today's date, or ask the user for the date.");
    const same = (await openTasks(owner)).find(t => t.title.toLowerCase() === title.toLowerCase() && t.due_date === due);
    if (same) return ok(`✓ Added: ${same.title} — due ${due === today ? 'today' : prettyDate(due)}${due < today ? ' (already overdue)' : ''}`);
    await db.prepare('INSERT INTO tasks(id,owner,title,due_date,notes,status,created_at) VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(), owner, title, due, String(args.notes || '').trim().slice(0, 600), 'open', new Date().toISOString()).run();
    return ok(`✓ Added: ${title} — due ${due === today ? 'today' : prettyDate(due)}${due < today ? ' (already overdue)' : ''}`);
  }
  if (name === 'list_tasks') {
    const all = String(args.scope || '').toLowerCase() === 'all';
    const tasks = (await openTasks(owner)).filter(t => all || daysBetween(today, t.due_date) <= SOON);
    return ok(tasks.length ? formatList(tasks, today, all) : all ? 'No open tasks.' : 'Nothing is overdue, due today, or due in the next 3 days.');
  }
  if (name === 'complete_task' || name === 'delete_task') {
    const found = await find(owner, String(args.task || ''));
    if (typeof found === 'string') return fail(found);
    if (name === 'complete_task') {
      await db.prepare("UPDATE tasks SET status='done',done_at=? WHERE id=? AND owner=?").bind(new Date().toISOString(), found.id, owner).run();
      return ok(`✓ Done: ${found.title}`);
    }
    await db.prepare('DELETE FROM tasks WHERE id=? AND owner=?').bind(found.id, owner).run();
    return ok(`✓ Deleted: ${found.title}`);
  }
  if (name === 'set_reminder_email') {
    const email = String(args.email || '').trim();
    if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) return fail('That email address does not look right. Ask the user to check it.');
    const hour = args.send_hour === undefined || args.send_hour === '' ? 8 : Math.round(Number(args.send_hour));
    if (!(hour >= 0 && hour <= 23)) return fail('send_hour must be 0 to 23.');
    await db.prepare(`INSERT INTO scheduler_settings(owner,email,send_hour,timezone,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET email=excluded.email,send_hour=excluded.send_hour,updated_at=excluded.updated_at`).bind(owner, email, hour, zone, new Date().toISOString()).run();
    const row = await db.prepare('SELECT key_cipher FROM scheduler_settings WHERE owner=?').bind(owner).first<{key_cipher: string | null}>();
    return ok(`✓ Reminder email set: ${email}, sent after ${String(hour).padStart(2, '0')}:00 (${zone}) on days something is due.${row?.key_cipher ? '' : ' Email cannot be sent yet: the Resend key is missing. Tell the user to add it in Settings → Email reminders (never in chat).'}`);
  }
  if (name === 'send_report') {
    const {buildReport, loadSettings, sendEmail} = await import('@/lib/factory/scheduler'); // loaded here, not at the top, to avoid a circular import
    const settings = await loadSettings(owner);
    if (!settings.email) return fail('No reminder email saved yet. Ask the user for their email address, then use set_reminder_email.');
    if (!settings.key_cipher) return fail('The Resend key is not saved. Tell the user to add it in Settings → Email reminders (never in chat).');
    const report = await buildReport(owner, settings.timezone);
    if (!report.counts.overdue && !report.counts.today) return ok('Nothing is overdue or due today, so no email was sent.');
    await sendEmail(settings, report);
    await db.prepare('UPDATE scheduler_settings SET last_sent_on=?,last_status=?,last_report=? WHERE owner=?').bind(localNow(settings.timezone).date, `Sent to ${settings.email}`, report.text.slice(0, 12000), owner).run();
    return ok(`✓ Emailed to ${settings.email}: ${report.subject}`);
  }
  return fail(`Unknown tool "${name}".`);
}
