// Adjuntos dentro del markdown: qué se inserta al soltar/pegar, y cómo se cambia
// el ancho de una imagen (redimensionar tipo Word desde la vista previa).

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const VIDEO = /\.(mp4|webm|ogv|mov|m4v)$/i;

export const isImage = (name: string) => IMAGE.test(name);
export const isVideo = (name: string) => VIDEO.test(name);

const URL_ESCAPES: Record<string, string> = { "%": "%25", " ": "%20", "(": "%28", ")": "%29" };
/** "Mi foto (2).png" -> "@attachment/Mi%20foto%20%282%29.png": un link de markdown no admite espacios,
 *  y un paréntesis suelto lo cierra. */
export const attachmentUrl = (name: string) => `@attachment/${name.replace(/[% ()]/g, (c) => URL_ESCAPES[c])}`;

const stem = (name: string) => name.replace(/\.[^.]+$/, "");
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** Texto a insertar para un adjunto: imagen, video con reproductor o link. */
export function attachmentSnippet(name: string): string {
  if (isImage(name)) return `![${stem(name)}](${attachmentUrl(name)})`;
  if (isVideo(name)) return `<video src="${attachmentUrl(name)}" controls width="640"></video>`;
  return `[${name}](${attachmentUrl(name)})`;
}

/** Rangos de código (bloques ``` y `inline`): ahí una "imagen" es texto, no imagen. */
function codeRanges(md: string): [number, number][] {
  const ranges: [number, number][] = [];
  let pos = 0;
  let fenceStart: number | null = null;
  for (const line of md.split("\n")) {
    const start = pos;
    pos += line.length + 1;
    if (/^\s*(```|~~~)/.test(line)) {
      if (fenceStart === null) fenceStart = start;
      else {
        ranges.push([fenceStart, pos]);
        fenceStart = null;
      }
      continue;
    }
    if (fenceStart !== null) continue;
    for (const m of line.matchAll(/`[^`\n]*`/g)) ranges.push([start + m.index!, start + m.index! + m[0].length]);
  }
  if (fenceStart !== null) ranges.push([fenceStart, md.length]);
  return ranges;
}

// El destino puede traer paréntesis propios ("foto (2).png").
const IMG_RE = /!\[([^\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))+?)(?:\s+"([^"\n]*)")?\)|<img\b[^>]*>/gi;

/** Imágenes del markdown en orden de aparición (el mismo orden que los <img> de la vista previa). */
function imageMatches(md: string) {
  const code = codeRanges(md);
  return [...md.matchAll(IMG_RE)].filter((m) => !code.some(([a, b]) => m.index! >= a && m.index! < b));
}

/**
 * Cambia el ancho de la imagen número `index`. width = null vuelve al tamaño original.
 * `![alt](src)` pasa a `<img src alt width>` (Notable también lo muestra).
 */
export function setImageWidth(md: string, index: number, width: number | null): string {
  const m = imageMatches(md)[index];
  if (!m) return md;
  const [whole, alt, src] = m;
  let next: string;
  if (whole.startsWith("!")) {
    if (width === null) return md;
    next = `<img src="${src.trim()}" alt="${escAttr(alt ?? "")}" width="${width}">`;
  } else {
    let tag = whole.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    if (width !== null) tag = tag.replace(/\s*\/?>$/, (end) => ` width="${width}"${end.includes("/") ? " />" : ">"}`);
    next = tag;
  }
  let out = md.slice(0, m.index!) + next + md.slice(m.index! + whole.length);
  // Un <img> solo en su línea, al principio de un bloque, abre un bloque HTML que se
  // traga las líneas siguientes hasta una línea en blanco: se agrega esa línea en blanco.
  const start = out.lastIndexOf("\n", m.index! - 1) + 1;
  let end = out.indexOf("\n", m.index!);
  if (end === -1) end = out.length;
  const prevLine = out.slice(out.lastIndexOf("\n", Math.max(0, start - 2)) + 1, Math.max(0, start - 1));
  const nextEnd = out.indexOf("\n", end + 1);
  const nextLine = end >= out.length ? "" : out.slice(end + 1, nextEnd === -1 ? out.length : nextEnd);
  const alone = out.slice(start, end).trim() === next;
  const startsBlock = start === 0 || prevLine.trim() === "";
  if (next.startsWith("<img") && alone && startsBlock && nextLine.trim() !== "") {
    out = out.slice(0, end) + "\n" + out.slice(end);
  }
  return out;
}
