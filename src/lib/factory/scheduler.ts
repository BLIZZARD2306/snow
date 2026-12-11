import {env} from 'cloudflare:workers';
import {decrypt} from '../integrations/vault';
import {runAgent} from '@/agents/core/agent';
import {addDays, daysBetween, localNow, prettyDate, validZone} from '../helpers/dates';

// The Scheduler employee. Each day it looks at what you owe, writes advice for each task, and emails
// you one report in ONE fixed format. The facts (titles, dates, counts) come from the database and the
// server renders the report, so the format can't drift; the AI only supplies the advice per task.
// If no model is working, the same report goes out with plain default advice, so reminders never stop.

export type Task = {id: string; title: string; due_date: string; notes: string; status: string};
export type Settings = {owner: string; email: string; from_address: string; key_cipher: string | null; key_hint: string; timezone: string; send_hour: number; auto: number; last_sent_on: string; last_status: string; last_report: string};
type Bucket = 'overdue' | 'today' | 'soon';
type Entry = Task & {bucket: Bucket; days: number; why: string; next: string; minutes: number};
type Advice = {summary?: string; items?: {id?: string; why?: string; next_step?: string; effort_minutes?: number}[]; order?: string[]};
export type Report = {subject: string; text: string; html: string; counts: {overdue: number; today: number; soon: number}; by: string; entries: number};

export const SOON_DAYS = 3;
const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const esc = (v: string) => v.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c] as string));

export {validZone, localNow};
export async function loadSettings(owner: string): Promise<Settings> {
  const row = await env.DB!.prepare('SELECT * FROM scheduler_settings WHERE owner=?').bind(owner).first<Settings>();
  return row || {owner, email: '', from_address: 'SNOW <onboarding@resend.dev>', key_cipher: null, key_hint: '', timezone: 'UTC', send_hour: 8, auto: 1, last_sent_on: '', last_status: '', last_report: ''};
}

export async function dueTasks(owner: string, today: string): Promise<Entry[]> {
  const limit = addDays(today, SOON_DAYS);
  const rows = await env.DB!.prepare("SELECT id,title,due_date,notes,status FROM tasks WHERE owner=? AND status='open' AND due_date<=? ORDER BY due_date,created_at").bind(owner, limit).all<Task>();
  return rows.results.map(t => {
    const days = daysBetween(t.due_date, today); // positive = days late
    const bucket: Bucket = days > 0 ? 'overdue' : days === 0 ? 'today' : 'soon';
    return {...t, bucket, days, why: '', next: '', minutes: 0};
  });
}

// Used when no model answers, and to fill anything the model left out.
function fallback(entry: Entry) {
  return {
    why: entry.bucket === 'overdue' ? `It was due ${prettyDate(entry.due_date)}, so it is already late.` : entry.bucket === 'today' ? 'It is due today.' : `It is due ${prettyDate(entry.due_date)}.`,
    next: entry.notes ? `Start with your note: ${entry.notes.slice(0, 120)}` : 'Open it and finish the smallest piece first.',
    minutes: 30,
  };
}

async function advise(owner: string, today: string, entries: Entry[]): Promise<{advice: Advice | null; by: string}> {
  const input = JSON.stringify({today, weekday: new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', {weekday: 'long', timeZone: 'UTC'}),
    tasks: entries.map(e => ({id: e.id, title: e.title, bucket: e.bucket, due: e.due_date, daysLate: Math.max(0, e.days), notes: e.notes}))});
  try {
    const {data, model} = await runAgent<Advice>({owner, role: 'Scheduler', mode: 'scheduler', input,
      accept: d => Array.isArray(d.items) && d.items.length ? null : 'no advice for the tasks'});
    return {advice: data, by: model.model};
  } catch { return {advice: null, by: 'default advice'}; }
}

