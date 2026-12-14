import type { EditorState } from "@codemirror/state";

/**
 * Ctrl+Shift+B: un bloque ```bash con el cursor adentro. En una línea vacía lo pone ahí; en una con
 * texto, abajo. Con texto seleccionado, mete exactamente lo seleccionado en el bloque: si la selección
 * empieza o termina a mitad de línea, lo que queda afuera sigue en su propia línea, antes o después.
 * Respeta la sangría de la línea.
 */
export function bashBlock(state: EditorState): { changes: { from: number; to: number; insert: string }; selection: { anchor: number } } {
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from);
  const indent = first.text.match(/^\s*/)![0];
  const open = `${indent}\`\`\`bash\n`;
  const close = `\n${indent}\`\`\``;
  let from: number, to: number, insert: string, cursor: number;
  if (!sel.empty) {
    // Una selección de líneas enteras suele terminar al principio de la línea siguiente: esa no va.
    const end = sel.to > sel.from && state.doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
    const last = state.doc.lineAt(end);
    const before = state.sliceDoc(first.from, sel.from);
    const after = state.sliceDoc(end, last.to);
    const partial = before.trim() !== "";
    // Lo de antes de la selección queda en su línea, arriba; lo de después, en otra, abajo.
    const head = partial ? `${before.trimEnd()}\n` : "";
    const tail = after.trim() === "" ? "" : `\n${indent}${after.trimStart()}`;
    // Desde el principio de la línea (con su sangría) si no había texto antes; si no, lo seleccionado,
    // alineado con la sangría de la línea.
    const body = partial ? indent + state.sliceDoc(sel.from, end) : state.sliceDoc(first.from, end);
    from = first.from;
    to = last.to;
    insert = head + open + body + close + tail;
    cursor = from + head.length + open.length + body.length;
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
  return { changes: { from, to, insert }, selection: { anchor: cursor } };
}
