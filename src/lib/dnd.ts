// Ids de arrastrar y soltar (dnd-kit) compartidos por la lista de notas y el sidebar.
// Un solo DndContext (en App) cubre las dos columnas: así una nota se puede soltar
// sobre una carpeta del sidebar o sobre una subcarpeta de la lista.

import { useEffect } from "react";
import { closestCenter, pointerWithin, type CollisionDetection, type Modifier } from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";

/** Una misma nota puede aparecer en dos carpetas: el id de drag incluye la carpeta. */
export const SEP = "\u0000";
export const dragId = (orderKey: string, noteId: string) => `${orderKey}${SEP}${noteId}`;
export const parseDragId = (id: string) => {
  const [orderKey, noteId] = id.split(SEP);
  return { orderKey, noteId };
};

const SIDEBAR = "drop-sidebar:";
const LIST = "drop-list:";
export const sidebarFolderDropId = (path: string) => `${SIDEBAR}${path}`;
export const listFolderDropId = (path: string) => `${LIST}${path}`;

export const isSidebarDrop = (id: string | number) => String(id).startsWith(SIDEBAR);

/** Carpeta destino de un drop, o null si se soltó sobre una nota (= reordenar). */
export function dropFolder(id: string | number): string | null {
  const s = String(id);
  if (s.startsWith(SIDEBAR)) return s.slice(SIDEBAR.length);
  if (s.startsWith(LIST)) return s.slice(LIST.length);
  return null;
}

/**
 * Carpetas: cuenta si el puntero está encima (precisión de mouse).
 * Notas: la más cercana, como antes (reordenar dentro de una carpeta).
 */
export const collision: CollisionDetection = (args) => {
  const folders = args.droppableContainers.filter((c) => dropFolder(c.id) !== null);
  const hit = pointerWithin({ ...args, droppableContainers: folders });
  if (hit.length > 0) return hit;
  // Fuera de la lista (p. ej. sobre el sidebar pero no sobre una carpeta): no hay destino.
  const p = args.pointerCoordinates;
  const list = document.querySelector(".note-list")?.getBoundingClientRect();
  if (p && list && (p.x < list.left || p.x > list.right)) return [];
  const notes = args.droppableContainers.filter((c) => dropFolder(c.id) === null);
  return closestCenter({ ...args, droppableContainers: notes });
};

/** Pegado al borde (menos de media fila: la primera y la última visibles también reciben notas). */
const EDGE = 9;
/** También un poco afuera de la lista: no hace falta acertarle al borde. */
const OUTSIDE = 48;
/** ~11 filas por segundo, siempre igual. */
const PX_PER_SECOND = 300;

/**
 * Desplazamiento automático al arrastrar notas hasta el borde de una lista. El de dnd-kit actúa en
 * el 20 % de arriba y de abajo, y acelera sin tope: en una barra izquierda con scroll, la carpeta
 * se iba de abajo del mouse. La rueda del mouse también anda mientras se arrastra.
 */
export function useEdgeScroll(dragging: boolean) {
  useEffect(() => {
    if (!dragging) return;
    let pointer: { x: number; y: number } | null = null;
    let last = performance.now();
    let frame = 0;
    const onMove = (e: PointerEvent) => (pointer = { x: e.clientX, y: e.clientY });
    const tick = (now: number) => {
      const px = (Math.min(now - last, 100) / 1000) * PX_PER_SECOND;
      last = now;
      for (const el of pointer ? document.querySelectorAll(".sidebar nav, .note-list") : []) {
        const { x, y } = pointer!;
        const r = el.getBoundingClientRect();
        if (x < r.left || x > r.right) continue;
        if (y < r.top + EDGE && y > r.top - OUTSIDE) el.scrollTop -= px;
        else if (y > r.bottom - EDGE && y < r.bottom + OUTSIDE) el.scrollTop += px;
      }
      frame = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", onMove, true);
    frame = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      cancelAnimationFrame(frame);
    };
  }, [dragging]);
}

/** La etiqueta que se arrastra ("12 notes") va abajo a la derecha del puntero, no donde estaba la fila. */
export const badgeAtCursor: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  const start = activatorEvent ? getEventCoordinates(activatorEvent) : null;
  if (!start || !draggingNodeRect) return transform;
  return {
    ...transform,
    x: transform.x + start.x - draggingNodeRect.left + 14,
    y: transform.y + start.y - draggingNodeRect.top + 12,
  };
};
