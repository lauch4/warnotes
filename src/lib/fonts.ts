// Fuentes elegibles en Customize (perfil Custom). Todas vienen empaquetadas (@fontsource,
// licencia OFL-1.1, se importan en main.tsx): funcionan sin internet y se ven igual en
// cualquier máquina. "" = la fuente propia del tema base.

export interface FontChoice {
  id: string;
  label: string;
  /** Valor de font-family (con fallbacks). */
  family: string;
  hint: string;
}

const SANS = "system-ui, sans-serif";
const MONO = '"DejaVu Sans Mono", ui-monospace, monospace';

/** Texto: notas e interfaz (--font-ui). */
export const TEXT_FONTS: FontChoice[] = [
  { id: "plex", label: "IBM Plex Sans", family: `"IBM Plex Sans", ${SANS}`, hint: "The WarNotes default" },
  { id: "b612", label: "B612", family: `"B612", ${SANS}`, hint: "Drawn for Airbus cockpit displays" },
  { id: "inter", label: "Inter", family: `"Inter", ${SANS}`, hint: "Neutral, made for screens" },
  {
    id: "atkinson",
    label: "Atkinson Hyperlegible",
    family: `"Atkinson Hyperlegible Next", ${SANS}`,
    hint: "Similar letters made hard to confuse",
  },
  { id: "system", label: "System", family: SANS, hint: "Your desktop's own font" },
];

/** Código, editor y rótulos en mayúsculas (--font-mono). */
export const CODE_FONTS: FontChoice[] = [
  { id: "plex-mono", label: "IBM Plex Mono", family: `"IBM Plex Mono", ${MONO}`, hint: "The WarNotes default" },
  { id: "b612-mono", label: "B612 Mono", family: `"B612 Mono", ${MONO}`, hint: "The cockpit font, monospaced" },
  { id: "jetbrains", label: "JetBrains Mono", family: `"JetBrains Mono", ${MONO}`, hint: "Made for code" },
  {
    id: "atkinson-mono",
    label: "Atkinson Hyperlegible Mono",
    family: `"Atkinson Hyperlegible Mono", ${MONO}`,
    hint: "0/O and 1/l/I never look alike",
  },
  { id: "system-mono", label: "System", family: MONO, hint: "Your desktop's monospace font" },
];

export const findFont = (list: FontChoice[], id: string | undefined) => list.find((f) => f.id === id);

/** Variables CSS de las fuentes elegidas (vacío = las del tema). */
export function fontVars(text: string | undefined, code: string | undefined): Record<string, string> {
  const vars: Record<string, string> = {};
  const t = findFont(TEXT_FONTS, text);
  const c = findFont(CODE_FONTS, code);
  if (t) vars["--font-ui"] = t.family;
  if (c) vars["--font-mono"] = c.family;
  return vars;
}
