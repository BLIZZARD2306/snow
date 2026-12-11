'use client';
import {useEffect, useMemo, useState, type ReactNode} from 'react';
import Modal from './modal';
import {Activity, Mail, LogOut, Monitor, Moon, Paintbrush, PanelRight, Search, Snowflake, Sun, UserRound, X, LayoutGrid} from 'lucide-react';
import type {Preferences, SnowAmount, ThemeChoice} from '@/lib/helpers/preferences';

type Update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
type Category = 'Appearance' | 'Workspace' | 'Account';
type Row = {category: Category; title: string; keywords: string; render: () => ReactNode; description: ReactNode; icon?: ReactNode; disabled?: boolean};

const CATEGORIES: [Category, typeof Paintbrush][] = [['Appearance', Paintbrush], ['Workspace', LayoutGrid], ['Account', UserRound]];
const THEMES: [ThemeChoice, string, typeof Sun][] = [['system', 'System', Monitor], ['light', 'Light', Sun], ['dark', 'Dark', Moon]];
const AMOUNTS: [SnowAmount, string][] = [['light', 'Light'], ['normal', 'Normal'], ['blizzard', 'Blizzard']];

// The Resend key for the Scheduler's emails. It is a secret, so it is entered here and never in chat
// (a chat message is stored and sent to the model provider).
function EmailKey({notify}: {notify: (message: string) => void}) {
  const [state, setState] = useState<{has_key: boolean; key_hint: string; email: string} | null>(null);
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { void fetch('/api/tasks').then(r => r.json() as Promise<{settings?: {has_key: boolean; key_hint: string; email: string}}>).then(d => setState(d.settings || null)).catch(() => undefined); }, []);
  async function save() {
    setSaving(true);
    try {
      const response = await fetch('/api/tasks', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'settings', apiKey: key})});
      const data = await response.json() as {error?: string};
      if (!response.ok) throw Error(data.error || 'Could not save');
      setState(s => ({email: s?.email || '', has_key: true, key_hint: key.trim().slice(-4)})); setKey(''); notify('Saved email key');
    } catch (error) { notify((error as Error).message); } finally { setSaving(false); }
  }
  return <form className="wf-email-key" onSubmit={event => { event.preventDefault(); if (key.trim()) void save(); }}>
    <input type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder={state?.has_key ? `Saved (ends in ${state.key_hint})` : 're_…'} aria-label="Resend API key"/>
    <button className="wf-secondary" disabled={saving || !key.trim()}>{saving ? 'Saving…' : state?.has_key ? 'Replace' : 'Save'}</button>
  </form>;
}

