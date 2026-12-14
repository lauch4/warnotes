import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { plural, prettyPath } from "../lib/bulk";

interface Props {
  /** La carpeta a renombrar ("Linux/SSH"). */
  path: string;
  /** Notas que cambian (las de la carpeta y sus subcarpetas). */
  count: number;
  /** Devuelve false si no se pudo (el diálogo queda abierto para corregir el nombre). */
  onRename: (to: string) => Promise<boolean>;
  onCancel: () => void;
}

/**
 * Renombrar una carpeta. El campo trae la ruta completa: cambiar solo el nombre la renombra en el
 * mismo lugar; con "/" se puede mover dentro de otra. Si el nombre ya existe, las dos se unen.
 * Enter = renombrar, Esc = cancelar.
 */
export function RenameFolderDialog({ path, count, onRename, onCancel }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(path);
  const [busy, setBusy] = useState(false);

  // Seleccionado solo el último tramo: lo más común es cambiar el nombre, no la ubicación.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(path.lastIndexOf("/") + 1, path.length);
  }, [path]);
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

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const ok = await onRename(name);
    setBusy(false);
    if (ok) onCancel();
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal rename-dialog" role="dialog" aria-label="Rename folder">
        <header className="modal-head">
          <strong>Rename {prettyPath(path)}</strong>
          <button className="tb" title="Cancel (Esc)" onClick={onCancel}>
            <X size={16} />
          </button>
        </header>
        <section>
          <input
            ref={input}
            value={name}
            spellCheck={false}
            aria-label="New name"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <p>
            Use / to move it inside another folder. If that name already exists, the two folders become one.
            {count > 0 && ` ${plural(count, "note")} change${count === 1 ? "s" : ""} folder.`}
          </p>
        </section>
        <footer className="modal-foot">
          <span className="muted">Dates don't change. You can undo it.</span>
          <button className="tb labeled" onClick={onCancel}>
            <span className="btn-label keep">Cancel</span>
          </button>
          <button className="primary" disabled={!name.trim() || busy} onClick={() => void submit()}>
            Rename
          </button>
        </footer>
      </div>
    </div>
  );
}
