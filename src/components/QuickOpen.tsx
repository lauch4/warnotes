import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Search } from "lucide-react";
import { prettyPath } from "../lib/bulk";
import type { NoteMeta } from "../lib/types";

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const MAX = 60;

interface Hit {
  note: NoteMeta;
  score: number;
  /** Tramos del título a resaltar [desde, hasta). */
  marks: [number, number][];
}

/** ¿"nch" está en "nginx cache homelab" en orden? Devuelve las posiciones o null. */
function subsequence(text: string, q: string): number[] | null {
  const at: number[] = [];
  let from = 0;
  for (const c of q) {
    const i = text.indexOf(c, from);
    if (i < 0) return null;
    at.push(i);
    from = i + 1;
  }
  return at;
}

/**
 * Notas para lo tipeado. Cada palabra tiene que estar en el título o en sus carpetas
 * (sin tildes ni mayúsculas); pesa más al principio del título o de una palabra.
 * Si no hay ninguna así, vale tipear salteado ("nchl" → "Nginx cache homelab").
 * Vacío: las modificadas más recientemente.
 */
export function rankNotes(notes: NoteMeta[], query: string): Hit[] {
  const live = notes.filter((n) => !n.deleted);
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [...live]
      .sort((a, b) => b.modified.localeCompare(a.modified))
      .slice(0, MAX)
      .map((note) => ({ note, score: 0, marks: [] }));
  }
  const byWords: Hit[] = [];
  for (const note of live) {
    const t = fold(note.title);
    const where = fold(note.tags.join(" "));
    const aligned = t.length === note.title.length;
    let score = 0;
    const marks: [number, number][] = [];
    let ok = true;
    for (const w of words) {
      const i = t.indexOf(w);
      if (i >= 0) {
        const wordStart = i === 0 || !/[\p{L}\p{N}]/u.test(t[i - 1]);
        score += i === 0 ? 4 : wordStart ? 3 : 2;
        if (aligned) marks.push([i, i + w.length]);
      } else if (where.includes(w)) {
        score += 1;
      } else {
        ok = false;
        break;
      }
    }
    if (ok) byWords.push({ note, score, marks });
  }
  const tie = (a: Hit, b: Hit) => b.score - a.score || a.note.title.length - b.note.title.length || b.note.modified.localeCompare(a.note.modified);
  if (byWords.length > 0) return byWords.sort(tie).slice(0, MAX);

  const q = words.join("");
  const fuzzy: Hit[] = [];
  for (const note of live) {
    const t = fold(note.title);
    const at = subsequence(t, q);
    if (!at) continue;
    const spread = at[at.length - 1] - at[0];
    fuzzy.push({
      note,
      score: -spread,
      marks: t.length === note.title.length ? at.map((i) => [i, i + 1] as [number, number]) : [],
    });
  }
  return fuzzy.sort(tie).slice(0, MAX);
}

function highlight(title: string, marks: [number, number][]): ReactNode {
  if (marks.length === 0) return title;
  const on = new Array<boolean>(title.length).fill(false);
  for (const [a, b] of marks) for (let i = a; i < b; i++) on[i] = true;
  const out: ReactNode[] = [];
  let i = 0;
  while (i < title.length) {
    let j = i;
    while (j < title.length && on[j] === on[i]) j++;
    out.push(on[i] ? <mark key={i}>{title.slice(i, j)}</mark> : title.slice(i, j));
    i = j;
  }
  return out;
}

const whereOf = (n: NoteMeta) =>
  n.tags.length === 0 ? "" : prettyPath(n.tags[0]) + (n.tags.length > 1 ? ` +${n.tags.length - 1}` : "");

interface Props {
  notes: NoteMeta[];
  onOpen: (id: string) => void;
  onClose: () => void;
}

/** File → Quick Open (Ctrl+P): ir a una nota por su título, sin tocar la búsqueda ni la carpeta. */
export function QuickOpen({ notes, onOpen, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const hits = useMemo(() => rankNotes(notes, query), [notes, query]);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const move = (d: number) => {
      e.preventDefault();
      setIndex((i) => Math.max(0, Math.min(hits.length - 1, i + d)));
    };
    if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "PageDown") move(8);
    else if (e.key === "PageUp") move(-8);
    else if (e.key === "Enter") {
      e.preventDefault();
      if (hits[index]) onOpen(hits[index].note.id);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div className="modal-backdrop quick-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal quick-open" role="dialog" aria-label="Quick Open">
        <label className="quick-input">
          <Search size={15} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            placeholder="Go to a note by its title…"
            spellCheck={false}
            aria-controls="quick-list"
          />
        </label>
        {!query.trim() && hits.length > 0 && <div className="quick-head">Recently modified</div>}
        <ul className="quick-list" id="quick-list" role="listbox" ref={listRef}>
          {hits.map((h, i) => (
            <li
              key={h.note.id}
              role="option"
              aria-selected={i === index}
              className={i === index ? "active" : undefined}
              onMouseMove={() => i !== index && setIndex(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                onOpen(h.note.id);
              }}
            >
              <span className="qo-title">{highlight(h.note.title, h.marks)}</span>
              <span className="qo-where">{whereOf(h.note)}</span>
            </li>
          ))}
          {hits.length === 0 && <li className="quick-empty">No note title matches “{query.trim()}”</li>}
        </ul>
      </div>
    </div>
  );
}
