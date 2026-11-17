import type { NoteMeta, Selection } from "./types";

/** Clave de expansión de la sección "Tags" del sidebar, que no es un tag real. */
export const TAGS_SECTION = "\u0000tags";

export interface TagNode {
  name: string;
  path: string;
  /** Notas distintas (no borradas) en este tag o en cualquier sub-tag. */
  count: number;
  children: TagNode[];
}

interface Building {
  name: string;
  path: string;
  ids: Set<string>;
  children: Map<string, Building>;
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** "a//b/" -> "a/b": misma normalización para el árbol y para el filtro. */
export const normTag = (tag: string) => tag.split("/").filter(Boolean).join("/");

/** "a/b/c" -> ["a", "a/b"] */
export function ancestorsOf(path: string): string[] {
  const parts = normTag(path).split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** Las carpetas se ordenan por nombre con números naturales: "Módulo 2" antes que "Módulo 10". */
export function buildTagTree(notes: NoteMeta[], extraFolders: string[] = []): TagNode[] {
  const root = new Map<string, Building>();
  // Carpetas creadas a mano que todavía no tienen notas.
  for (const folder of extraFolders) {
    let level = root;
    let path = "";
    for (const part of normTag(folder).split("/")) {
      if (!part) continue;
      path = path ? `${path}/${part}` : part;
      let node = level.get(part);
      if (!node) {
        node = { name: part, path, ids: new Set(), children: new Map() };
        level.set(part, node);
      }
      level = node.children;
    }
  }
  for (const note of notes) {
    if (note.deleted) continue;
    for (const tag of note.tags) {
      let level = root;
      let path = "";
      for (const part of normTag(tag).split("/")) {
        if (!part) continue;
        path = path ? `${path}/${part}` : part;
        let node = level.get(part);
        if (!node) {
          node = { name: part, path, ids: new Set(), children: new Map() };
          level.set(part, node);
        }
        node.ids.add(note.id);
        level = node.children;
      }
    }
  }
  const finish = (level: Map<string, Building>): TagNode[] =>
    [...level.values()]
      .sort((a, b) => collator.compare(a.name, b.name))
      .map((b) => ({ name: b.name, path: b.path, count: b.ids.size, children: finish(b.children) }));
  return finish(root);
}

export function findNode(tree: TagNode[], path: string): TagNode | null {
  let level = tree;
  let node: TagNode | null = null;
  for (const part of normTag(path).split("/")) {
    node = level.find((n) => n.name === part) ?? null;
    if (!node) return null;
    level = node.children;
  }
  return node;
}

/**
 * recursive=false: vista carpeta, solo las notas con ese tag exacto (las de
 * sub-tags se ven entrando a la subcarpeta). recursive=true: todo junto, como Notable.
 */
export function matchesSelection(note: NoteMeta, sel: Selection, recursive = true): boolean {
  switch (sel.kind) {
    case "all":
      return !note.deleted;
    case "favorites":
      return note.favorited && !note.deleted;
    case "untagged":
      return !note.deleted && note.tags.length === 0;
    case "trash":
      return note.deleted;
    case "tag":
      return (
        !note.deleted &&
        note.tags.some((t) => {
          const tag = normTag(t);
          return tag === sel.path || (recursive && tag.startsWith(`${sel.path}/`));
        })
      );
  }
}

/** Clave de la lista para el orden manual: cada carpeta (y su vista "todo") tiene el suyo. */
export const listKey = (sel: Selection, recursive: boolean) =>
  sel.kind === "tag" ? `tag:${sel.path}${recursive ? "/**" : ""}` : sel.kind;
