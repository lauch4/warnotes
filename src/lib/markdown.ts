import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import { convertFileSrc } from "@tauri-apps/api/core";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import nginx from "highlight.js/lib/languages/nginx";
import plaintext from "highlight.js/lib/languages/plaintext";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

// Solo los lenguajes de uso diario (sysadmin/DevOps): el bundle queda chico.
for (const [name, lang] of Object.entries({
  bash, css, diff, dockerfile, go, ini, java, javascript, json, nginx, plaintext,
  powershell, python, rust, shell, sql, typescript, xml, yaml,
})) {
  hljs.registerLanguage(name, lang);
}
hljs.registerAliases(["sh", "zsh", "console"], { languageName: "bash" });
hljs.registerAliases(["yml"], { languageName: "yaml" });
hljs.registerAliases(["toml", "conf"], { languageName: "ini" });
hljs.registerAliases(["html"], { languageName: "xml" });

const md = new MarkdownIt({
  html: true,
  linkify: true,
  // Un Enter es un salto de línea, como se ve al escribir (en CommonMark puro se juntan las líneas).
  breaks: true,
  highlight: (code, lang) => {
    const l = lang.trim().toLowerCase();
    if (l && hljs.getLanguage(l)) {
      try {
        return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
      } catch {
        /* sin resaltado */
      }
    }
    return "";
  },
});

const SPECIAL = /^@(note|tag|attachment)\//;

/**
 * Notable acepta links con espacios: [x](@note/Mi nota.md). CommonMark no,
 * así que se codifican los espacios (sin tocar un título "entre comillas").
 */
const SPECIAL_LINK = /\]\((@(?:note|tag|attachment)\/[^)\n]*)\)/g;
const encodeSpecialLinks = (src: string) =>
  src.replace(SPECIAL_LINK, (_m, target: string) => `](${target.replace(/ (?![\"'(])/g, "%20")})`);

export const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Separa "@note/x" en tipo y destino; null si es un link común. */
export function parseSpecialHref(href: string): { kind: "note" | "tag" | "attachment"; target: string } | null {
  const m = SPECIAL.exec(href);
  if (!m) return null;
  return { kind: m[1] as "note" | "tag" | "attachment", target: decode(href.slice(m[0].length)) };
}

/** Slug como GitHub (y como Notable): "## Configuración: proxy" → "configuración-proxy". */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** Para comparar anchors escritos a mano: sin tildes, sin signos, sin mayúsculas. */
const foldAnchor = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/** Un anchor por título; los repetidos llevan "-1", "-2"… como en GitHub. */
function anchorHeadings(root: ParentNode, attr: "id" | "data-anchor") {
  const seen = new Map<string, number>();
  for (const h of root.querySelectorAll(HEADINGS)) {
    const base = slugify(h.textContent ?? "");
    if (!base || h.hasAttribute(attr)) continue;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    h.setAttribute(attr, n ? `${base}-${n}` : base);
  }
}

/**
 * Destino de un link "#algo" dentro de la nota. Primero exacto; si no, tolerante a tildes,
 * mayúsculas y signos, porque los índices escritos a mano no siempre siguen el slug.
 */
