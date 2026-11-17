import { useEffect, useRef, useState } from "react";
import { FolderInput, FolderPlus, X } from "lucide-react";
import { multiFolderCount, plural, prettyPath, type FolderMode } from "../lib/bulk";
import type { NoteMeta, Selection } from "../lib/types";

interface Props {
  notes: NoteMeta[];
  target: string;
  /** Vista desde la que se arrastró (define qué carpetas "deja" la nota al moverla). */
  view: Selection;
  viewLabel: string;
  /** `remember` = "Always do this": se guarda en Preferences y el popup no vuelve a salir. */
  onChoose: (mode: FolderMode, remember: boolean) => void;
  onCancel: () => void;
}

const SHOWN = 4;

/** Popup al soltar notas sobre una carpeta: mover o agregar. Enter = mover, Esc = cancelar. */
export function MoveDialog({ notes, target, view, viewLabel, onChoose, onCancel }: Props) {
  const moveRef = useRef<HTMLButtonElement>(null);
  const [remember, setRemember] = useState(false);
  useEffect(() => moveRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const many = multiFolderCount(notes, view);
  const leaves =
    view.kind === "tag"
      ? `They leave ${viewLabel}.`
      : `They leave their current folders.${many > 0 ? ` ${plural(many, "of them is", "of them are")} in more than one.` : ""}`;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal move-dialog" role="dialog" aria-label="Move or add notes">
        <header className="modal-head">
          <strong>
            {plural(notes.length, "note")} → {prettyPath(target)}
          </strong>
          <button className="tb" title="Cancel (Esc)" onClick={onCancel}>
            <X size={16} />
          </button>
        </header>
        <ul className="move-list">
          {notes.slice(0, SHOWN).map((n) => (
            <li key={n.id}>{n.title}</li>
          ))}
          {notes.length > SHOWN && <li className="muted">and {notes.length - SHOWN} more</li>}
        </ul>
        <div className="move-choices">
          <button ref={moveRef} className="move-choice primary" onClick={() => onChoose("move", remember)}>
            <FolderInput size={18} />
            <span>
              <strong>Move here</strong>
              <small>{leaves}</small>
            </span>
            <kbd>Enter</kbd>
          </button>
          <button className="move-choice" onClick={() => onChoose("add", remember)}>
            <FolderPlus size={18} />
            <span>
              <strong>Add here too</strong>
              <small>They stay where they are and also show up here. Same file, not a copy.</small>
            </span>
          </button>
        </div>
        <label className="move-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>
            Always do this, don't ask again <small>(change it in File → Preferences)</small>
          </span>
        </label>
        <footer className="modal-foot">
          <span className="muted">Dates don't change. You can undo it.</span>
          <button className="tb labeled" onClick={onCancel}>
            <span className="btn-label keep">Cancel</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
