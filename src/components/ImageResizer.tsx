import { useEffect, useLayoutEffect, useState, type PointerEvent as ReactPointerEvent } from "react";

interface Props {
  /** Contenedor posicionado (preview-wrap) dentro del que se dibuja el recuadro. */
  container: HTMLElement;
  img: HTMLImageElement;
  /** Ancho final en px; null = tamaño original. */
  onCommit: (width: number | null) => void;
  onClose: () => void;
}

type Corner = "nw" | "ne" | "sw" | "se";
const MIN = 48;

/** Recuadro con manijas para redimensionar una imagen de la vista previa (como en Word). */
export function ImageResizer({ container, img, onCommit, onClose }: Props) {
  const measure = () => {
    const r = img.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    return { top: r.top - c.top, left: r.left - c.left, width: r.width, height: r.height };
  };
  const [rect, setRect] = useState(measure);
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    setRect(measure());
    const ro = new ResizeObserver(() => setRect(measure()));
    ro.observe(img);
    ro.observe(container);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, container]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-image");
      setDragging(false);
      onCommit(Math.round(width));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  return (
    <div
      className={`img-resizer${dragging ? " dragging" : ""}`}
      style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
    >
      <div className="img-size">
        <span>{Math.round(rect.width)} px</span>
        {!dragging && (
          <button onClick={() => onCommit(null)} title="Back to the image's own size">
            Original size
          </button>
        )}
      </div>
      {(["nw", "ne", "sw", "se"] as Corner[]).map((c) => (
        <div key={c} className={`handle ${c}`} onPointerDown={start(c)} />
      ))}
    </div>
  );
}
