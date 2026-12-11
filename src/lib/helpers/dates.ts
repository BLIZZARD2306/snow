// Date helpers shared by the Scheduler's tools and reports. "Today" depends on the user's time zone.
const DAY = 86400000;
export function validZone(zone: string) { try { new Intl.DateTimeFormat('en-US', {timeZone: zone}); return true; } catch { return false; } }
export function localNow(zone: string, now = new Date()) {
  const date = now.toLocaleDateString('en-CA', {timeZone: zone});
  const hour = Number(now.toLocaleString('en-GB', {timeZone: zone, hour: '2-digit', hour12: false})) % 24;
  const weekday = now.toLocaleDateString('en-US', {timeZone: zone, weekday: 'long'});
  return {date, hour, weekday};
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const prettyDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'});
