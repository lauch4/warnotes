import { useEffect } from "react";
import { X } from "lucide-react";

/** Atajos reales de la app (si agregás uno en el código, sumalo acá). */
const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: "General",
    rows: [
      ["Ctrl+N", "New note, in the folder you're standing on"],
      ["Ctrl+F", "Search notes (inside the editor: find in the note)"],
      ["Ctrl+,", "Preferences"],
      ["F1", "This list of shortcuts"],
      ["Alt+F / E / V / H", "Open the File, Edit, View or Help menu"],
      ["Ctrl+= / Ctrl+- / Ctrl+0", "Interface zoom in, out, reset"],
      ["Ctrl+Q", "Quit (saves the open note first)"],
    ],
  },
  {
    title: "Layout",
    rows: [
      ["Ctrl+Alt+Shift+S", "Show or hide the sidebar"],
      ["Ctrl+Alt+Shift+L", "Show or hide the note list"],
      ["Ctrl+Alt+F", "Focus mode: only the note"],
    ],
  },
  {
    title: "Note list",
    rows: [
      ["↑ / ↓", "Previous or next note"],
      ["Alt+↑ / Alt+↓", "Move the note up or down in its folder (manual order)"],
      ["Alt+←", "Go to the parent folder"],
      ["Ctrl+click", "Add or remove a note from the selection"],
      ["Shift+click", "Select a range of notes"],
      ["Ctrl+A", "Select every note in view"],
      ["Esc", "Clear the selection"],
      ["Ctrl+Z", "Undo the last move, add, remove or trash (outside the editor)"],
      ["Drag to a folder", "Move or add the note (or the selection) there"],
    ],
  },
  {
    title: "Search box",
    rows: [
      ["↑ / ↓", "Previous or next result"],
      ["Enter", "Open the first result"],
      ["Esc", "Clear the search"],
    ],
  },
  {
    title: "Note",
    rows: [
      ["Ctrl+E", "Edit the note (again: back to the preview)"],
      ["Ctrl+S", "Save and close the editor"],
      ["Ctrl+Alt+S", "Split view: editor and preview side by side"],
      ["Ctrl+Shift+T", "Choose the note's folders"],
      ["Ctrl+V", "Paste an image (Edit mode)"],
      ["Double-click an image", "Resize it (Enter applies, Esc cancels)"],
    ],
  },
  {
    title: "Editor",
    rows: [
      ["Ctrl+Z / Ctrl+Y", "Undo / redo"],
      ["Ctrl+F", "Find in the note (Ctrl+G next match)"],
      ["Ctrl+D", "Select the next match of the selection"],
      ["Alt+↑ / Alt+↓", "Move the line up or down"],
      ["Shift+Alt+↑ / ↓", "Copy the line up or down"],
      ["Tab / Shift+Tab", "Indent / outdent"],
      ["Ctrl+Enter", "New line below"],
    ],
  },
];

/** Help → Keyboard Shortcuts (F1). */
export function Shortcuts({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "F1") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal shortcuts" role="dialog" aria-label="Keyboard shortcuts">
        <header className="modal-head">
          <strong>Keyboard shortcuts</strong>
          <button className="tb" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="shortcuts-grid">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              <table>
                <tbody>
                  {g.rows.map(([keys, what]) => (
                    <tr key={keys + what}>
                      <td>
                        <kbd>{keys}</kbd>
                      </td>
                      <td>{what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
