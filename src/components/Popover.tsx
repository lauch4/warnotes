import { useEffect, useRef, type ReactNode } from "react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Contenido del botón (ícono). */
  trigger: ReactNode;
  title?: string;
  disabled?: boolean;
  align?: "left" | "right";
  /** Clase del botón (por defecto, botón de ícono de la barra). */
  buttonClass?: string;
  children: ReactNode;
}

/** Botón de barra + panel flotante que queda abierto mientras se usa (click afuera o Escape lo cierra). */
export function Popover({ open, onOpenChange, trigger, title, disabled, align = "left", buttonClass = "tb", children }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  return (
    <div className="popover-wrap" ref={ref}>
      <button
        className={`${buttonClass}${open ? " active" : ""}`}
        title={title}
        disabled={disabled}
        onClick={() => onOpenChange(!open)}
      >
        {trigger}
      </button>
      {open && <div className={`popover ${align}`}>{children}</div>}
    </div>
  );
}
