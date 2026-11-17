// Columnas que se adaptan al ancho de la ventana. La nota nunca baja de `mainMin`:
// primero se angostan la lista y el sidebar (hasta su mínimo); si igual no entra, se
// ocultan solos (primero el que no "preferís"). Es solo cómo se ve ahora: lo que
// elegiste (anchos, paneles visibles) queda guardado y vuelve al agrandar la ventana.

export interface Widths {
  min: number;
  max: number;
  def: number;
}

export interface PaneLayout {
  sidebar: number;
  list: number;
  hideSidebar: boolean;
  hideList: boolean;
  focus: boolean;
}

export interface Fit {
  showSidebar: boolean;
  showList: boolean;
  sidebarW: number;
  listW: number;
  /** Ocultos por falta de espacio (no porque los cerraste). */
  autoSidebar: boolean;
  autoList: boolean;
}

/** `keep`: qué panel queda si entra uno solo (el que mostraste a mano la última vez). */
export function fitLayout(
  winW: number,
  l: PaneLayout,
  keep: "sidebar" | "list",
  limits: { sidebar: Widths; list: Widths; mainMin: number },
): Fit {
  const wantSidebar = !l.focus && !l.hideSidebar;
  const wantList = !l.focus && !l.hideList;
  let sidebarW = wantSidebar ? l.sidebar : 0;
  let listW = wantList ? l.list : 0;
  let autoSidebar = false;
  let autoList = false;
  const over = () => sidebarW + listW + limits.mainMin - winW;

  if (over() > 0 && wantList) listW = Math.max(limits.list.min, listW - over());
  if (over() > 0 && wantSidebar) sidebarW = Math.max(limits.sidebar.min, sidebarW - over());
  const order: ("sidebar" | "list")[] = keep === "sidebar" ? ["list", "sidebar"] : ["sidebar", "list"];
  for (const pane of order) {
    if (over() <= 0) break;
    if (pane === "sidebar" && sidebarW > 0) {
      sidebarW = 0;
      autoSidebar = true;
    } else if (pane === "list" && listW > 0) {
      listW = 0;
      autoList = true;
    }
  }
  // Si al ocultar uno sobró lugar, el que queda recupera su ancho elegido (sin pasarse).
  if (sidebarW > 0) sidebarW = Math.min(l.sidebar, Math.max(sidebarW, winW - listW - limits.mainMin));
  if (listW > 0) listW = Math.min(l.list, Math.max(listW, winW - sidebarW - limits.mainMin));
  return { showSidebar: sidebarW > 0, showList: listW > 0, sidebarW, listW, autoSidebar, autoList };
}
