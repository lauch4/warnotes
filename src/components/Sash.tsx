import type { PointerEvent as ReactPointerEvent } from "react";

interface Props {
  /** Posición x del borde entre columnas, en px desde el borde izquierdo de la ventana. */
  x: number;
  /** Recibe la x del mouse mientras se arrastra. */
  onMove: (clientX: number) => void;
  /** Doble click: volver al ancho por defecto. */
  onReset: () => void;
}

/** Borde arrastrable entre columnas (como los "sash" de Notable y VS Code). */
export function Sash({ x, onMove, onReset }: Props) {
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.classList.add("active");
    document.body.classList.add("resizing");
    const move = (ev: PointerEvent) => onMove(ev.clientX);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.classList.remove("active");
      document.body.classList.remove("resizing");
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  return (
    <div
      className="sash"
      style={{ left: x - 3 }}
      onPointerDown={onPointerDown}
      onDoubleClick={onReset}
      role="separator"
      aria-orientation="vertical"
      title="Drag to resize · double-click to reset"
    />
  );
}
