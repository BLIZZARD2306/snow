// Remixes: each project wears its style with its own twist, so apps made with the same style still look different.
// A remix changes only design tokens (accent colour, fonts, corner rounding), never the page structure, so every page
// stays plug and play and keeps passing its checks. It is picked from the project's remix number (blueprint.remix),
// so it never changes between builds, and every colour it makes is checked for readable contrast before it is used.
//
// Remix 0 is the style exactly as designed.

type Fonts = {family: string; display: string; body: string}; // family = Google Fonts query, e.g. "family=Manrope:wght@400;600;800"
type Options = {hues: number[]; radius: number[]; fonts: Fonts[]};

// Approved per style: hue turns that keep the style's mood, corner scales, and font pairs that fit it.
// (No Inter, Roboto or Arial as the main face.)
const OPTIONS: Record<string, Options> = {
  studio: {hues: [0, -24, 22, 150, 300], radius: [1, .6, 1.35], fonts: [
    {family: '', display: '', body: ''},
    {family: 'family=Manrope:wght@400;500;600;700;800', display: "'Manrope', system-ui, sans-serif", body: "'Manrope', system-ui, sans-serif"},
    {family: 'family=Space+Grotesk:wght@500;600;700&family=DM+Sans:wght@400;500;600;700', display: "'Space Grotesk', system-ui, sans-serif", body: "'DM Sans', system-ui, sans-serif"}]},
  soft: {hues: [0, 30, -30, 180, 220], radius: [1, .75, 1.2], fonts: [
    {family: '', display: '', body: ''},
    {family: 'family=Baloo+2:wght@500;600;700&family=Nunito:wght@400;600;700;800', display: "'Baloo 2', 'Nunito', system-ui, sans-serif", body: "'Nunito', system-ui, sans-serif"},
    {family: 'family=Quicksand:wght@500;600;700&family=Mulish:wght@400;600;700;800', display: "'Quicksand', system-ui, sans-serif", body: "'Mulish', system-ui, sans-serif"}]},
  bold: {hues: [0, 40, -40, 120, 200], radius: [1], fonts: [
    {family: '', display: '', body: ''},
    {family: 'family=Anton&family=Archivo:wght@400;500;600;700', display: "'Anton', Impact, sans-serif", body: "'Archivo', system-ui, sans-serif"},
    {family: 'family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Figtree:wght@400;500;600;700', display: "'Bricolage Grotesque', system-ui, sans-serif", body: "'Figtree', system-ui, sans-serif"}]},
  night: {hues: [0, -30, 150, 190, 280], radius: [1, .5, 1.4], fonts: [
    {family: '', display: '', body: ''},
    {family: 'family=Chakra+Petch:wght@500;600;700&family=Manrope:wght@400;500;600;700', display: "'Chakra Petch', system-ui, sans-serif", body: "'Manrope', system-ui, sans-serif"},
    {family: 'family=Outfit:wght@500;600;700&family=Manrope:wght@400;500;600;700', display: "'Outfit', system-ui, sans-serif", body: "'Manrope', system-ui, sans-serif"}]},
  vivid: {hues: [0, 40, -40, 150, 260], radius: [1, .6, 1.3], fonts: [
    {family: '', display: '', body: ''},
    {family: 'family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Outfit:wght@400;500;600', display: "'Bricolage Grotesque', 'Outfit', system-ui, sans-serif", body: "'Outfit', system-ui, sans-serif"},
    {family: 'family=Syne:wght@600;700;800&family=Outfit:wght@400;500;600', display: "'Syne', 'Outfit', system-ui, sans-serif", body: "'Outfit', system-ui, sans-serif"}]},
  professional: {hues: [0, -20, 150, 200, 330], radius: [1, .6, 1.25], fonts: [
    {family: '', display: '', body: ''},
    {family: 'family=IBM+Plex+Sans:wght@400;500;600;700', display: "'IBM Plex Sans', system-ui, sans-serif", body: "'IBM Plex Sans', system-ui, sans-serif"},
    {family: 'family=Public+Sans:wght@400;500;600;700;800', display: "'Public Sans', system-ui, sans-serif", body: "'Public Sans', system-ui, sans-serif"}]},
};
export const remixStyles = Object.keys(OPTIONS);

