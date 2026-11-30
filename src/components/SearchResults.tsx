import { useEffect, type MouseEvent, type ReactNode } from "react";
import { useDraggable } from "@dnd-kit/core";
import DOMPurify from "dompurify";
import { Folder, Paperclip, Pin, Star } from "lucide-react";
import { dragId } from "../lib/dnd";
import { formatDate } from "../lib/sorting";
import type { NoteMeta, SearchHit } from "../lib/types";

interface Props {
  hits: SearchHit[];
  notesById: Map<string, NoteMeta>;
  selectedId: string | null;
  /** Selección múltiple (Ctrl/Shift+click, Ctrl+A): para mover resultados en bloque. */
  multi: Set<string>;
  /** Dónde se está buscando ("All Notes", "KodeKloud › Bash"…). */
  scopeLabel: string;
  /** null = ya se busca en todas las notas. */
  onSearchEverywhere: (() => void) | null;
  onOpen: (id: string, mods: { ctrl: boolean; shift: boolean }) => void;
  /** Seleccionar todos los resultados (para moverlos en bloque). */
  onSelectAll: () => void;
  /** Click en la carpeta de un resultado: ir a esa carpeta con la nota abierta. */
  onGoToFolder: (id: string, folder: string) => void;
  onNoteMenu: (id: string, orderKey: string | null, e: MouseEvent) => void;
}

/** Defensa extra: el HTML ya viene escapado desde Rust, pero solo se permite <mark>. */
const clean = (html: string) => DOMPurify.sanitize(html, { ALLOWED_TAGS: ["mark"], ALLOWED_ATTR: [] });
const pretty = (path: string) => path.split("/").filter(Boolean).join(" › ");

/** Fila de resultado: se arrastra a una carpeta del sidebar, como las notas de la lista. */
function ResultRow({ id, className, onOpen, onMenu, children }: {
  id: string;
  className: string;
  onOpen: Props["onOpen"];
  onMenu: Props["onNoteMenu"];
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: dragId("search", id) });
  return (
    <li
      ref={setNodeRef}
      data-note-id={id}
      className={`${className}${isDragging ? " dragging" : ""}`}
      onClick={(e) => onOpen(id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })}
      onContextMenu={(e) => onMenu(id, null, e)}
      {...attributes}
      {...listeners}
    >
      {children}
    </li>
  );
}

/** Resultados: título, dónde vive la nota, fecha de creación y el fragmento donde matcheó. */
export function SearchResults({ hits, notesById, selectedId, multi, scopeLabel, onSearchEverywhere, onOpen, onSelectAll, onGoToFolder, onNoteMenu }: Props) {
  useEffect(() => {
    if (!selectedId) return;
    document
      .querySelector(`.results [data-note-id="${window.CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <div className="results">
      <div className="results-head">
        <span>
          {hits.length} {hits.length === 1 ? "result" : "results"} in <strong>{scopeLabel}</strong>
        </span>
        {hits.length > 1 && (
          <button className="link-button" onClick={onSelectAll} title="Select every result to move them together">
            Select all
          </button>
        )}
        {onSearchEverywhere && (
          <button className="link-button" onClick={onSearchEverywhere}>
            Search everywhere
          </button>
        )}
      </div>
      {hits.length === 0 ? (
        <p className="empty">
          No matches.{onSearchEverywhere ? " Try searching everywhere." : ""}
        </p>
      ) : (
        <ul className="result-list">
          {hits.map((hit) => {
            const note = notesById.get(hit.id);
            if (!note) return null;
            return (
              <ResultRow
                key={hit.id}
                id={hit.id}
                className={`result-row${hit.id === selectedId && multi.size === 0 ? " selected" : ""}${multi.has(hit.id) ? " multi" : ""}`}
                onOpen={onOpen}
                onMenu={onNoteMenu}
              >
                <div className="result-title">
                  <span className="note-name" dangerouslySetInnerHTML={{ __html: clean(hit.titleHtml) }} />
                  <span className="note-icons">
                    {note.attachments.length > 0 && <Paperclip size={12} />}
                    {note.favorited && <Star size={12} className="icon-fav" />}
                    {note.pinned && <Pin size={12} className="icon-pin" />}
                  </span>
                </div>
                <div className="result-where">
                  {note.tags.length === 0 ? (
                    <span className="muted">No folder</span>
                  ) : (
                    note.tags.map((t) => (
                      <button
                        key={t}
                        className="where-link"
                        title="Go to this folder"
                        onClick={(e) => {
                          e.stopPropagation();
                          onGoToFolder(note.id, t);
                        }}
                      >
                        <Folder size={11} />
                        {pretty(t)}
                      </button>
                    ))
                  )}
                  <span className="result-date" title={`Created ${formatDate(note.created)}\nModified ${formatDate(note.modified)}`}>
                    {formatDate(note.created)}
                  </span>
                </div>
                {hit.snippetHtml && (
                  <div className="result-snippet" dangerouslySetInnerHTML={{ __html: clean(hit.snippetHtml) }} />
                )}
              </ResultRow>
            );
          })}
        </ul>
      )}
    </div>
  );
}
