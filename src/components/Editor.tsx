import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Tag, styleTags, tags as t } from "@lezer/highlight";

interface Props {
  /** Texto con el que arranca (el editor se monta una vez por nota). */
  initial: string;
  onChange: (text: string) => void;
  autoFocus?: boolean;
  /** Nota recién creada: seleccionar el título "Untitled" para escribir encima. */
  selectTitle?: boolean;
  /** Acceso al editor (para insertar adjuntos donde está el cursor o donde se soltó). */
  onReady?: (view: EditorView | null) => void;
  /** Pegar imágenes/videos del portapapeles. */
  onPasteFiles?: (files: File[]) => void;
}

/** Los # de los títulos y los ``` que abren y cierran un bloque (no los * ni los - de cada línea). */
const structureMark = Tag.define();
const structureMarks = {
  props: [
    styleTags({
      "ATXHeading1/HeaderMark ATXHeading2/HeaderMark ATXHeading3/HeaderMark ATXHeading4/HeaderMark ATXHeading5/HeaderMark ATXHeading6/HeaderMark SetextHeading1/HeaderMark SetextHeading2/HeaderMark FencedCode/CodeMark":
        structureMark,
    }),
  ],
};

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: "1.35em", fontWeight: "700" },
  { tag: t.heading2, fontSize: "1.18em", fontWeight: "700" },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--link)" },
  { tag: t.monospace, color: "var(--syn-code)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--text-muted)" },
  // Los # de los títulos y los ``` de los bloques: en rojo, para ubicarlos de un vistazo.
  { tag: structureMark, color: "var(--md-mark)", fontWeight: "700" },
  { tag: t.quote, color: "var(--text-muted)", fontStyle: "italic" },
  { tag: t.keyword, color: "var(--syn-keyword)" },
  { tag: t.string, color: "var(--syn-string)" },
  { tag: t.comment, color: "var(--text-muted)", fontStyle: "italic" },
  { tag: [t.number, t.bool, t.atom], color: "var(--syn-number)" },
  { tag: [t.function(t.variableName), t.propertyName], color: "var(--syn-func)" },
  { tag: t.typeName, color: "var(--syn-type)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--editor-font-size, 14px)", backgroundColor: "transparent", color: "var(--text)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-content": { padding: "18px 0 60px", caretColor: "var(--text)" },
  ".cm-line": { padding: "0 28px" },
  ".cm-activeLine": { backgroundColor: "var(--bg-hover)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)", borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--accent-soft) !important",
  },
  ".cm-selectionMatch": { backgroundColor: "var(--mark-bg)" },
  ".cm-panels": { backgroundColor: "var(--menu-bg)", color: "var(--text)" },
});

/**
 * Ctrl+Shift+B: un bloque ```bash con el cursor adentro. En una línea vacía lo pone ahí; en una con
 * texto, abajo. Con texto seleccionado, envuelve esas líneas. Respeta la sangría de la línea.
 */
function insertBashBlock(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from);
  const indent = first.text.match(/^\s*/)![0];
  const open = `${indent}\`\`\`bash\n`;
  const close = `\n${indent}\`\`\``;
  let from: number, to: number, insert: string, cursor: number;
  if (!sel.empty) {
    // Una selección de líneas enteras suele terminar al principio de la línea siguiente: esa no va.
    const end = sel.to > sel.from && state.doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
    from = first.from;
    to = state.doc.lineAt(end).to;
    const body = state.sliceDoc(from, to);
    insert = open + body + close;
    cursor = from + open.length + body.length;
  } else if (first.text.trim() === "") {
    from = first.from;
    to = first.to;
    insert = open + indent + close;
    cursor = from + open.length + indent.length;
  } else {
    from = to = first.to;
    insert = `\n${open}${indent}${close}`;
    cursor = from + 1 + open.length + indent.length;
  }
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: cursor }, scrollIntoView: true, userEvent: "input" });
  return true;
}

/** Editor markdown (CodeMirror 6): funciona igual con mouse, teclado y pantallas táctiles. */
export function Editor({ initial, onChange, autoFocus, selectTitle, onReady, onPasteFiles }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onPasteRef = useRef(onPasteFiles);
  onPasteRef.current = onPasteFiles;

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(),
          drawSelection(),
          highlightActiveLine(),
          indentOnInput(),
          bracketMatching(),
          highlightSelectionMatches(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [structureMarks] }),
          syntaxHighlighting(highlight),
          keymap.of([
            { key: "Mod-Shift-b", run: insertBashBlock },
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current(u.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            paste: (e) => {
              const files = [...(e.clipboardData?.files ?? [])].filter((f) => /^(image|video)\//.test(f.type));
              if (files.length === 0 || !onPasteRef.current) return false;
              e.preventDefault();
              onPasteRef.current(files);
              return true;
            },
          }),
          theme,
        ],
      }),
    });
    if (autoFocus) {
      view.focus();
      if (selectTitle && view.state.doc.lines > 0) {
        const line = view.state.doc.line(1);
        const skip = line.text.match(/^#+\s*/)?.[0].length ?? 0;
        view.dispatch({ selection: { anchor: line.from + skip, head: line.to } });
      }
    }
    onReady?.(view);
    return () => {
      onReady?.(null);
      view.destroy();
    };
    // Se monta una vez por nota/versión: el texto inicial no se re-aplica en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div className="editor" ref={host} />;
}
