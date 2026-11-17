import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Check, X } from "lucide-react";

interface Props {
  /** Contenedor posicionado (preview-wrap) dentro del que se dibuja el recuadro. */
  container: HTMLElement;
  img: HTMLImageElement;
  /** Guardar: ancho en px, o null = tamaño original. Solo con "Apply" o Enter. */
  onApply: (width: number | null) => void;
  /** Descartar (Cancel, Esc o clic afuera): la imagen vuelve a como estaba. */
  onCancel: () => void;
}

type Corner = "nw" | "ne" | "sw" | "se";
const MIN = 48;

/**
 * Recuadro con manijas para redimensionar una imagen de la vista previa (como en Word).
 * Arrastrar solo cambia cómo se ve; la nota cambia recién con Apply.
 */
export function ImageResizer({ container, img, onApply, onCancel }: Props) {
  const measure = () => {
    const r = img.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    return { top: r.top - c.top, left: r.left - c.left, width: r.width, height: r.height };
  };
  const [rect, setRect] = useState(measure);
  const [dragging, setDragging] = useState(false);
  /** undefined = sin cambios; number = ancho nuevo; null = tamaño original. */
  const [pending, setPending] = useState<number | null | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const original = useRef({ width: img.style.width, height: img.style.height });

  const cancel = () => {
    img.style.width = original.current.width;
    img.style.height = original.current.height;
    onCancel();
  };
  const apply = () => (pending === undefined ? onCancel() : onApply(pending));
  const actions = useRef({ cancel, apply });
  actions.current = { cancel, apply };

  useLayoutEffect(() => {
    setRect(measure());
    const ro = new ResizeObserver(() => setRect(measure()));
    ro.observe(img);
    ro.observe(container);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, container]);

  // Esc cancela, Enter aplica, clic fuera del recuadro cancela.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") actions.current.cancel();
      else if (e.key === "Enter") {
        e.preventDefault();
        actions.current.apply();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) actions.current.cancel();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
      // Si el arrastre se cortó sin soltar el mouse, no dejar el cursor "trabado".
      document.body.classList.remove("resizing-image");
    };
  }, []);

  const start = (corner: Corner) => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = img.getBoundingClientRect().width;
    const maxW = container.clientWidth;
    let width = startW;
    setDragging(true);
    document.body.classList.add("resizing-image");
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      width = Math.max(MIN, Math.min(maxW, corner.endsWith("e") ? startW + dx : startW - dx));
      img.style.width = `${Math.round(width)}px`;
      img.style.height = "auto";
      setRect(measure());
    };
    const up = () => {
      if (!document.body.classList.contains("resizing-image")) return;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-image");
      setDragging(false);
      setPending(Math.round(width));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up, { once: true });
  };

  const originalSize = () => {
    img.style.width = "auto";
    img.style.height = "auto";
    setPending(null);
    setRect(measure());
  };

  return (
    <div
      ref={box}
      className={`img-resizer${dragging ? " dragging" : ""}`}
      style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
    >
      <div className="img-size">
        <span>{Math.round(rect.width)} px</span>
        {!dragging && (
          <>
            <button onClick={originalSize} title="Back to the image's own size">
              Original size
            </button>
            <button className="apply" onClick={apply} disabled={pending === undefined} title="Save this size in the note (Enter)">
              <Check size={12} /> Apply
            </button>
            <button onClick={cancel} title="Discard (Esc)">
              <X size={12} /> Cancel
            </button>
          </>
        )}
      </div>
      {(["nw", "ne", "sw", "se"] as Corner[]).map((c) => (
        <div key={c} className={`handle ${c}`} onPointerDown={start(c)} />
      ))}
    </div>
  );
}