// The one report format. Edit here and every report changes together.
export function renderReport(today: string, entries: Entry[], summary: string, order: string[], by: string): Report {
  const counts = {overdue: entries.filter(e => e.bucket === 'overdue').length, today: entries.filter(e => e.bucket === 'today').length, soon: entries.filter(e => e.bucket === 'soon').length};
  const must = counts.overdue + counts.today;
  const title = `DAILY DUE REPORT — ${prettyDate(today)}`;
  const subject = `[SNOW] ${must ? `Due today: ${must} ${must === 1 ? 'task' : 'tasks'}${counts.overdue ? ` (${counts.overdue} overdue)` : ''}` : 'Nothing due today'} — ${prettyDate(today)}`;
  const sections: [string, Bucket][] = [['OVERDUE', 'overdue'], ['DUE TODAY', 'today'], [`COMING UP (next ${SOON_DAYS} days)`, 'soon']];
  const text: string[] = [title, '', `Summary: ${summary}`, ''];
  const html: string[] = [`<h2 style="margin:0 0 8px">${esc(title)}</h2>`, `<p style="margin:0 0 16px"><b>Summary:</b> ${esc(summary)}</p>`];
  let n = 0;
  const numbers = new Map<string, number>();
  for (const [label, bucket] of sections) {
    const list = entries.filter(e => e.bucket === bucket);
    text.push(`${label} (${list.length})`);
    html.push(`<h3 style="margin:18px 0 6px">${esc(label)} (${list.length})</h3>`);
    if (!list.length) { text.push('  none', ''); html.push('<p style="margin:0;color:#777">none</p>'); continue; }
    for (const e of list) {
      numbers.set(e.id, ++n);
      const when = e.bucket === 'overdue' ? `was due ${prettyDate(e.due_date)} (${e.days} ${e.days === 1 ? 'day' : 'days'} late)` : e.bucket === 'today' ? 'due today' : `due ${prettyDate(e.due_date)}`;
      text.push(`${n}. ${e.title} — ${when}`, `   Why it matters: ${e.why}`, `   Next step: ${e.next}`, `   Effort: about ${e.minutes} min`, '');
      html.push(`<div style="margin:0 0 12px"><b>${n}. ${esc(e.title)}</b> — ${esc(when)}<br><span style="color:#555">Why it matters:</span> ${esc(e.why)}<br><span style="color:#555">Next step:</span> ${esc(e.next)}<br><span style="color:#555">Effort:</span> about ${e.minutes} min</div>`);
    }
  }
  const order2 = order.filter(id => numbers.has(id)).map(id => numbers.get(id)!);
  text.push(`SUGGESTED ORDER: ${order2.join(' → ') || 'none'}`, '', `Prepared by the Scheduler (${by}). Mark tasks done in SNOW → Tasks.`);
  html.push(`<p style="margin:18px 0 0"><b>Suggested order:</b> ${esc(order2.join(' → ') || 'none')}</p>`, `<p style="margin:12px 0 0;color:#888;font-size:12px">Prepared by the Scheduler (${esc(by)}). Mark tasks done in SNOW → Tasks.</p>`);
  return {subject, text: text.join('\n'), html: `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5;color:#222;max-width:620px">${html.join('')}</div>`, counts, by, entries: entries.length};
}

export async function buildReport(owner: string, zone: string): Promise<Report> {
  const {date: today} = localNow(zone);
  const entries = await dueTasks(owner, today);
  const must = entries.filter(e => e.bucket !== 'soon').length;
  // The AI is only asked when something is actually due, so quiet days cost nothing.
  const {advice, by} = must ? await advise(owner, today, entries) : {advice: null, by: 'no tasks due'};
  for (const e of entries) {
    const given = advice?.items?.find(i => i?.id === e.id), base = fallback(e);
    e.why = clean(given?.why, 200) || base.why;
    e.next = clean(given?.next_step, 240) || base.next;
    const minutes = Math.round(Number(given?.effort_minutes));
    e.minutes = minutes >= 5 && minutes <= 480 ? minutes : base.minutes;
  }
  const rank = (e: Entry) => ({overdue: 0, today: 1, soon: 2}[e.bucket]);
  const fallbackOrder = [...entries].sort((a, b) => rank(a) - rank(b)).map(e => e.id);
  const wanted = (Array.isArray(advice?.order) ? advice!.order! : []).filter(id => entries.some(e => e.id === id));
  const order = [...new Set([...wanted, ...fallbackOrder])];
  const summary = clean(advice?.summary, 300) || (must ? `You have ${entries.filter(e => e.bucket === 'today').length} due today and ${entries.filter(e => e.bucket === 'overdue').length} overdue.` : 'Nothing is due today.');
  return renderReport(today, entries, summary, order, by);
}

// Email goes only to the address saved in settings, never to one the model supplies.
export async function sendEmail(settings: Settings, report: Report) {
  if (!settings.email || !settings.key_cipher) throw Error('Add your email address and Resend API key in Tasks → Email settings first.');
  const key = await decrypt(settings.key_cipher);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({from: settings.from_address, to: [settings.email], subject: report.subject, text: report.text, html: report.html}),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw Error(response.status === 401 || response.status === 403 ? 'Resend rejected the key or sender. Check the key and the From address.' : `Resend error ${response.status}: ${detail}`);
  }
}
