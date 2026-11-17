import { normTag, type TagNode } from "./tags";
import type { NoteMeta } from "./types";

/** Una fila de la columna del medio: carpeta (sub-tag) o nota. */
export type ListRow =
  | { kind: "folder"; path: string; name: string; count: number; depth: number; open: boolean; orderKey: string }
  | { kind: "note"; note: NoteMeta; depth: number; orderKey: string };

/** Clave del orden manual de las notas que están directamente en una carpeta. */
export const folderKey = (path: string) => `tag:${path}`;

/** tag exacto -> notas (no borradas) con ese tag. */
export function notesByTag(notes: NoteMeta[]): Map<string, NoteMeta[]> {
  const map = new Map<string, NoteMeta[]>();
  for (const n of notes) {
    if (n.deleted) continue;
    for (const t of new Set(n.tags.map(normTag))) {
      const list = map.get(t);
      if (list) list.push(n);
      else map.set(t, [n]);
    }
  }
  return map;
}

/**
 * Árbol estilo VS Code aplanado en filas visibles: en cada nivel, primero las
 * subcarpetas y después las notas de ese nivel. Las carpetas cerradas no
 * aportan filas, pero el árbol siempre se ve desde la raíz.
 */
export function flattenTree(
  root: TagNode,
  direct: Map<string, NoteMeta[]>,
  expanded: Set<string>,
  sortFolder: (path: string, notes: NoteMeta[]) => NoteMeta[],
): ListRow[] {
  const rows: ListRow[] = [];
  const walk = (node: TagNode, depth: number) => {
    for (const child of node.children) {
      const open = expanded.has(child.path);
      rows.push({
        kind: "folder",
        path: child.path,
        name: child.name,
        count: child.count,
        depth,
        open,
        orderKey: folderKey(child.path),
      });
      if (open) walk(child, depth + 1);
    }
    for (const note of sortFolder(node.path, direct.get(node.path) ?? [])) {
      rows.push({ kind: "note", note, depth, orderKey: folderKey(node.path) });
    }
  };
  walk(root, 0);
  return rows;
}

/** Carpetas a desplegar para que una nota se vea dentro del árbol con raíz `root`. */
export function foldersToReveal(note: NoteMeta, root: string): string[] {
  const out: string[] = [];
  for (const t of note.tags.map(normTag)) {
    if (!t.startsWith(`${root}/`)) continue;
    const parts = t.slice(root.length + 1).split("/");
    parts.forEach((_, i) => out.push(`${root}/${parts.slice(0, i + 1).join("/")}`));
  }
  return out;
}
