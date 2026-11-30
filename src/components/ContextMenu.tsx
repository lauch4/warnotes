import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MenuEntry } from "./Menu";

export interface ContextMenuState {
  x: number;
  y: number;
  entries: MenuEntry[];
}

/** Menú de clic derecho, en el puntero. Clic afuera, Escape, scroll o cambiar de ventana lo cierran. */
export function ContextMenu({ x, y, entries, onClose }: ContextMenuState & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Que no se salga de la ventana.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y, entries]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
      else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
      else if (e.key === "Enter" || e.key === " ") return;
      else if (e.key === "Tab") onClose();
      // Con el menú abierto, las teclas son del menú (no borran ni mueven notas).
      e.stopPropagation();
      if (e.key !== "F5") e.preventDefault();
    };
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    window.addEventListener("wheel", onClose, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("wheel", onClose);
    };
  }, [onClose]);

  return (
    <div className="menu-popover context-menu" role="menu" ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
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
              onClose();
              e.onSelect();
            }}
          >
            <span>{e.label}</span>
          </button>
        );
      })}
    </div>
  );
}
