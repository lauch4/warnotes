// Acciones en bloque sobre varias notas: mover/agregar a una carpeta, sacar de la
// carpeta actual, papelera. Lógica pura (sin React) para que sea fácil de probar.
// Cada carpeta es un tag de Notable: una nota puede vivir en varias.

import { normTag } from "./tags";
import type { ListOrder, NoteMeta, Selection } from "./types";

/** Un cambio para el backend (`update_notes`). */
export interface NoteChange {
  id: string;
  folders?: string[];
  deleted?: boolean;
}

export type FolderMode = "move" | "add";

export const prettyPath = (path: string) => path.split("/").filter(Boolean).join(" › ");

/**
 * Carpetas que "deja" una nota al moverla desde la vista actual:
 * - viendo la carpeta P: P y sus subcarpetas (las que hacen que la nota aparezca acá);
 * - All Notes, Favorites o resultados de búsqueda en todas las notas: todas sus carpetas.
 */
export function foldersLeft(note: NoteMeta, view: Selection): string[] {
  const tags = note.tags.map(normTag);
  if (view.kind !== "tag") return tags;
  return tags.filter((t) => t === view.path || t.startsWith(`${view.path}/`));
}

/** Carpetas finales de una nota al moverla o agregarla a `target`. */
export function nextFolders(note: NoteMeta, target: string, mode: FolderMode, view: Selection): string[] {
  const tags = note.tags.map(normTag);
  const left = mode === "move" ? new Set(foldersLeft(note, view)) : new Set<string>();
  const kept = tags.filter((t) => !left.has(t));
  return kept.includes(target) ? kept : [...kept, target];
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Plan de una acción: lo que se aplica y lo que la deshace (solo notas que cambian). */
export interface Plan {
  apply: NoteChange[];
  undo: NoteChange[];
  /** Títulos de notas con front matter roto: no se tocan (son de solo lectura hasta arreglarlas). */
  skipped: string[];
}

/** Las notas con YAML roto quedan afuera de cualquier acción: el backend igual se negaría. */
function split(notes: NoteMeta[]): { ok: NoteMeta[]; skipped: string[] } {
  return { ok: notes.filter((n) => !n.metadataError), skipped: notes.filter((n) => n.metadataError).map((n) => n.title) };
}

export function planFolders(all: NoteMeta[], target: string, mode: FolderMode, view: Selection): Plan {
  const { ok: notes, skipped } = split(all);
  const plan: Plan = { apply: [], undo: [], skipped };
  for (const n of notes) {
    const next = nextFolders(n, target, mode, view);
    if (sameList(next, n.tags.map(normTag))) continue;
    plan.apply.push({ id: n.id, folders: next });
    plan.undo.push({ id: n.id, folders: n.tags });
  }
  return plan;
}

/** "Remove from P": la nota deja P y sus subcarpetas (las demás carpetas quedan). */
export function planRemove(all: NoteMeta[], view: Selection): Plan {
  const { ok: notes, skipped } = split(all);
  const plan: Plan = { apply: [], undo: [], skipped };
  if (view.kind !== "tag") return plan;
  for (const n of notes) {
    const left = new Set(foldersLeft(n, view));
    if (left.size === 0) continue;
    plan.apply.push({ id: n.id, folders: n.tags.map(normTag).filter((t) => !left.has(t)) });
    plan.undo.push({ id: n.id, folders: n.tags });
  }
  return plan;
}

export function planTrash(all: NoteMeta[], deleted: boolean): Plan {
  const { ok: notes, skipped } = split(all);
  const changed = notes.filter((n) => n.deleted !== deleted);
  return {
    apply: changed.map((n) => ({ id: n.id, deleted })),
    undo: changed.map((n) => ({ id: n.id, deleted: !deleted })),
    skipped,
  };
}

// ---------- Renombrar y borrar carpetas ----------
// Una carpeta es un tag: renombrarla es reescribir ese tag (y los de sus subcarpetas) en cada nota
// que lo tiene; borrarla es sacárselo. Las notas nunca se borran ni cambian de fecha.

/** " Linux / SSH/ " -> "Linux/SSH" (como `folders::normalize` en el backend). */
export const cleanPath = (path: string) =>
  path
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean)
    .join("/");

/** Para comparar nombres de carpeta: sin mayúsculas ni tildes ("Configuración" = "configuracion"). */
export const foldPath = (path: string) => path.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** El tag es la carpeta `path` o una de sus subcarpetas. */
export const inSubtree = (tag: string, path: string) => tag === path || tag.startsWith(`${path}/`);

/** Dónde queda un tag al renombrar la carpeta `from` a `to` (sus subcarpetas van con ella). */
export function renamedPath(tag: string, from: string, to: string): string {
  if (tag === from) return to;
  if (tag.startsWith(`${from}/`)) return to + tag.slice(from.length);
  return tag;
}