export default function SettingsModal({prefs, update, dark, userName, notify, onClose}: {
  prefs: Preferences; update: Update; dark: boolean; userName: string; notify: (message: string) => void; onClose: () => void;
}) {
  const [category, setCategory] = useState<Category>('Appearance');
  const [query, setQuery] = useState('');
  const set = <K extends keyof Preferences>(key: K, value: Preferences[K], label: string) => { update(key, value); notify(`Saved ${label}`); };

  const segmented = <T extends string>(label: string, options: [T, string, (typeof Sun)?][], value: T, choose: (v: T, text: string) => void, disabled = false) =>
    <div className="wf-segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text, Icon]) => <button key={v} role="radio" aria-checked={value === v} disabled={disabled} className={value === v ? 'active' : ''} onClick={() => choose(v, text)}>{Icon ? <Icon size={14}/> : null} {text}</button>)}
    </div>;
  const toggle = (label: string, on: boolean, flip: () => void) => <button role="switch" aria-checked={on} aria-label={label} className="wf-switch" onClick={flip}><span/></button>;

  const rows: Row[] = useMemo(() => [
    {category: 'Appearance', title: 'Theme', keywords: 'dark light system mode colour color night black',
      description: 'Dark is near-black and easiest on the eyes. System follows your computer.',
      render: () => segmented('Theme', THEMES, prefs.theme, (v, text) => set('theme', v, `theme: ${text}`))},
    {category: 'Appearance', title: 'Snowfall', icon: <Snowflake size={14}/>, keywords: 'snow animation background motion falling',
      description: <>Gentle snow drifting behind your workspace{dark ? '' : ' — best in dark mode'}. Pauses when the tab is hidden.</>,
      render: () => toggle('Snowfall', prefs.snow, () => set('snow', !prefs.snow, `snowfall: ${prefs.snow ? 'off' : 'on'}`))},
    {category: 'Appearance', title: 'Snow amount', keywords: 'snow density blizzard flakes', disabled: !prefs.snow,
      description: 'From a few flakes to a proper blizzard.',
      render: () => segmented('Snow amount', AMOUNTS, prefs.snowAmount, (v, text) => set('snowAmount', v, `snow amount: ${text}`), !prefs.snow)},
    {category: 'Workspace', title: 'Open side panel on start', icon: <PanelRight size={14}/>, keywords: 'drawer right panel models activity web',
      description: 'Show models, activity and web in the right drawer when SNOW opens on a wide screen.',
      render: () => toggle('Open side panel on start', prefs.panelOnStart, () => set('panelOnStart', !prefs.panelOnStart, `side panel on start: ${prefs.panelOnStart ? 'off' : 'on'}`))},
    {category: 'Workspace', title: 'Automatic model scan', icon: <Activity size={14}/>, keywords: 'manager health check scan models api free tokens',
      description: 'The Manager quietly re-scans your models when their status is over 30 minutes old. Free — it reads the provider’s model list, no tokens.',
      render: () => toggle('Automatic model scan', prefs.autoScan, () => set('autoScan', !prefs.autoScan, `automatic model scan: ${prefs.autoScan ? 'off' : 'on'}`))},
    {category: 'Workspace', title: 'Email reminders', icon: <Mail size={14}/>, keywords: 'email resend scheduler reminder key api due tasks',
      description: <>Your Scheduler emails you what is due. Tell it your address in chat ("email me at …"). Its sending key goes here, never in chat: make a free key at resend.com (100 emails a day).</>,
      render: () => <EmailKey notify={notify}/>},
    {category: 'Account', title: userName, keywords: 'account sign out logout user chatgpt',
      description: 'Signed in with ChatGPT. Your projects, models and nametags belong to this account.',
      render: () => <a className="wf-secondary" href="/signout-with-chatgpt?return_to=/"><LogOut size={14}/> Sign out</a>},
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [prefs, dark, userName]);

  const q = query.trim().toLowerCase();
  const visible = q ? rows.filter(r => `${r.title} ${r.keywords} ${r.category}`.toLowerCase().includes(q)) : rows.filter(r => r.category === category);
  const groups = q ? CATEGORIES.map(([c]) => c).filter(c => visible.some(r => r.category === c)) : [category];

  return <Modal label="Settings" className="wf-settings-modal" onClose={onClose}>
      <nav className="wf-settings-nav" aria-label="Settings categories">
        <label className="wf-settings-search"><Search size={15}/><input data-autofocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search" aria-label="Search settings"/></label>
        <small>Settings</small>
        {CATEGORIES.map(([c, Icon]) => <button key={c} className={!q && category === c ? 'active' : ''} aria-current={!q && category === c ? 'page' : undefined} onClick={() => { setQuery(''); setCategory(c); }}><Icon size={16}/> {c}</button>)}
      </nav>
      <div className="wf-settings-body">
        <button className="wf-icon wf-settings-close" onClick={onClose} aria-label="Close settings"><X size={18}/></button>
        {groups.map(group => <section key={group}>
          <h2>{group}</h2>
          {visible.filter(r => r.category === group).map(row => <div className={`wf-setting ${row.disabled ? 'disabled' : ''}`} key={row.title}>
            <div><b>{row.icon}{row.title}</b><span>{row.description}</span></div>
            {row.render()}
          </div>)}
        </section>)}
        {q && !visible.length ? <p className="wf-settings-empty">No settings match “{query}”.</p> : null}
      </div>
  </Modal>;
}
