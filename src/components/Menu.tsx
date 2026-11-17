import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";

export type MenuEntry =
  | { kind: "item"; label: string; checked?: boolean; disabled?: boolean; title?: string; onSelect: () => void }
  | { kind: "separator" }
  | { kind: "header"; label: string };

interface Props {
  button: ReactNode;
  entries: MenuEntry[];
  title?: string;
  className?: string;
  align?: "left" | "right";
  /** Clase extra del botón (p. ej. "tb" para que se vea como los de la barra). */
  triggerClass?: string;
}

/** Menú desplegable simple: click afuera o Escape lo cierra. */
export function Menu({ button, entries, title, className = "", align = "left", triggerClass = "" }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={`menu ${className}`} ref={ref}>
      <button className={`menu-trigger ${triggerClass}${open ? " open" : ""}`} title={title} onClick={() => setOpen((o) => !o)}>
        {button}
      </button>
      {open && (
        <div className={`menu-popover ${align}`} role="menu">
          {entries.map((e, i) => {
            if (e.kind === "separator") return <div key={i} className="menu-sep" />;
            if (e.kind === "header") return <div key={i} className="menu-header">{e.label}</div>;
            return (
              <button
                key={i}
                role="menuitem"
                className="menu-item"
                disabled={e.disabled}
                title={e.title}
                onClick={() => {
                  setOpen(false);
                  e.onSelect();
                }}
              >
                <span className="menu-check">{e.checked && <Check size={13} />}</span>
                <span>{e.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
