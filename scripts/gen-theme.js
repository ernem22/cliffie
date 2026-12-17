#!/usr/bin/env node
// DNA (src/renderer/theme/dna.json, dsv-dna-v2) -> src/renderer/css/tokens.css (Tier 1 / 2 / 3)
// Kullanım: node scripts/gen-theme.js [dna.json]
const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '..', 'src', 'renderer');
const dna = JSON.parse(fs.readFileSync(process.argv[2] || path.join(root, 'theme', 'dna.json'), 'utf8'));

/* ---- OKLCH <-> sRGB ---- */
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function hex2oklch(h) {
  const n = parseInt(h.slice(1), 16); const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => lin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(a, bb), H: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
}
function oklch2rgb(L, C, H) {
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
function hex(L, C, H) { // gamut dışıysa chroma kıs
  let c = C; for (let i = 0; i < 24; i++) { const rgb = oklch2rgb(L, c, H); if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, gam(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, '0')).join(''); c *= 0.93; }
  return '#808080';
}
const f = (n) => n.toFixed(3);

/* ---- WCAG kontrastı: dolu zemin üstünde beyaz mı mürekkep mi ---- */
const relLum = (h) => { const n = parseInt(h.slice(1), 16); const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => lin(v / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (x, y) => { const [a, b] = [relLum(x), relLum(y)].sort((p, q) => q - p); return (a + 0.05) / (b + 0.05); };
const onSolid = (bg) => (contrast(bg, '#ffffff') >= contrast(bg, '#111214') ? '#ffffff' : '#111214');

/* ---- ölçekler ---- */
const NH = dna.seeds.neutral.hue, NC = dna.seeds.neutral.chroma;
const NL = { dark: [0.145, 0.175, 0.21, 0.24, 0.27, 0.31, 0.37, 0.46, 0.56, 0.62, 0.74, 0.95], light: [0.985, 0.972, 0.948, 0.925, 0.9, 0.875, 0.82, 0.72, 0.56, 0.48, 0.42, 0.2] };
const neutral = (mode) => NL[mode].map((L, i) => hex(L, NC * (i === 11 ? 0.5 : 1), NH));
const AL = { dark: [0.17, 0.21, 0.27, 0.32, 0.37, 0.43, 0.5, 0.58, null, 1, 0.8, 0.93], light: [0.985, 0.965, 0.93, 0.9, 0.865, 0.82, 0.76, 0.7, null, -1, 0.45, 0.28] };
const AF = [0.12, 0.22, 0.38, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1, 0.85, 0.4];
function accentScale(mode) {
  const s = hex2oklch(dna.seeds.accent);
  return AL[mode].map((L, i) => {
    if (i === 8) return mode === 'dark' ? dna.seeds.accent : hex(Math.min(s.L, 0.62), s.C, s.H);
    if (i === 9) return hex(mode === 'dark' ? Math.min(0.9, s.L + 0.04) : Math.max(0.35, s.L - 0.07), s.C, s.H);
    return hex(L, s.C * AF[i], s.H);
  });
}
function status(name, mode) {
  const s = hex2oklch(dna.seeds[name]);
  const d = mode === 'dark';
  const solid = d ? hex(Math.max(s.L, 0.58), s.C, s.H) : hex(Math.min(s.L, 0.52), s.C, s.H);
  return {
    surface: hex(d ? 0.22 : 0.965, s.C * (d ? 0.45 : 0.18), s.H), border: hex(d ? 0.4 : 0.8, s.C * 0.55, s.H),
    solid, hover: hex(d ? Math.max(s.L, 0.58) + 0.05 : Math.min(s.L, 0.52) - 0.06, s.C, s.H), text: hex(d ? 0.8 : 0.42, s.C * 0.85, s.H)
  };
}

/* ---- traits ---- */
const T = dna.traits;
const radius = { sharp: [0, 2, 2, 2], subtle: [4, 6, 10, 12], rounded: [8, 12, 16, 20], pill: [999, 14, 20, 24] }[T.corners]; // badge, control, surface, overlay
const motion = { none: [0, 0, 0, 'linear'], crisp: [80, 140, 160, 'cubic-bezier(.2,0,0,1)'], fluid: [140, 240, 320, 'cubic-bezier(.22,1,.36,1)'], spring: [160, 280, 380, 'cubic-bezier(.34,1.56,.64,1)'] }[T.motion];
const density = { compact: [1.875, 2.125, 2.5, 0.75], comfortable: [2, 2.375, 2.75, 1], spacious: [2.25, 2.75, 3.25, 1.25] }[T.density];
const surface = {
  hairline: { ctl: 'none', srf: 'none', pop: '0 12px 32px -8px rgba(0,0,0,.45)', mod: '0 28px 72px -12px rgba(0,0,0,.6)', bw: '1px', cardBorder: 'var(--border-subtle)' },
  'flat-tonal': { ctl: 'none', srf: 'none', pop: '0 8px 24px -8px rgba(0,0,0,.35)', mod: '0 24px 64px -12px rgba(0,0,0,.5)', bw: '0px', cardBorder: 'transparent' },
  'soft-elevated': { ctl: '0 1px 2px rgba(0,0,0,.3)', srf: '0 4px 14px -4px rgba(0,0,0,.4)', pop: '0 12px 32px -8px rgba(0,0,0,.5)', mod: '0 28px 72px -12px rgba(0,0,0,.6)', bw: '1px', cardBorder: 'var(--border-subtle)' },
  'hard-offset': { ctl: '2px 2px 0 var(--border-strong)', srf: '3px 3px 0 var(--border-strong)', pop: '5px 5px 0 var(--border-strong)', mod: '8px 8px 0 var(--border-strong)', bw: '1px', cardBorder: 'var(--border-strong)' },
  glass: { ctl: 'none', srf: '0 8px 24px -8px rgba(0,0,0,.3)', pop: '0 12px 32px -8px rgba(0,0,0,.4)', mod: '0 28px 72px -12px rgba(0,0,0,.5)', bw: '1px', cardBorder: 'var(--border-subtle)' }
}[T.surface];

function modeBlock(mode) {
  const n = neutral(mode), a = accentScale(mode);
  const st = { info: status('info', mode), danger: status('danger', mode), success: status('success', mode), warning: status('warning', mode) };
  const d = mode === 'dark';
  const raw = [
    ...n.map((v, i) => `--raw-neutral-${i + 1}: ${v};`), ...a.map((v, i) => `--raw-accent-${i + 1}: ${v};`),
    ...Object.entries(st).flatMap(([k, o]) => Object.entries(o).map(([p, v]) => `--raw-${k}-${p}: ${v};`))
  ];
  const t2 = `
  --bg-canvas: var(--raw-neutral-1);
  --bg-subtle: var(--raw-neutral-2);
  --bg-surface: ${d ? 'var(--raw-neutral-2)' : '#ffffff'};
  --bg-sunken: ${d ? 'var(--raw-neutral-1)' : 'var(--raw-neutral-3)'};
  --bg-inverse: var(--raw-neutral-12);
  --bg-interactive: var(--raw-neutral-3);
  --bg-interactive-hover: var(--raw-neutral-4);
  --bg-interactive-active: var(--raw-neutral-5);
  --bg-scrim: ${d ? 'rgba(2,3,6,.7)' : 'rgba(18,20,28,.45)'};
  --fg-default: var(--raw-neutral-12);
  --fg-muted: var(--raw-neutral-11);
  --fg-subtle: ${d ? 'var(--raw-neutral-10)' : 'var(--raw-neutral-9)'};
  --fg-inverse: var(--raw-neutral-1);
  --fg-link: var(--raw-accent-11);
  --accent-solid: var(--raw-accent-9);
  --accent-solid-hover: var(--raw-accent-10);
  --accent-subtle: var(--raw-accent-3);
  --accent-subtle-hover: var(--raw-accent-4);
  --accent-border: var(--raw-accent-7);
  --accent-text: var(--raw-accent-11);
  --accent-on-solid: ${onSolid(a[8])};
${['info', 'danger', 'success', 'warning'].map((k) => `  --${k}-surface: var(--raw-${k}-surface);\n  --${k}-border: var(--raw-${k}-border);\n  --${k}-solid: var(--raw-${k}-solid);\n  --${k}-hover: var(--raw-${k}-hover);\n  --${k}-text: var(--raw-${k}-text);\n  --${k}-on-solid: ${d && k === 'warning' ? '#14110a' : '#ffffff'};`).join('\n')}
  --border-subtle: var(--raw-neutral-6);
  --border-default: var(--raw-neutral-7);
  --border-hover: var(--raw-neutral-8);
  --border-strong: ${d ? 'var(--raw-neutral-8)' : 'var(--raw-neutral-12)'};
  --border-focus: var(--raw-accent-9);`;
  return { raw, t2 };
}

const dark = modeBlock('dark'), light = modeBlock('light');
const lblEditorial = T.labelStyle === 'editorial', lblMono = T.labelStyle === 'mono-caps';
const typo = dna.typography;

const tier3 = `
  /* ---- Tier 2: biçim / hareket / yoğunluk (DNA traits) ---- */
  --shadow-control: ${surface.ctl};
  --shadow-surface: ${surface.srf};
  --shadow-popover: ${surface.pop};
  --shadow-modal: ${surface.mod};
  --border-width: ${surface.bw};
  --focus-ring: 0 0 0 2px var(--bg-canvas), 0 0 0 4px var(--border-focus);

  --font-heading: ${typo.heading};
  --font-body: ${typo.body};
  --font-mono: ${typo.mono};
  --heading-weight: ${/Instrument|Playfair|DM Serif/i.test(typo.heading) ? 400 : 600};
  --heading-tracking: -0.015em;
  --label-font: ${lblEditorial ? 'var(--font-heading)' : lblMono ? 'var(--font-mono)' : 'var(--font-body)'};
  --label-style: ${lblEditorial ? 'italic' : 'normal'};
  --label-transform: ${lblMono ? 'uppercase' : 'none'};
  --label-tracking: ${lblMono ? '0.06em' : lblEditorial ? '0.005em' : '0.01em'};
  --label-size: ${lblEditorial ? '1rem' : '0.75rem'};

  --radius-badge: ${radius[0]}px;
  --radius-control: ${radius[1]}px;
  --radius-surface: ${radius[2]}px;
  --radius-overlay: ${radius[3]}px;
  --control-h-sm: ${f(density[0])}rem;
  --control-h-md: ${f(density[1])}rem;
  --control-h-lg: ${f(density[2])}rem;
  --space-card: ${f(1.25 * density[3])}rem;
  --space-dialog: ${f(1.5 * density[3])}rem;
  --space-section: ${f(2.5 * density[3])}rem;

  --duration-fast: ${motion[0]}ms;
  --duration-normal: ${motion[1]}ms;
  --duration-overlay: ${motion[2]}ms;
  --ease-default: ${motion[3]};
  --motion-press-transform: ${T.motion === 'none' ? 'none' : T.motion === 'crisp' ? 'translate(1px, 1px)' : 'scale(.98)'};
  --motion-hover-transform: ${T.motion === 'fluid' || T.motion === 'spring' ? 'translateY(-2px)' : 'none'};

  /* ---- Tier 3: bileşen sözleşmesi (yalnız Tier 2'ye bağlanır) ---- */
  --btn-radius: var(--radius-control);
  --btn-font: var(--font-body);
  --btn-weight: 600;
  --btn-primary-bg: ${T.ctaStrategy === 'accent' ? 'var(--accent-solid)' : T.ctaStrategy === 'tinted' ? 'var(--accent-subtle)' : 'var(--fg-default)'};
  --btn-primary-bg-hover: ${T.ctaStrategy === 'accent' ? 'var(--accent-solid-hover)' : T.ctaStrategy === 'tinted' ? 'var(--accent-subtle-hover)' : 'color-mix(in oklab, var(--fg-default) 86%, var(--bg-canvas))'};
  --btn-primary-fg: ${T.ctaStrategy === 'accent' ? 'var(--accent-on-solid)' : T.ctaStrategy === 'tinted' ? 'var(--accent-text)' : 'var(--bg-canvas)'};
  --btn-primary-border: transparent;
  --btn-primary-shadow: var(--shadow-control);
  --btn-secondary-bg: var(--bg-interactive);
  --btn-secondary-bg-hover: var(--bg-interactive-hover);
  --btn-secondary-fg: var(--fg-default);
  --btn-secondary-border: var(--border-default);
  --btn-ghost-bg-hover: var(--bg-interactive);
  --btn-ghost-fg: var(--fg-muted);
  --btn-danger-bg: var(--danger-surface);
  --btn-danger-fg: var(--danger-text);
  --btn-danger-border: var(--danger-border);

  --card-bg: var(--bg-surface);
  --card-fg: var(--fg-default);
  --card-border: ${surface.cardBorder};
  --card-shadow: var(--shadow-surface);
  --card-radius: var(--radius-surface);
  --card-padding: var(--space-card);

  --input-bg: var(--bg-sunken);
  --input-fg: var(--fg-default);
  --input-placeholder: var(--fg-subtle);
  --input-border: var(--border-default);
  --input-border-hover: var(--border-hover);
  --input-border-focus: var(--border-focus);
  --input-radius: var(--radius-control);

  --control-track-bg: var(--bg-interactive-hover);
  --control-checked-bg: ${T.ctaStrategy === 'ink' ? 'var(--fg-default)' : 'var(--accent-solid)'};
  --control-thumb-bg: var(--bg-canvas);

  --nav-bg: ${{ canvas: 'var(--bg-canvas)', surface: 'var(--bg-surface)', inverse: 'var(--bg-inverse)', tinted: 'var(--accent-subtle)' }[T.navStyle]};
  --nav-fg: ${T.navStyle === 'inverse' ? 'var(--fg-inverse)' : 'var(--fg-default)'};
  --nav-fg-muted: ${T.navStyle === 'inverse' ? 'color-mix(in oklab, var(--fg-inverse) 70%, transparent)' : 'var(--fg-muted)'};
  --nav-fg-faint: ${T.navStyle === 'inverse' ? 'color-mix(in oklab, var(--fg-inverse) 45%, transparent)' : 'var(--fg-subtle)'};
  --nav-border: var(--border-subtle);
  --nav-item-hover-bg: var(--bg-interactive);
  --nav-item-active-bg: ${T.navStyle === 'inverse' ? 'var(--accent-solid)' : 'var(--bg-interactive-hover)'};
  --nav-item-active-fg: ${T.navStyle === 'inverse' ? 'var(--accent-on-solid)' : 'var(--fg-default)'};
  --nav-active-mark: var(--accent-solid);

  --dialog-bg: var(--bg-surface);
  --dialog-border: var(--border-default);
  --dialog-shadow: var(--shadow-modal);
  --dialog-radius: var(--radius-overlay);
  --popover-bg: var(--bg-surface);
  --popover-border: var(--border-default);
  --popover-shadow: var(--shadow-popover);
  --popover-radius: var(--radius-overlay);
  --popover-item-hl-bg: var(--bg-interactive);
  --badge-bg: var(--bg-interactive);
  --badge-fg: var(--fg-muted);
  --badge-border: var(--border-subtle);
  --badge-radius: var(--radius-badge);
  --tabs-indicator: var(--accent-solid);
  --overlay-badge-bg: rgba(10, 12, 18, .82);
  --overlay-badge-fg: #f3f4f8;

  /* ---- uygulama adları (bileşen CSS'i bunları kullanır) ---- */
  --bg: var(--bg-canvas);
  --surface: var(--bg-surface); --surface-2: var(--bg-subtle); --surface-3: var(--bg-interactive); --surface-4: var(--bg-interactive-hover);
  --line: var(--border-subtle); --line-strong: var(--border-default); --ink: var(--border-strong);
  --text: var(--fg-default); --text-2: var(--fg-muted); --text-3: var(--fg-subtle);
  --accent: var(--accent-solid); --accent-ink: var(--accent-on-solid);
  --accent-soft: color-mix(in oklab, var(--accent-solid) 14%, var(--bg-surface));
  --accent-line: color-mix(in oklab, var(--accent-solid) 55%, transparent);
  --scrim: var(--bg-scrim);
  --shadow-1: var(--shadow-control); --shadow-2: var(--shadow-surface); --shadow-3: var(--shadow-popover);
  --danger-solid-legacy: var(--danger-solid); --on-solid: #fff;
  --badge-bg-photo: var(--overlay-badge-bg); --badge-fg-photo: var(--overlay-badge-fg);
  --r-xs: var(--radius-badge); --r-sm: var(--radius-control); --r-md: var(--radius-control); --r-lg: var(--radius-surface); --r-xl: var(--radius-overlay);
  --ease: var(--ease-default); --ease-in-out: var(--ease-default);
  --t-fast: var(--duration-fast); --t-med: var(--duration-normal); --t-slow: var(--duration-overlay);
  --font-display: var(--font-heading);
  --glow: transparent; --bar-h: 56px; --side-w: 236px; --poster-ratio: 2/3;
  --st-watching: var(--info-solid); --st-planned: var(--fg-subtle); --st-completed: var(--success-solid);
  --st-paused: var(--warning-solid); --st-dropped: var(--danger-solid); --st-other: color-mix(in oklab, var(--info-solid) 55%, var(--danger-solid));`;

/* ---- DSV dışa aktarımı (theme/<slug>.css) varsa birincil mod onun birebir değerleriyle yazılır ----
   Design System Viewer'ın derlediği Tier 1/2/3 kaynak kabul edilir; üreteç yalnız DSV'de olmayan
   uygulama belirteçlerini (takma adlar, durum renkleri, ikincil tema) ekler. */
const decls = (css) => { const m = new Map(); for (const [, k, v] of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) m.set(k, v.trim()); return m; };
const dsvPath = path.join(root, 'theme', `${dna.slug}.css`);
const dsv = fs.existsSync(dsvPath) ? decls(fs.readFileSync(dsvPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')) : null;
const prim = dna.mode === 'dark' ? dark : light, sec = dna.mode === 'dark' ? light : dark;
const appExtras = dsv ? `
  --label-style: normal;
  --label-size: 0.6875rem;
  --popover-item-hl-bg: var(--popover-item-highlighted-bg);
  --overlay-badge-bg: rgba(8, 10, 15, .82);` : '';
let primary;
if (dsv) {
  const gen = decls(`${prim.raw.join('\n')}${prim.t2}${tier3}${appExtras}`);
  const own = [...gen].filter(([k]) => !dsv.has(k) || /^--(label-style|label-size)$/.test(k));
  primary = `  /* DSV: theme/${dna.slug}.css (Tier 1 / 2 / 3, birebir) */
  ${[...dsv].map(([k, v]) => `${k}: ${v};`).join('\n  ')}
  /* Uygulama belirteçleri (DSV'de yok; Tier 2/3'e bağlı) */
  ${own.map(([k, v]) => `${k}: ${v};`).join('\n  ')}`;
} else {
  primary = `  /* Tier 1 */
  ${prim.raw.join('\n  ')}
  /* Tier 2 */${prim.t2}
${tier3}`;
}
const ov = dna.overrides || {};
const ovBlock = (m) => Object.entries(ov[m] || {}).map(([k, v]) => `\n  ${k}: ${v};`).join('');

const out = `/* ============================================================
   ÜRETİLDİ — düzenleme: src/renderer/theme/dna.json${dsv ? ` + theme/${dna.slug}.css (DSV)` : ''}, sonra: node scripts/gen-theme.js
   DNA: ${dna.name} (${dna.slug}) · ${T.surface} · ${T.ctaStrategy} CTA · ${T.navStyle} nav · ${T.corners} · ${T.motion} · ${T.labelStyle}
   Tier 1 (--raw-*) → Tier 2 (anlamsal roller) → Tier 3 (bileşen sözleşmesi)
   ============================================================ */
:root, :root[data-theme="${dna.mode}"] {
  color-scheme: ${dna.mode};
${primary}${ovBlock(dna.mode)}
}
:root[data-theme="${dna.mode === 'dark' ? 'light' : 'dark'}"] {
  color-scheme: ${dna.mode === 'dark' ? 'light' : 'dark'};
  ${sec.raw.join('\n  ')}${sec.t2}${dsv && dna.mode === 'dark' ? `
  --shadow-popover: 0 8px 24px -8px rgba(20, 22, 30, .22);
  --shadow-modal: 0 24px 64px -12px rgba(20, 22, 30, .3);
  --overlay-badge-bg: rgba(10, 12, 18, .82);` : `
  --overlay-badge-bg: rgba(10, 12, 18, .82);`}${ovBlock(dna.mode === 'dark' ? 'light' : 'dark')}
}
`;
fs.writeFileSync(path.join(root, 'css', 'tokens.css'), out);
console.log('tokens.css üretildi:', dna.name, dsv ? '(DSV birebir)' : '');
