import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/lib/integrations/chatgpt-auth';
import {encrypt} from '@/lib/integrations/vault';
import {buildReport, loadSettings, localNow, sendEmail} from '@/lib/factory/scheduler';

// Backend for the Scheduler, which lives in chat (tasks and the reminder email address are handled there,
// see agents/tools/task-tools.ts). This route only holds what chat must not: the Resend key (a secret), and the
// once-a-day "tick" that sends the report while SNOW is open.
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => Response.json(body, {status});

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  try {
    const s = await loadSettings(user.userId);
    return json({settings: {email: s.email, has_key: !!s.key_cipher, key_hint: s.key_hint, send_hour: s.send_hour, timezone: s.timezone, last_status: s.last_status}});
  } catch { return json({error: 'Reminders are unavailable. Apply the latest database migration.'}, 503); }
}

export async function POST(req: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error: 'Sign in required'}, 401);
  if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return json({error: 'Invalid origin'}, 403);
  const db = env.DB!, owner = user.userId;
  try {
    const b: any = await req.json();

    if (b.action === 'settings') {
      const apiKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
      if (!apiKey) throw Error('Paste the key first.');
      if (apiKey.length > 512) throw Error('That key is too long.');
      await db.prepare(`INSERT INTO scheduler_settings(owner,key_cipher,key_hint,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(owner) DO UPDATE SET key_cipher=excluded.key_cipher,key_hint=excluded.key_hint,updated_at=excluded.updated_at`)
        .bind(owner, await encrypt(apiKey), apiKey.slice(-4), new Date().toISOString()).run();
      return json({ok: true});
    }

    // Tick: called while SNOW is open. Sends once a day, after the chosen hour, and only when something is due.
    if (b.action === 'tick') {
      const settings = await loadSettings(owner);
      const {date, hour} = localNow(settings.timezone);
      if (!settings.auto || !settings.email || !settings.key_cipher || hour < settings.send_hour || settings.last_sent_on === date) return json({ok: true, sent: false});
      // Claim today first so two open tabs can't both send.
      const claim = await db.prepare('UPDATE scheduler_settings SET last_sent_on=? WHERE owner=? AND last_sent_on<>?').bind(date, owner, date).run();
      if (!claim.meta.changes) return json({ok: true, sent: false});
      try {
        const report = await buildReport(owner, settings.timezone);
        if (!report.counts.overdue && !report.counts.today) {
          await db.prepare('UPDATE scheduler_settings SET last_status=?,last_report=? WHERE owner=?').bind('Nothing due, no email sent', report.text.slice(0, 12000), owner).run();
          return json({ok: true, sent: false, nothingDue: true});
        }
        await sendEmail(settings, report);
        await db.prepare('UPDATE scheduler_settings SET last_status=?,last_report=? WHERE owner=?').bind(`Sent to ${settings.email}`, report.text.slice(0, 12000), owner).run();
        return json({ok: true, sent: true, report: {subject: report.subject, counts: report.counts}, sentTo: settings.email});
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not send';
        await db.prepare("UPDATE scheduler_settings SET last_sent_on='',last_status=? WHERE owner=?").bind(`Failed: ${message}`.slice(0, 300), owner).run();
        return json({error: message}, 502);
      }
    }
    return json({error: 'Unsupported action'}, 400);
  } catch (error) { return json({error: error instanceof Error ? error.message : 'Request failed'}, 400); }
}
