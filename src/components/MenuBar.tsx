import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check } from "lucide-react";

export type BarItem =
  | { kind: "item"; label: string; keys?: string; checked?: boolean; disabled?: boolean; onSelect: () => void }
  | { kind: "separator" }
  | { kind: "header"; label: string };

export interface BarMenu {
  id: string;
  label: string;
  /** Letra de Alt+letra (subrayada en el nombre). */
  mnemonic: string;
  items: BarItem[];
}

interface Props {
  menus: BarMenu[];
  /** Menú abierto (id) o null. Lo maneja App para que Alt+F/E/V/H funcione desde cualquier lado. */
  open: string | null;
  onOpen: (id: string | null) => void;
}

function Label({ label, mnemonic }: { label: string; mnemonic: string }) {
  const i = label.toLowerCase().indexOf(mnemonic.toLowerCase());
  if (i < 0) return <>{label}</>;
  return (
    <>
      {label.slice(0, i)}
      <u>{label[i]}</u>
      {label.slice(i + 1)}
    </>
  );
}

/**
 * Barra de menú de la app (File / Edit / View / Help), dibujada por la app para que siga el
 * tema. Como una barra de escritorio: con un menú abierto, pasar el mouse abre el vecino;
 * ↑/↓ recorren, ←/→ cambian de menú, Enter elige, Esc cierra.
 */
export function MenuBar({ menus, open, onOpen }: Props) {
  const ref = useRef<HTMLElement>(null);

  // Click afuera o Esc: cerrar.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onOpen(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onOpen]);

  // Al abrir un menú, el foco va al primer ítem habilitado (para usarlo con el teclado).
  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLButtonElement>(".menubar-popover .menu-item:not(:disabled)")?.focus();
  }, [open]);

  const onPopoverKey = (e: ReactKeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>(".menubar-popover .menu-item:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const m = menus.findIndex((x) => x.id === open);
      const j = (m + (e.key === "ArrowRight" ? 1 : -1) + menus.length) % menus.length;
      onOpen(menus[j].id);
    }
  };

  return (
    <nav className="menubar" ref={ref} aria-label="Menu">
      {menus.map((m) => (
        <div key={m.id} className="menubar-menu">
          <button
            className={`menubar-trigger${open === m.id ? " open" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onOpen(open === m.id ? null : m.id)}
            onMouseEnter={() => open && open !== m.id && onOpen(m.id)}
            title={`Alt+${m.mnemonic}`}
          >
            <Label label={m.label} mnemonic={m.mnemonic} />
          </button>
          {open === m.id && (
            <div className="menu-popover menubar-popover left" role="menu" onKeyDown={onPopoverKey}>
              {m.items.map((it, i) => {
                if (it.kind === "separator") return <div key={i} className="menu-sep" />;
                if (it.kind === "header") return <div key={i} className="menu-header">{it.label}</div>;
                return (
                  <button
                    key={i}
                    role="menuitem"
                    className="menu-item"
                    disabled={it.disabled}
                    onClick={() => {
                      onOpen(null);
                      it.onSelect();
                    }}
                  >
                    <span className="menu-check">{it.checked && <Check size={13} />}</span>
                    <span className="menu-label">{it.label}</span>
                    {it.keys && <kbd className="menu-keys">{it.keys}</kbd>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}
