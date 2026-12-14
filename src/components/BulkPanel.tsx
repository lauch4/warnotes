import { useState, type ReactNode } from "react";
import { FolderInput, FolderMinus, FolderPlus, RotateCcw, Trash2, X } from "lucide-react";
import { plural, type FolderMode } from "../lib/bulk";
import type { TagNode } from "../lib/tags";
import type { NoteMeta, Selection } from "../lib/types";
import { FolderPicker } from "./FolderPicker";
import { Popover } from "./Popover";

interface Props {
  notes: NoteMeta[];
  view: Selection;
  viewLabel: string;
  tree: TagNode[];
  onFolders: (target: string, mode: FolderMode) => void;
  /** Crea la carpeta (vacía) antes de mover/agregar. */
  onCreateFolder: (path: string) => Promise<boolean>;
  onRemoveFromView: () => void;
  onTrash: (deleted: boolean) => void;
  /** Solo en la papelera: a la papelera del sistema (pide confirmación). */
  onDeleteForever: () => void;
  onClear: () => void;
}

const SHOWN = 14;

interface PickProps {
  label: string;
  icon: ReactNode;
  title: string;
  pickLabel: string;
  tree: TagNode[];
  onPick: (path: string) => void;
  onCreate: (path: string) => Promise<boolean>;
}

function PickButton({ label, icon, title, pickLabel, tree, onPick, onCreate }: PickProps) {
  const [open, setOpen] = useState(false);
  const pick = (path: string) => {
    setOpen(false);
    onPick(path);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      buttonClass="tb labeled bulk-btn"
      title={title}
      trigger={
        <>
          {icon}
          <span className="btn-label keep">{label}</span>
        </>
      }
    >
      <FolderPicker
        tree={tree}
        selected={[]}
        pickLabel={pickLabel}
        onToggle={(path) => pick(path)}
        onCreate={async (path) => {
          if (await onCreate(path)) pick(path);
        }}
      />
    </Popover>
  );
}

/** Lo que se ve a la derecha con varias notas seleccionadas: acciones en bloque. */
export function BulkPanel({ notes, view, viewLabel, tree, onFolders, onCreateFolder, onRemoveFromView, onTrash, onDeleteForever, onClear }: Props) {
  const inTrash = view.kind === "trash";
  return (
    <article className="mainbar bulk-panel">
      <header className="toolbar note-toolbar">
        <span className="toolbar-spacer" />
        <button className="tb labeled" onClick={onClear} title="Clear the selection (Esc)">
          <X size={15} />
          <span className="btn-label keep">Clear</span>
        </button>
      </header>
      <div className="bulk-body">
        <h2>{plural(notes.length, "note")} selected</h2>
        <p className="muted">
          {inTrash ? "Restore them, or delete them for good:" : "Drag them onto a folder in the sidebar or in the list, right-click them to send them to another workspace, or:"}
        </p>
        <div className="bulk-actions">
          {inTrash ? (
            <>
              <button className="tb labeled bulk-btn" onClick={() => onTrash(false)}>
                <RotateCcw size={15} />
                <span className="btn-label keep">Restore</span>
              </button>
              <button
                className="tb labeled bulk-btn danger"
                onClick={onDeleteForever}
                title="They go to your system trash, still recoverable there"
              >
                <Trash2 size={15} />
                <span className="btn-label keep">Delete permanently</span>
              </button>
            </>
          ) : (
            <>
              <PickButton
                label="Move to…"
                icon={<FolderInput size={15} />}
                title={view.kind === "tag" ? `Out of ${viewLabel}, into another folder` : "Into one folder, out of the ones they're in"}
                pickLabel="move them there"
                tree={tree}
                onPick={(p) => onFolders(p, "move")}
                onCreate={onCreateFolder}
              />
              <PickButton
                label="Add to…"
                icon={<FolderPlus size={15} />}
                title="Also show them in another folder (same files, no copies)"
                pickLabel="add them there"
                tree={tree}
                onPick={(p) => onFolders(p, "add")}
                onCreate={onCreateFolder}
              />
              {view.kind === "tag" && (
                <button className="tb labeled bulk-btn" onClick={onRemoveFromView} title="Their other folders stay">
                  <FolderMinus size={15} />
                  <span className="btn-label keep">Remove from {viewLabel}</span>
                </button>
              )}
              <button className="tb labeled bulk-btn danger" onClick={() => onTrash(true)} title="You can restore them from Trash">
                <Trash2 size={15} />
                <span className="btn-label keep">Move to Trash</span>
              </button>
            </>
          )}
        </div>
        <ul className="bulk-list">
          {notes.slice(0, SHOWN).map((n) => (
            <li key={n.id}>{n.title}</li>
          ))}
          {notes.length > SHOWN && <li className="muted">and {notes.length - SHOWN} more</li>}
        </ul>
        <ul className="bulk-hint">
          <li>Ctrl+click adds or removes a note</li>
          <li>Shift+click selects a range</li>
          <li>Ctrl+A selects all</li>
          <li>Esc clears the selection</li>
          <li>Ctrl+Z undoes the last action</li>
        </ul>
      </div>
    </article>
  );
}
