import { invoke } from "@tauri-apps/api/core";

/**
 * Marcas de tiempo del arranque. Se mandan una sola vez, cuando aparece la ventana; el backend
 * las muestra en stderr solo con WARNOTES_TRACE=1 (para medir; no cambia nada más).
 */
const marks: [string, number][] = [["navigation start", performance.timeOrigin]];

export function mark(label: string) {
  marks.push([label, performance.timeOrigin + performance.now()]);
}

export function sendTrace() {
  invoke("trace_startup", { marks: marks.splice(0) }).catch(() => {});
}
