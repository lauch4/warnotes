import { useEffect, useRef, useState } from "react";
import { FolderInput, X } from "lucide-react";
import { api, type TransferPreview } from "../lib/api";
import { plural, prettyPath } from "../lib/bulk";
import { normTag } from "../lib/tags";
import type { NoteMeta, Workspace } from "../lib/types";

export interface TransferRequest {
  /** Notas que se mueven; vacío si la carpeta no tiene ninguna. */
  ids: string[];
  /** Se mueve esta carpeta entera (con sus subcarpetas). */
  folder: string | null;
  target: Workspace;
}

interface Props extends TransferRequest {
  notes: NoteMeta[];
  onMove: () => Promise<void>;
  onCancel: () => void;
}

const SHOWN = 4;

/** Confirmar una mudanza a otro workspace: qué se va a mover y qué cambia. Enter = mover, Esc = cancelar. */
export function TransferDialog({ ids, folder, target, notes, onMove, onCancel }: Props) {
  const moveRef = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .previewTransfer(target.path, ids)
      .then((p) => live && setPreview(p))
      .catch((e) => live && setProblem(String(e)));
    return () => {
      live = false;
    };
  }, [target.path, ids]);
  useEffect(() => {
    if (preview) moveRef.current?.focus();
  }, [preview]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (!busy) onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel, busy]);

  const inFolder = (t: string) => folder === null || t === folder || t.startsWith(`${folder}/`);
  const elsewhere = folder === null ? 0 : notes.filter((n) => n.tags.map(normTag).some((t) => !inFolder(t))).length;
  const broken = notes.filter((n) => n.metadataError).length;
  const what = folder === null ? plural(notes.length, "note") : `${prettyPath(folder)} (${plural(notes.length, "note")})`;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="modal move-dialog" role="dialog" aria-label="Move to another workspace">
        <header className="modal-head">
          <strong>
            {what} → {target.name}
          </strong>
          <button className="tb" title="Cancel (Esc)" disabled={busy} onClick={onCancel}>
            <X size={16} />
          </button>
        </header>
        <ul className="move-list">
          {notes.slice(0, SHOWN).map((n) => (
            <li key={n.id}>{n.title}</li>
          ))}
          {notes.length > SHOWN && <li className="muted">and {notes.length - SHOWN} more</li>}
        </ul>
        <div className="transfer-facts">
          <p>
            The files move to <code>{target.path}</code>, with their folders
            {preview && preview.attachments > 0 ? ` and ${plural(preview.attachments, "attachment")}` : ""}. They stop
            showing up in this workspace.
          </p>
          {elsewhere > 0 && (
            <p>{plural(elsewhere, "of these notes is", "of these notes are")} also in other folders: the whole note moves.</p>
          )}
          {preview && preview.brokenLinks > 0 && (
            <p className="warn-text">
              {plural(preview.brokenLinks, "link")} between notes will stop working: a note can't link to another workspace.
            </p>
          )}
          {preview && preview.renamed > 0 && (
            <p>
              {plural(preview.renamed, "file name")} already {preview.renamed === 1 ? "exists" : "exist"} there: “ (2)” is added. Nothing is
              overwritten.
            </p>
          )}
          {broken > 0 && <p className="warn-text">{plural(broken, "note")} with broken front matter will stay here.</p>}
          {problem && <p className="warn-text">{problem}</p>}
        </div>
        <div className="move-choices">
          <button
            ref={moveRef}
            className="move-choice primary"
            disabled={!preview || busy}
            onClick={() => {
              setBusy(true);
              void onMove();
            }}
          >
            <FolderInput size={18} />
            <span>
              <strong>{busy ? "Moving…" : `Move to ${target.name}`}</strong>
              <small>Each copy is checked first. The originals go to your system's Trash.</small>
            </span>
            <kbd>Enter</kbd>
          </button>
        </div>
        <footer className="modal-foot">
          <span className="muted">Dates don't change. You can undo it.</span>
          <button className="tb labeled" disabled={busy} onClick={onCancel}>
            <span className="btn-label keep">Cancel</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
