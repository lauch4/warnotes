// Paletas estilo perfiles de terminal (GNOME Terminal, xterm…) para el tema Custom.
// La base (Dark, Aero…) pone superficies, degradados y fuentes; la paleta pone los colores.
// Como en la terminal: sobre bases oscuras se usan los "bright", sobre claras los "normal".

import type { Theme } from "./types";
import { CODE_FONTS, TEXT_FONTS, findFont } from "./fonts";

interface Ansi {
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  orange: string;
}

export interface Palette {
  id: string;
  label: string;
  hint: string;
  normal: Ansi;
  bright: Ansi;
}

export const PALETTES: Palette[] = [
  {
    id: "xterm",
    label: "XTerm",
    hint: "Vivid, classic xterm",
    normal: { red: "#cd0000", green: "#00a800", yellow: "#b8a800", blue: "#0000ee", magenta: "#cd00cd", cyan: "#00a8a8", orange: "#d75f00" },
    bright: { red: "#ff3b3b", green: "#3bff3b", yellow: "#ffff3b", blue: "#6c6cff", magenta: "#ff3bff", cyan: "#3bffff", orange: "#ff8f3b" },
  },
  {
    id: "tango",
    label: "Tango",
    hint: "GNOME Terminal default",
    normal: { red: "#cc0000", green: "#4e9a06", yellow: "#c4a000", blue: "#3465a4", magenta: "#75507b", cyan: "#06989a", orange: "#ce5c00" },
    bright: { red: "#ef2929", green: "#8ae234", yellow: "#fce94f", blue: "#729fcf", magenta: "#ad7fa8", cyan: "#34e2e2", orange: "#fcaf3e" },
  },
  {
    id: "linux",
    label: "Linux console",
    hint: "The VGA text console",
    normal: { red: "#aa0000", green: "#00aa00", yellow: "#aa5500", blue: "#0000aa", magenta: "#aa00aa", cyan: "#00aaaa", orange: "#aa5500" },
    bright: { red: "#ff5555", green: "#55ff55", yellow: "#ffff55", blue: "#5555ff", magenta: "#ff55ff", cyan: "#55ffff", orange: "#ffaa55" },
  },
  {
    id: "solarized",
    label: "Solarized",
    hint: "Low contrast, precise hues",
    normal: { red: "#dc322f", green: "#859900", yellow: "#b58900", blue: "#268bd2", magenta: "#d33682", cyan: "#2aa198", orange: "#cb4b16" },
    bright: { red: "#e8504d", green: "#9db300", yellow: "#d4a20e", blue: "#3fa0e6", magenta: "#e2559a", cyan: "#3fbdb1", orange: "#e0642c" },
  },
  {
    id: "pastel",
    label: "Pastel",
    hint: "Soft, light colors",
    normal: { red: "#c45c5c", green: "#5c9e4a", yellow: "#a68a2e", blue: "#4d7cc4", magenta: "#9a63b8", cyan: "#3e9a97", orange: "#c97b3d" },
    bright: { red: "#f4a6a6", green: "#b5e5a4", yellow: "#f5e3a1", blue: "#a7c7f2", magenta: "#d9b3f0", cyan: "#a6e3e0", orange: "#f7c59f" },
  },
  {
    id: "dracula",
    label: "Dracula",
    hint: "Purple and neon",
    normal: { red: "#d63c3c", green: "#2d9e4f", yellow: "#a59b1f", blue: "#7c5cc4", magenta: "#c4459b", cyan: "#2b8fa8", orange: "#c77a2c" },
    bright: { red: "#ff5555", green: "#50fa7b", yellow: "#f1fa8c", blue: "#bd93f9", magenta: "#ff79c6", cyan: "#8be9fd", orange: "#ffb86c" },
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    hint: "Warm, retro",
    normal: { red: "#9d0006", green: "#79740e", yellow: "#b57614", blue: "#076678", magenta: "#8f3f71", cyan: "#427b58", orange: "#af3a03" },
    bright: { red: "#fb4934", green: "#b8bb26", yellow: "#fabd2f", blue: "#83a598", magenta: "#d3869b", cyan: "#8ec07c", orange: "#fe8019" },
  },
  {
    id: "nord",
    label: "Nord",
    hint: "Cold, arctic",
    normal: { red: "#b0444f", green: "#6f8f57", yellow: "#b8913a", blue: "#4f6f96", magenta: "#8a5f86", cyan: "#3f8a99", orange: "#a85f3e" },
    bright: { red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b", blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", orange: "#d08770" },
  },
];

/** Colores que se pueden ajustar a mano en el perfil Custom. */
export const ROLES = [
  { id: "accent", label: "Accent (active buttons, focus)", css: "--accent" },
  { id: "folder", label: "Folders", css: "--folder" },
  { id: "pin", label: "Pin", css: "--pin" },
  { id: "fav", label: "Favorite", css: "--fav" },
  { id: "link", label: "Links", css: "--link" },
  { id: "code", label: "Inline code", css: "--syn-code" },
] as const;

export type RoleId = (typeof ROLES)[number]["id"];

export interface CustomTheme {
  base: Theme;
  /** "" = los colores propios de la base. */
  palette: string;
  overrides: Partial<Record<RoleId, string>>;
  /** Fuentes (ids de lib/fonts.ts); ausente o "" = las de la base. */
  fontText?: string;
  fontCode?: string;
}

export const DEFAULT_CUSTOM: CustomTheme = { base: "warnotes", palette: "", overrides: {} };

export const DARK_BASES: Theme[] = ["warnotes", "dark", "aero-dark", "og"];

/** Todas las variables que el perfil Custom puede pisar (para limpiarlas al volver a un tema fijo). */
export const PALETTE_VARS = [
  "--accent",
  "--accent-soft",
  "--link",
  "--folder",
  "--pin",
  "--fav",
  "--ok",
  "--warn",
  "--mark-bg",
  "--syn-keyword",
  "--syn-string",
  "--syn-number",
  "--syn-func",
  "--syn-type",
  "--syn-code",
  "--font-ui",
  "--font-mono",
];

function rgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Colores ANSI de una paleta según la base (bright en oscuras, normal en claras). */
export function swatches(p: Palette, base: Theme): Ansi {
  return DARK_BASES.includes(base) ? p.bright : p.normal;
}

/** Variables CSS del perfil Custom (se aplican encima de la base). */
export function customVars(c: CustomTheme): Record<string, string> {
  const vars: Record<string, string> = {};
  const p = PALETTES.find((x) => x.id === c.palette);
  if (p) {
    const a = swatches(p, c.base);
    Object.assign(vars, {
      "--accent": a.blue,
      "--link": a.blue,
      "--folder": a.yellow,
      "--pin": a.orange,
      "--fav": a.yellow,
      "--ok": a.green,
      "--warn": a.red,
      "--syn-keyword": a.magenta,
      "--syn-string": a.green,
      "--syn-number": a.cyan,
      "--syn-func": a.blue,
      "--syn-type": a.yellow,
      "--syn-code": a.orange,
    });
  }
  for (const r of ROLES) {
    const v = c.overrides[r.id];
    if (v) vars[r.css] = v;
  }
  if (vars["--accent"]) vars["--accent-soft"] = rgba(vars["--accent"], 0.28);
  if (vars["--fav"]) vars["--mark-bg"] = rgba(vars["--fav"], 0.35);
  const text = findFont(TEXT_FONTS, c.fontText);
  const code = findFont(CODE_FONTS, c.fontCode);
  if (text) vars["--font-ui"] = text.family;
  if (code) vars["--font-mono"] = code.family;
  return vars;
}
