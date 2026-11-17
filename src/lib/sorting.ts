import type { NoteMeta, Sort } from "./types";

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * Orden manual: primero las notas en el orden guardado; las que no están
 * (nuevas o movidas a esta carpeta después) van al final, de la más vieja a la más nueva.
 */
export function applyCustomOrder(notes: NoteMeta[], ids: string[]): NoteMeta[] {
  const pos = new Map(ids.map((id, i) => [id, i]));
  const known = notes.filter((n) => pos.has(n.id)).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
  const rest = notes
    .filter((n) => !pos.has(n.id))
    .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0));
  return [...known, ...rest];
}

/** Fijadas arriba (como Notable), salvo en orden manual; desempate por título. */
export function sortNotes(notes: NoteMeta[], sort: Sort, customIds: string[] = []): NoteMeta[] {
  if (sort.key === "custom") return applyCustomOrder(notes, customIds);
  const key = sort.key;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    let c: number;
    if (key === "title") {
      c = collator.compare(a.title, b.title);
    } else {
      const x = a[key];
      const y = b[key];
      c = x < y ? -1 : x > y ? 1 : 0;
    }
    return c !== 0 ? c * sign : collator.compare(a.title, b.title);
  });
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

export const formatDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : dateFmt.format(d);
};