export function findAnchor(root: ParentNode, hash: string): HTMLElement | null {
  const target = decode(hash.replace(/^#/, "")).trim();
  if (!target) return null;
  const els = [...root.querySelectorAll<HTMLElement>("[data-anchor], [id], a[name]")];
  const names = (el: HTMLElement) => [el.dataset.anchor, el.id, el.getAttribute("name")].filter((s): s is string => !!s);
  const exact = els.find((el) => names(el).includes(target));
  if (exact) return exact;
  const want = foldAnchor(target);
  if (!want) return null;
  return (
    els.find((el) => names(el).some((n) => foldAnchor(n) === want)) ??
    [...root.querySelectorAll<HTMLElement>(HEADINGS)].find((h) => foldAnchor(h.textContent ?? "") === want) ??
    null
  );
}

/** Las imágenes de la vista previa en el orden del texto, incluidas las web que no se cargan. */
export const PREVIEW_IMAGES = ".preview img, .preview .remote-media[data-img]";

/** http(s)://, ftp:// o //host: contenido de internet. */
const REMOTE = /^(?:(?:https?|ftp):)?\/\//i;
const REMOTE_KIND: Record<string, string> = { img: "Web image", video: "Web video", audio: "Web audio" };
const NOT_LOADED = "Not loaded: WarNotes doesn't connect to the internet to show a note.";

/**
 * WarNotes no se conecta a internet para mostrar una nota: una imagen, video o audio de la web
 * queda como un link que se abre en el navegador (al hacer clic). El CSP de tauri.conf.json lo
 * bloquearía igual; esto es para que se vea qué había ahí.
 */
function unloadRemoteMedia(root: DocumentFragment) {
  // Un <source srcset> web (adentro de <picture>) le ganaría a la imagen local de respaldo.
  for (const s of root.querySelectorAll("source[srcset]")) {
    if (s.getAttribute("srcset")!.includes("//")) s.remove();
  }
  for (const el of root.querySelectorAll("img, video, audio")) {
    // Un poster o un srcset web también se bajarían.
    if ((el.getAttribute("srcset") ?? "").includes("//")) el.removeAttribute("srcset");
    if (REMOTE.test(el.getAttribute("poster")?.trim() ?? "")) el.removeAttribute("poster");
    const sources = [el, ...el.querySelectorAll("source")]
      .map((node) => ({ node, src: node.getAttribute("src")?.trim() ?? "" }))
      .filter((s) => s.src);
    const remote = sources.filter((s) => REMOTE.test(s.src));
    if (remote.length === 0) continue;
    if (remote.length < sources.length) {
      // Hay una fuente local (un adjunto): se queda esa y se sacan las de la web.
      for (const s of remote) {
        if (s.node === el) el.removeAttribute("src");
        else s.node.remove();
      }
      continue;
    }
    const url = remote[0].src;
    const href = url.startsWith("//") ? `https:${url}` : url;
    // Link solo si se puede abrir y no está ya adentro de otro link (un badge: el link de afuera manda).
    const clickable = /^https?:/i.test(href) && !el.closest("a");
    const label = clickable ? document.createElement("a") : document.createElement("span");
    label.className = "remote-media";
    // Sigue contando como imagen: "Resize" ubica la imagen N del texto por su posición.
    if (el.tagName === "IMG") label.setAttribute("data-img", "");
    if (clickable) label.setAttribute("href", href);
    label.title = clickable ? `${NOT_LOADED} Click to open it in your browser.` : `${NOT_LOADED} (${url})`;
    const name = el.getAttribute("alt")?.trim() || el.getAttribute("title")?.trim() || url;
    label.textContent = `${REMOTE_KIND[el.tagName.toLowerCase()]}: ${name}`;
    el.replaceWith(label);
  }
}

/**
 * forExport: para HTML/PDF. Las imágenes quedan como @attachment/ (el backend las
 * incrusta) y los links internos (@note/, @tag/) pasan a texto, porque afuera no existen.
 */
export function renderMarkdown(src: string, attachmentsDir: string, opts: { forExport?: boolean } = {}): string {
  let html = md.render(encodeSpecialLinks(src));

  // Task lists de GFM: "- [ ] algo" / "- [x] algo".
  html = html.replace(
    /<li>(<p>)?\[([ xX])\]\s/g,
    (_m, p: string | undefined, c: string) =>
      `<li class="task">${p ?? ""}<input type="checkbox" disabled${c === " " ? "" : " checked"}> `,
  );

  // Sanitizar ANTES de agregar URLs del asset protocol: el HTML de una nota nunca ejecuta código.
  const clean = DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form"] });

  const tpl = document.createElement("template");
  tpl.innerHTML = clean;
  // Anchors de los títulos, para los índices "[x](#título)". En la app van como data-anchor
  // (un id podría chocar con los de la interfaz); en HTML/PDF como id, que es lo estándar.
  anchorHeadings(tpl.content, opts.forExport ? "id" : "data-anchor");
  unloadRemoteMedia(tpl.content);
  if (opts.forExport) {
    for (const a of tpl.content.querySelectorAll("a")) {
      const special = parseSpecialHref(a.getAttribute("href") ?? "");
      if (special) a.replaceWith(...a.childNodes);
    }
    return tpl.innerHTML;
  }
  for (const el of tpl.content.querySelectorAll<HTMLImageElement | HTMLVideoElement | HTMLSourceElement>(
    "img, video[src], source[src], audio[src]",
  )) {
    const special = parseSpecialHref(el.getAttribute("src") ?? "");
    if (special?.kind === "attachment") {
      el.setAttribute("src", convertFileSrc(`${attachmentsDir}/${special.target}`));
    }
  }
  for (const a of tpl.content.querySelectorAll("a")) {
    a.classList.add(parseSpecialHref(a.getAttribute("href") ?? "") ? "link-internal" : "link-external");
  }
  addCopyButtons(tpl.content);
  return tpl.innerHTML;
}

// Íconos de lucide (los mismos de la barra), en texto porque la vista previa es HTML suelto.
const icon = (cls: string, body: string) =>
  `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const COPY_ICONS =
  icon("ic-copy", '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>') +
  icon("ic-done", '<path d="M20 6 9 17l-5-5"/>');

/**
 * Botón de copiar arriba a la derecha de cada bloque de código. Va después de sanitizar (es
 * nuestro) y solo en la app: el HTML/PDF exportado no lo lleva. NoteView atiende el clic.
 */
function addCopyButtons(root: DocumentFragment) {
  for (const pre of root.querySelectorAll("pre")) {
    const wrap = document.createElement("div");
    wrap.className = "code-block";
    pre.replaceWith(wrap);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "code-copy";
    btn.title = "Copy";
    btn.setAttribute("aria-label", "Copy code");
    btn.innerHTML = COPY_ICONS;
    wrap.append(pre, btn);
  }
}

/** El texto del bloque de código, sin el salto de línea final que agrega markdown. */
export const codeBlockText = (btn: Element): string =>
  (btn.closest(".code-block")?.querySelector("pre")?.textContent ?? "").replace(/\n$/, "");
