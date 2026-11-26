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
export const PREVIEW_IMAGES = ".preview img, .preview a.remote-media[data-img]";

/** http(s)://, ftp:// o //host: contenido de internet. */
const REMOTE = /^(?:(?:https?|ftp):)?\/\//i;
const REMOTE_KIND: Record<string, string> = { img: "Web image", video: "Web video", audio: "Web audio" };

/**
 * WarNotes no se conecta a internet para mostrar una nota: una imagen, video o audio de la web
 * queda como un link que se abre en el navegador (al hacer clic). El CSP de tauri.conf.json lo
 * bloquearía igual; esto es para que se vea qué había ahí.
 */
function unloadRemoteMedia(root: DocumentFragment) {
  for (const el of root.querySelectorAll("img, video, audio")) {
    const sources = [el.getAttribute("src"), ...[...el.querySelectorAll("source")].map((s) => s.getAttribute("src"))];
    const url = sources.find((s) => s && REMOTE.test(s.trim()))?.trim();
    if (!url) {
      // Sin src remoto, pero un srcset o un poster también se bajarían.
      if ((el.getAttribute("srcset") ?? "").includes("//")) el.removeAttribute("srcset");
      if (REMOTE.test(el.getAttribute("poster") ?? "")) el.removeAttribute("poster");
      continue;
    }
    const a = document.createElement("a");
    a.className = "remote-media";
    // Sigue contando como imagen: "Resize" ubica la imagen N del texto por su posición.
    if (el.tagName === "IMG") a.setAttribute("data-img", "");
    a.setAttribute("href", url.startsWith("//") ? `https:${url}` : url);
    a.title = "Not loaded: WarNotes doesn't connect to the internet to show a note. Click to open it in your browser.";
    const label = (el.getAttribute("alt") ?? el.getAttribute("title") ?? "").trim();
    a.textContent = `${REMOTE_KIND[el.tagName.toLowerCase()]}: ${label || url}`;
    el.replaceWith(a);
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
  return tpl.innerHTML;
}
