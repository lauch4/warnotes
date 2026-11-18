import { formatDate } from "../lib/sorting";
import type { NoteMeta } from "../lib/types";

/** Barra de abajo: solo las fechas de la nota abierta. Nada más (lo demás ya se ve arriba). */
export function StatusBar({ note }: { note: NoteMeta | null }) {
  return (
    <footer className="statusbar">
      <span className="sb-spacer" />
      {note && (
        <>
          <span className="sb-item">Created {formatDate(note.created)}</span>
          <span className="sb-item">Modified {formatDate(note.modified)}</span>
        </>
      )}
    </footer>
  );
}
