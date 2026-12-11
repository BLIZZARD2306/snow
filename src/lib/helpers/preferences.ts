'use client';
import {useCallback, useEffect, useState} from 'react';
import {THEME_KEY} from '@/components/workspace/shell/theme-boot';

// Per-device display preferences. Kept in localStorage (a convenience, not
// workspace data); every read/write is guarded so private windows still work.

export type ThemeChoice = 'system' | 'light' | 'dark';
export type SnowAmount = 'light' | 'normal' | 'blizzard';
export type Preferences = {theme: ThemeChoice; snow: boolean; snowAmount: SnowAmount; panelOnStart: boolean; autoScan: boolean};

const KEY = 'snow-preferences';
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const DEFAULTS: Preferences = {theme: 'system', snow: true, snowAmount: 'normal', panelOnStart: false, autoScan: true};

function read(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Preferences>;
    const theme = (localStorage.getItem(THEME_KEY) as ThemeChoice) || saved.theme || DEFAULTS.theme;
    return {...DEFAULTS, snow: !reducedMotion(), ...saved, theme};
  } catch { return {...DEFAULTS, snow: !reducedMotion()}; }
}

function applyTheme(theme: ThemeChoice) {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
}

export function usePreferences() {
  const [prefs, setPrefs] = useState<Preferences>(DEFAULTS);
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    setPrefs(read());
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(media.matches);
    const change = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  useEffect(() => { applyTheme(prefs.theme); }, [prefs.theme]);

  const update = useCallback(<K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPrefs(current => {
      const next = {...current, [key]: value};
      try { localStorage.setItem(KEY, JSON.stringify(next)); localStorage.setItem(THEME_KEY, next.theme); } catch {}
      return next;
    });
  }, []);

  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && systemDark);
  return {prefs, update, dark};
}
