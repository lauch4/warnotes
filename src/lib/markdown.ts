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
