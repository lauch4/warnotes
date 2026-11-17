import { List, Maximize2, Minimize2, PanelLeft } from "lucide-react";

interface Props {
  sidebar: boolean;
  noteList: boolean;
  focus: boolean;
  onToggleSidebar: () => void;
  onToggleNoteList: () => void;
  onToggleFocus: () => void;
}

/** Mostrar/ocultar columnas. Mismos atajos que Notable; el menú View llega más adelante. */
export function PaneToggles(p: Props) {
  return (
    <div className="seg pane-toggles">
      <button
        className={`tb${p.sidebar ? " active" : ""}`}
        title="Toggle Sidebar (Ctrl+Alt+Shift+S)"
        onClick={p.onToggleSidebar}
        disabled={p.focus}
      >
        <PanelLeft size={16} />
      </button>
      <button
        className={`tb${p.noteList ? " active" : ""}`}
        title="Toggle Note List (Ctrl+Alt+Shift+L)"
        onClick={p.onToggleNoteList}
        disabled={p.focus}
      >
        <List size={16} />
      </button>
      <button
        className={`tb${p.focus ? " active" : ""}`}
        title="Toggle Focus Mode: only the note (Ctrl+Alt+F)"
        onClick={p.onToggleFocus}
      >
        {p.focus ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </button>
    </div>
  );
}
