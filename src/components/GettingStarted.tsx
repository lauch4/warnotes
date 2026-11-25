import { useEffect, useState, type ReactNode } from "react";
import { FileText, FolderTree, Palette, PenLine, Search, X } from "lucide-react";

const STEPS: { icon: ReactNode; title: string; body: ReactNode }[] = [
  {
    icon: <FileText size={22} />,
    title: "Your notes are plain files",
    body: (
      <>
        <p>
          Each note is a Markdown file in the workspace's <code>notes/</code> folder; pasted images and attached files go
          to <code>attachments/</code>. Any editor, git or Dropbox can read them.
        </p>
        <p>WarNotes only writes a note when you change it. Add more workspaces (Work, Personal…) from the menu at the top left.</p>
      </>
    ),
  },
  {
    icon: <FolderTree size={22} />,
    title: "Folders are tags",
    body: (
      <>
        <p>
          A note in <strong>Linux › Storage</strong> has <code>tags: [Linux/Storage]</code> in its file, and it can live
          in several folders at once.
        </p>
        <p>
          Drag notes onto a folder to move them, or use the folder button above the note (<kbd>Ctrl+Shift+T</kbd>).
          Ctrl+click and Shift+click select several.
        </p>
        <p className="muted">
          Folders are a way to organize, not directories: creating one or moving notes into it never creates a folder on
          your disk. Every note stays in <code>notes/</code>.
        </p>
      </>
    ),
  },
  {
    icon: <Search size={22} />,
    title: "Find anything",
    body: (
      <>
        <p>
          <kbd>Ctrl+F</kbd> searches every word of every note: no accents needed, typos forgiven. Narrow it with{" "}
          <code>"exact phrase"</code>, <code>-exclude</code>, <code>folder:name</code> or <code>title:word</code>.
        </p>
        <p>
          <kbd>Ctrl+P</kbd> jumps straight to a note by its title.
        </p>
      </>
    ),
  },
  {
    icon: <PenLine size={22} />,
    title: "Write",
    body: (
      <>
        <p>
          <kbd>Ctrl+N</kbd> creates a note in the folder you're on. <kbd>Ctrl+E</kbd> edits it and <kbd>Ctrl+S</kbd> closes
          the editor; it also saves on its own.
        </p>
        <p>
          While editing, paste a screenshot with <kbd>Ctrl+V</kbd> or drop any file onto the note to attach it.
        </p>
      </>
    ),
  },
  {
    icon: <Palette size={22} />,
    title: "Make it yours",
    body: (
      <>
        <p>Themes, fonts and text size: the palette button next to Trash, or Preferences (<kbd>Ctrl+,</kbd>).</p>
        <p>
          Export a note to PDF, HTML, Markdown or Word from <strong>Export</strong>. <kbd>F1</kbd> lists every shortcut,
          and Help → Getting Started shows this again.
        </p>
      </>
    ),
  },
];

/** Recorrido de 5 pasos: solo la primera vez que se abre la app, y desde Help → Getting Started. */
export function GettingStarted({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;
  const next = () => (last ? onClose() : setStep((s) => s + 1));
  const back = () => setStep((s) => Math.max(0, s - 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const act = { Escape: onClose, Enter: next, ArrowRight: next, ArrowLeft: back }[e.key];
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const s = STEPS[step];
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tour" role="dialog" aria-label="Getting started">
        <header className="modal-head">
          <strong>Getting started</strong>
          <span className="muted">
            {step + 1} / {STEPS.length}
          </span>
          <button className="tb" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="tour-body">
          <span className="tour-icon">{s.icon}</span>
          <div>
            <h3>{s.title}</h3>
            {s.body}
          </div>
        </div>
        <footer className="tour-foot">
          <span className="tour-dots" aria-hidden>
            {STEPS.map((_, i) => (
              <button key={i} className={i === step ? "on" : undefined} onClick={() => setStep(i)} tabIndex={-1} />
            ))}
          </span>
          {!last && (
            <button className="link-button" onClick={onClose}>
              Skip
            </button>
          )}
          <button className="primary" onClick={back} disabled={step === 0}>
            Back
          </button>
          <button className="primary" onClick={next} autoFocus>
            {last ? "Start writing" : "Next"}
          </button>
        </footer>
      </div>
    </div>
  );
}
