// Acciones en bloque sobre varias notas: mover/agregar a una carpeta, sacar de la
// carpeta actual, papelera. Lógica pura (sin React) para que sea fácil de probar.
// Cada carpeta es un tag de Notable: una nota puede vivir en varias.

import { normTag } from "./tags";
import type { NoteMeta, Selection } from "./types";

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