const dedup = (xs: string[]) => [...new Set(xs)];

/** Notas de la carpeta (o de sus subcarpetas), papelera incluida: si vuelven, que vuelvan a la carpeta renombrada. */
const notesUnder = (all: NoteMeta[], path: string) => all.filter((n) => n.tags.some((t) => inSubtree(normTag(t), path)));

export function planRenameFolder(all: NoteMeta[], from: string, to: string): Plan {
  const { ok: notes, skipped } = split(notesUnder(all, from));
  const plan: Plan = { apply: [], undo: [], skipped };
  for (const n of notes) {
    const tags = n.tags.map(normTag);
    const next = dedup(tags.map((t) => renamedPath(t, from, to)));
    if (sameList(next, tags)) continue;
    plan.apply.push({ id: n.id, folders: next });
    plan.undo.push({ id: n.id, folders: n.tags });
  }
  return plan;
}

/** Borrar la carpeta: las notas pierden esa carpeta y sus subcarpetas; siguen en All Notes y en las demás. */
export function planDeleteFolder(all: NoteMeta[], path: string): Plan {
  const { ok: notes, skipped } = split(notesUnder(all, path));
  const plan: Plan = { apply: [], undo: [], skipped };
  for (const n of notes) {
    plan.apply.push({ id: n.id, folders: n.tags.map(normTag).filter((t) => !inSubtree(t, path)) });
    plan.undo.push({ id: n.id, folders: n.tags });
  }
  return plan;
}

/** Lista de carpetas creadas a mano (`folders.json`) después de renombrar. */
export const renamedFolderList = (list: string[], from: string, to: string) =>
  dedup(list.map((f) => renamedPath(f, from, to))).sort();

/** ... después de borrar `path` (y sus subcarpetas). */
export const folderListWithout = (list: string[], path: string) => list.filter((f) => !inSubtree(f, path));

/** Un cambio del orden manual: `value` null = la lista deja de tener orden propio. */
export interface OrderOp {
  key: string;
  value: ListOrder | null;
}

/**
 * El orden manual de una carpeta ("tag:P", y "tag:P/**" en vista plana) acompaña al renombrado.
 * Si la carpeta nueva ya tenía orden propio (unir dos carpetas), queda el suyo y se suman al final
 * las notas que traía la otra. `undo` deja cada lista exactamente como estaba.
 */
export function renameOrder(lists: Record<string, ListOrder>, from: string, to: string): { apply: OrderOp[]; undo: OrderOp[] } {
  const apply: OrderOp[] = [];
  const undo: OrderOp[] = [];
  const next: Record<string, ListOrder> = {};
  for (const [key, value] of Object.entries(lists)) {
    if (!key.startsWith("tag:") || !inSubtree(key.slice(4), from)) continue;
    const target = `tag:${renamedPath(key.slice(4), from, to)}`;
    if (target === key) continue;
    const base = next[target] ?? lists[target];
    next[target] = base
      ? { active: base.active || value.active, ids: dedup([...base.ids, ...value.ids]) }
      : { active: value.active, ids: [...value.ids] };
    apply.push({ key, value: null });
    undo.push({ key, value });
  }
  for (const [key, value] of Object.entries(next)) {
    apply.push({ key, value });
    undo.push({ key, value: lists[key] ?? null });
  }
  return { apply, undo };
}

/** Borrar `path`: su orden manual (y el de sus subcarpetas) se va; `undo` lo devuelve. */
export function deleteOrder(lists: Record<string, ListOrder>, path: string): { apply: OrderOp[]; undo: OrderOp[] } {
  const keys = Object.keys(lists).filter((k) => k.startsWith("tag:") && inSubtree(k.slice(4), path));
  return {
    apply: keys.map((key) => ({ key, value: null })),
    undo: keys.map((key) => ({ key, value: lists[key] })),
  };
}

/** " · skipped “YAML roto” (broken front matter)" para el aviso. */
export function skippedNote(skipped: string[]): string {
  if (skipped.length === 0) return "";
  const who = skipped.length === 1 ? `“${skipped[0]}”` : plural(skipped.length, "note");
  return ` · skipped ${who}: broken front matter, fix it first`;
}

/** Aplica el plan en memoria (UI optimista mientras escribe el backend). */
export function applyLocally(notes: NoteMeta[], changes: NoteChange[]): NoteMeta[] {
  const byId = new Map(changes.map((c) => [c.id, c]));
  return notes.map((n) => {
    const c = byId.get(n.id);
    if (!c) return n;
    return { ...n, ...(c.folders ? { tags: c.folders } : {}), ...(c.deleted !== undefined ? { deleted: c.deleted } : {}) };
  });
}

/** Cuántas notas dejarían otras carpetas además de la vista (para avisar en el popup). */
export function multiFolderCount(notes: NoteMeta[], view: Selection): number {
  return notes.filter((n) => foldersLeft(n, view).length > 1).length;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
