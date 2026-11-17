import { FolderOpen } from "lucide-react";

interface Props {
  error: string | null;
  onAdd: () => void;
}

export function Welcome({ error, onAdd }: Props) {
  return (
    <main className="welcome">
      <div className="welcome-card">
        <h1>WarNotes</h1>
        <p>
          Add a workspace: a folder that contains <code>notes/</code> and <code>attachments/</code>. You can add more later (Work, Personal…).
        </p>
        <p className="muted">WarNotes only writes a note when you change it. Custom order and empty folders are kept in <code>.warnotes/</code> inside that folder.</p>
        {error && <p className="warn">{error}</p>}
        <button className="primary" onClick={onAdd}>
          <FolderOpen size={16} /> Add workspace…
        </button>
      </div>
    </main>
  );
}
