// theme.js – Light / dark theme (2026-11-28). Preference 'system' | 'light' | 'dark' lives in localStorage (THEME_KEY), the resolved value
// `dark` in state.js (setState). The CSS follows <html data-theme> (style.css), the 3D scene follows the scene palette below.
// Only declarations at module top level (modules are imported in a cycle); initTheme() is called by main.js.
// Cost in performance: zero while running. A switch = one retint of the cached materials and lights (dozens of color.set calls), no new geometry and no new draw call.
import * as THREE from 'three';
import { setState } from './state.js';

export const THEME_KEY = 'city-theme';
export const THEMES = ['system', 'light', 'dark'];
export const themePref = () => { let v = null; try { v = localStorage.getItem(THEME_KEY); } catch {} return THEMES.includes(v) ? v : 'system'; };
const systemDark = () => !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
export const resolveDark = (pref = themePref()) => (pref === 'dark' ? true : pref === 'light' ? false : systemDark());

// ---------- scene palette (Layers): a dark maquette, not a night city ----------
export const SCENE_PALETTE = {
  light: { background: '#f4f4f4', hemiGround: 0xe6e6e6, hemi: 2.1, sun: 1.5, shadow: 0.09, edge: 0x151515, edgeK: 1 },
  dark: { background: '#151515', hemiGround: 0x3a3a3a, hemi: 1.75, sun: 1.15, shadow: 0.55, edge: 0xf0f0f0, edgeK: 0.8 },
};
// color of a material in the dark theme: neutral light surfaces become dark gray, saturated building colors stay (a bit darker)
export function toneDark(hex) {
  const c = new THREE.Color(hex), hsl = {}; c.getHSL(hsl, THREE.SRGBColorSpace);
  const chroma = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b), w = Math.min(1, chroma * 2.4);
  const neutralL = hsl.l >= 0.5 ? 0.05 + 0.22 * hsl.l : Math.min(0.42, 0.16 + (0.5 - hsl.l) * 0.8), /* dark objects (Control Center) turn lighter so they do not vanish in the dark */  colorL = hsl.l * 0.86;
  return c.setHSL(hsl.h, hsl.s * (0.55 + 0.4 * w), neutralL + (colorL - neutralL) * w, THREE.SRGBColorSpace);
}
export const tone = (hex, dark) => (dark ? toneDark(hex) : new THREE.Color(hex));

// scene modules register a function that repaints them: fn(dark); the returned function unregisters it (when the scene is disposed)
const themers = new Set();
export function registerThemer(fn) { themers.add(fn); return () => themers.delete(fn); }
export const lastTheme = { dark: false };

export function applyTheme(pref = themePref()) {
  const dark = resolveDark(pref), el = document.documentElement;
  if (pref === 'system') el.removeAttribute('data-theme'); else el.dataset.theme = pref;
  lastTheme.dark = dark;
  setState({ dark });
  const t0 = performance.now(); for (const f of themers) f(dark); lastTheme.ms = performance.now() - t0;
  dispatchEvent(new Event('city-theme'));
}
export function chooseTheme(pref) { try { localStorage.setItem(THEME_KEY, pref); } catch {} applyTheme(pref); }
export function initTheme() {
  applyTheme();
  if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (themePref() === 'system') applyTheme(); });
}