// ---------- colour maths (sRGB, WCAG contrast)
const hexRgb = (hex: string) => { const h = hex.replace('#', ''); const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h; return [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16)); };
const rgbHex = (rgb: number[]) => '#' + rgb.map(c => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('');
function rgbHsl([r, g, b]: number[]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > .5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslRgb([h, s, l]: number[]) {
  h = ((h % 360) + 360) % 360 / 360;
  if (!s) return [l, l, l].map(v => v * 255);
  const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t: number) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map(v => v * 255);
}
const lum = (hex: string) => { const [r, g, b] = hexRgb(hex).map(c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const shift = (hex: string, dh: number, dl = 0) => { const [h, s, l] = rgbHsl(hexRgb(hex)); return rgbHex(hslRgb([h + dh, s, Math.max(0, Math.min(1, l + dl))])); };

// The style's own token values (first :root block of its CSS).
export function styleTokens(css: string): Record<string, string> {
  const root = /:root\s*\{([\s\S]*?)\}/.exec(css)?.[1] || '';
  const out: Record<string, string> = {};
  for (const m of root.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

export type Remix = {n: number; hue: number; radius: number; fonts: Fonts; dark: boolean};
export function remixFor(n: number, style: string, css: string): Remix {
  const o = OPTIONS[style] || OPTIONS.studio;
  const k = Math.abs(Math.floor(n)) || 0;
  const t = styleTokens(css);
  return {n: k, hue: k ? o.hues[k % o.hues.length] : 0, radius: k ? o.radius[Math.floor(k / o.hues.length) % o.radius.length] : 1,
    fonts: k ? o.fonts[Math.floor(k / (o.hues.length * o.radius.length)) % o.fonts.length] : o.fonts[0], dark: lum(t['--color-bg'] || '#ffffff') < .2};
}

// The accent for a remix, made readable: the text on it reaches 4.5:1 and it stands out from the page (3:1).
function accent(base: string, hue: number, bg: string, dark: boolean) {
  // A style that already sits its accent close to the page (Bold's pink on cream, framed by black outlines) is held to
  // its own level, not a stricter one, so it can still be remixed.
  const floor = Math.min(3, contrast(base, bg) * .95);
  let primary = shift(base, hue), on = contrast(primary, '#ffffff') >= contrast(primary, '#111111') ? '#ffffff' : '#111111';
  const bgLight = lum(bg) > .4;
  for (let i = 0; i < 30 && (contrast(primary, on) < 4.5 || contrast(primary, bg) < floor); i++) {
    // Fix whichever check fails, in the direction that helps it: away from the page to stand out, away from the text
    // colour to be readable. (Dark text on a light accent on a light page pulls both ways; the page wins first.)
    const step = contrast(primary, bg) < floor ? (bgLight ? -.025 : .025) : (on === '#ffffff' ? -.025 : .025);
    primary = shift(primary, 0, step);
    on = contrast(primary, '#ffffff') >= contrast(primary, '#111111') ? '#ffffff' : '#111111';
  }
  return {primary, on, ok: contrast(primary, on) >= 4.5 && contrast(primary, bg) >= floor};
}

const RADII = ['--radius-sm', '--radius-md', '--radius-lg', '--radius-btn', '--radius-input'];
// The CSS SNOW appends after the style (and the font link it needs), or nothing for remix 0.
export function remixCss(remix: Remix, css: string): {css: string; fontHref: string; note: string} {
  if (!remix.n) return {css: '', fontHref: '', note: ''};
  const t = styleTokens(css), vars: string[] = [], said: string[] = [];
  const base = t['--color-primary'];
  if (remix.hue && base && /^#[0-9a-f]{3,6}$/i.test(base)) {
    const bg = /^#/.test(t['--color-bg'] || '') ? t['--color-bg'] : '#ffffff';
    const a = accent(base, remix.hue, bg, remix.dark);
    if (a.ok) {
      vars.push(`--color-primary: ${a.primary}`, `--color-primary-hover: ${shift(a.primary, 0, remix.dark ? .07 : -.07)}`, `--color-on-primary: ${a.on}`,
        `--color-primary-soft: ${(() => { const [r, g, b] = hexRgb(a.primary); return `rgba(${r}, ${g}, ${b}, ${remix.dark ? .18 : .13})`; })()}`, `--color-link: ${contrast(a.primary, bg) >= 4.5 ? a.primary : shift(a.primary, 0, remix.dark ? .15 : -.15)}`);
      // The supporting colours turn with it (avatars, highlights, colour blocks), so the whole palette moves together.
      // That includes a style's own named colours (Vivid's --orange header, Bold's --yellow and --pink blocks), but not
      // the neutrals or the meaning colours (success, warning, error). Dark text that sat readably on a colour must stay
      // readable: the turned colour is lightened until it does, or left as it was.
      const text = /^#/.test(t['--color-text'] || '') ? t['--color-text'] : '#111111';
      const FIXED = /^--color-(bg|surface|surface-2|text|muted|border|success|warning|error|on-primary|primary|primary-hover|primary-soft|link)$|^--(input-bg|card-bg|plum|ink|black|white)$/;
      for (const [k, v] of Object.entries(t)) {
        if (FIXED.test(k) || !/^#[0-9a-f]{6}$/i.test(v) || rgbHsl(hexRgb(v))[1] < .3) continue;
        let turned = shift(v, remix.hue);
        const needs = contrast(v, text) >= 4.5 ? 4.5 : 0;
        for (let i = 0; i < 12 && needs && contrast(turned, text) < needs; i++) turned = shift(turned, 0, .03);
        if (!needs || contrast(turned, text) >= needs) vars.push(`${k}: ${turned}`);
      }
      said.push(`colours turned ${remix.hue > 0 ? '+' : ''}${remix.hue}°`);
    }
  }
  if (remix.radius !== 1) {
    for (const r of RADII) { const v = /^(\d+(?:\.\d+)?)px$/.exec(t[r] || ''); if (v && Number(v[1]) > 0) vars.push(`${r}: ${Math.round(Number(v[1]) * remix.radius)}px`); }
    said.push(remix.radius < 1 ? 'sharper corners' : 'rounder corners');
  }
  if (remix.fonts.family) { vars.push(`--font-family: ${remix.fonts.body}`, `--font-display: ${remix.fonts.display}`); said.push(`fonts ${remix.fonts.display.split(',')[0].replace(/'/g, '')} + ${remix.fonts.body.split(',')[0].replace(/'/g, '')}`); }
  return {css: vars.length ? `/* Remix ${remix.n}: ${said.join(', ')}. */\n:root { ${vars.join('; ')}; }\n` : '',
    fontHref: remix.fonts.family ? `https://fonts.googleapis.com/css2?${remix.fonts.family}&display=swap` : '', note: said.join(', ')};
}
