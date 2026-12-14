import { flushSync } from "react-dom";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { BulkPanel } from "./components/BulkPanel";
import { MenuBar, type BarItem, type BarMenu } from "./components/MenuBar";
import { Preferences } from "./components/Preferences";
import { About } from "./components/About";
import { QuickOpen } from "./components/QuickOpen";
import { UpdateToast, type UpdateStep } from "./components/UpdateToast";
import { GettingStarted } from "./components/GettingStarted";
import { DEFAULT_PREFS, withDefaults, type Prefs, type PrefsTab } from "./lib/prefs";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { fitLayout } from "./lib/layout";
import { Plus } from "lucide-react";
import { MoveDialog } from "./components/MoveDialog";
import { RenameFolderDialog } from "./components/RenameFolderDialog";
import { ContextMenu, type ContextMenuState } from "./components/ContextMenu";
import type { MenuEntry } from "./components/Menu";
import { TransferDialog, type TransferRequest } from "./components/TransferDialog";
import { badgeAtCursor, collision, dropFolder, isSidebarDrop, parseDragId, useEdgeScroll } from "./lib/dnd";
import {
  applyLocally,
  skippedNote,
  planFolders,
  planRemove,
  planTrash,
  planDeleteFolder,
  planRenameFolder,
  plural,
  prettyPath,
  cleanPath,
  foldPath,
  inSubtree,
  renamedPath,
  renamedFolderList,
  folderListWithout,
  renameOrder,
  deleteOrder,
  type FolderMode,
  type NoteChange,
  type OrderOp,
  type Plan,
} from "./lib/bulk";
import { NoteList } from "./components/NoteList";
import { ask } from "@tauri-apps/plugin-dialog";
import { NoteView, type NoteFlag } from "./components/NoteView";
import { Sash } from "./components/Sash";
import { Sidebar, type SpecialCounts } from "./components/Sidebar";
import { Welcome } from "./components/Welcome";
import { SearchResults } from "./components/SearchResults";
import { StatusBar } from "./components/StatusBar";
import { DEFAULT_CUSTOM, PALETTES, PALETTE_VARS, customVars, type CustomTheme } from "./lib/palettes";
import { fontVars } from "./lib/fonts";
import { api, type AttachResult } from "./lib/api";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { NOTE_FONT, UI_ZOOM, clampFont, clampZoom } from "./components/TextSize";
import { sortNotes } from "./lib/sorting";
import {
  TAGS_SECTION,
  ancestorsOf,
  buildTagTree,
  findNode,
  matchesSelection,
  normTag,
} from "./lib/tags";
import { flattenTree, folderKey, foldersToReveal, notesByTag, type ListRow } from "./lib/tree";
import { THEMES, type NoteMeta, type SearchHit, type Selection, type Sort, type Startup, type ThemeChoice, type UpdateInfo, type VaultInfo, type Workspace, type WorkspaceState } from "./lib/types";
import { usePersisted } from "./lib/usePersisted";
import { mark, sendTrace } from "./lib/trace";

const CUSTOM: Sort = { key: "custom", dir: "asc" };

/** Límites de ancho de Notable 1.5.1 (sidebar 165–350, lista 193–450, nota ≥ 327). */
const SIDEBAR_W = { min: 165, max: 350, def: 230 };
const LIST_W = { min: 193, max: 450, def: 300 };
const MAIN_MIN = 327;
/** Ventana angosta: si la nota quedaría con menos que esto, se ocultan paneles en vez de apretar más. */
const MAIN_FIT = 440;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface Layout {
  sidebar: number;
  list: number;
  hideSidebar: boolean;
  hideList: boolean;
  /** Focus Mode de Notable: solo la nota. */
  focus: boolean;
}
const DEFAULT_LAYOUT: Layout = { sidebar: SIDEBAR_W.def, list: LIST_W.def, hideSidebar: false, hideList: false, focus: false };
const FLASH_MS = 1400;
/** Primera búsqueda de versión nueva: unos segundos después de abrir, para no demorar el arranque. */
const UPDATE_FIRST_CHECK_MS = 5000;
const UPDATE_EVERY_MS = 12 * 60 * 60 * 1000;
/** Tope para guardar al cerrar la ventana (el backend cierra igual a los 8 s). */
const CLOSE_SAVE_MS = 5000;

type Flash = { kind: "tag" | "note"; id: string } | null;

/**
 * Al cambiar de tema cambia toda la ventana, y WebKit pinta sus capas (barra, lista, nota) por
 * separado: por un instante se podían ver dos temas mezclados. Se tapa todo con el fondo del tema
 * nuevo durante dos cuadros; al destaparse, la ventana entera se repinta junta.
 */
function coverWhileRepainting() {
  const cover = document.createElement("div");
  cover.className = "theme-cover";
  document.body.append(cover);
  const uncover = () => cover.remove();
  requestAnimationFrame(() => requestAnimationFrame(uncover));
  window.setTimeout(uncover, 250); // con la ventana minimizada no hay cuadros
}

export default function App() {
  const [startup, setStartup] = useState<Startup | null>(null);
  const [vault, setVaultRaw] = useState<VaultInfo | null>(null);
  /** Carpeta del workspace en pantalla. Lo que llega tarde de otro (un escaneo, una respuesta, un
   *  rollback) se ignora: mostraría las notas de uno mientras el backend escribe en el otro. */
  const shownDir = useRef<string | null>(null);
  const setVault = useCallback(
    (next: VaultInfo | null | ((v: VaultInfo | null) => VaultInfo | null)) =>
      setVaultRaw((cur) => {
        const v = typeof next === "function" ? next(cur) : next;
        return v && v.dataDir !== shownDir.current ? cur : v;
      }),
    [],
  );
  const [error, setError] = useState<string | null>(null);
  /** Aviso de éxito (se va solo). */
  const [notice, setNotice] = useState<string | null>(null);
  /** Versión nueva publicada (solo copias instaladas desde un paquete del release). */
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateStep, setUpdateStep] = useState<UpdateStep>({ kind: "available" });
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [active, setActive] = useState<string | null>(null);
  /** El estado de navegación es por workspace: cada uno recuerda su tag, nota y carpetas abiertas. */
  const ws = `@${active ?? "none"}`;
  const [selection, setSelection] = usePersisted<Selection>(`selection${ws}`, { kind: "all" });
  const [sort, setSort] = usePersisted<Sort>("sort", { key: "created", dir: "desc" });
  const [noteId, setNoteId] = usePersisted<string | null>(`note${ws}`, null);
  const [expanded, setExpanded] = usePersisted<string[]>(`expanded${ws}`, [TAGS_SECTION]);
  /** Carpetas abiertas en el árbol de la columna del medio (independiente del sidebar). */
  const [treeExpanded, setTreeExpanded] = usePersisted<string[]>(`treeExpanded${ws}`, []);
  /** true = lista plana con todas las notas (como Notable); false = árbol de carpetas. */
  const [flat, setFlat] = usePersisted<boolean>("flat", false);
  /** Carpeta (clave de orden) desde la que se eligió la nota: Alt+↑/↓ reordena ahí. */
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  /** Sube en 1 cada vez que elegís una vista en el sidebar (o Alt+←): la lista vuelve arriba. */
  const [listTop, setListTop] = useState(0);
  const [flash, setFlash] = useState<Flash>(null);
  /** Modo edición (como Notable: se mantiene al cambiar de nota). */
  const [editing, setEditing] = useState(false);
  const [split, setSplit] = usePersisted<boolean>("split", false);
  /** Selección múltiple (ids, en orden de pantalla). Vacía = una sola nota, la abierta. */
  const [multi, setMulti] = useState<string[]>([]);
  const multiSet = useMemo(() => new Set(multi), [multi]);
  /** Punto de partida de Shift+click. */
  const anchor = useRef<string | null>(null);
  /** Notas que se están arrastrando. */
  const [dragging, setDragging] = useState<string[] | null>(null);
  /** Notas soltadas sobre una carpeta: el popup pregunta mover o agregar. */
  const [pendingDrop, setPendingDrop] = useState<{ ids: string[]; target: string } | null>(null);
  /** Última acción en bloque: el aviso ofrece deshacerla (también Ctrl+Z fuera del editor). */
  /** Deshacer: cambios de carpetas, o (`run`) una mudanza a otro workspace. Vale solo en `active`. */
  const [undo, setUndo] = useState<{ text: string; dir: string | null; changes?: NoteChange[]; run?: () => Promise<void> } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  /** Carpeta que se está renombrando (diálogo abierto). */
  const [renaming, setRenaming] = useState<string | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const [transfer, setTransfer] = useState<TransferRequest | null>(null);
  /** Cambiando de workspace: nada se puede tocar hasta que la pantalla sea la del nuevo. */
  const [switching, setSwitching] = useState(false);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 15000);
    return () => window.clearTimeout(t);
  }, [undo]);
  /** Preferencias (File → Preferences). */
  const [storedPrefs, setPrefs] = usePersisted<Prefs>("prefs", DEFAULT_PREFS);
  const prefs = withDefaults(storedPrefs);
  /** Barra de menú: menú abierto; diálogos de Preferences, atajos y About. */
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  /** Preferences abierto en una pestaña (null = cerrado); About aparte. */
  const [prefsTab, setPrefsTab] = useState<PrefsTab | null>(null);
  const [about, setAbout] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  // Recorrido de bienvenida: se abre solo una vez, cuando la app arrancó sin workspaces
  // (primera vez) y ya se agregó uno. Quien ya usaba la app no lo ve solo (Help lo abre).
  const [tour, setTour] = useState(false);
  const [tourSeen, setTourSeen] = usePersisted("tourSeen", false);
  const firstRun = useRef(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  /** Guarda la nota que se está editando (lo registra NoteView): se llama antes de cerrar. */
  const flushRef = useRef<((recover?: boolean) => Promise<boolean>) | null>(null);
  /** Archivos renombrados al guardar (id viejo -> nuevo), para startTransfer. */
  const renames = useRef(new Map<string, string>());
  /** Guardar antes de cerrar, sin colgar el cierre: si falla, el error ya se mostró; si a los
   *  CLOSE_SAVE_MS no terminó, se cierra igual (y el backend cierra a los 8 s si esto no corre). */
  const flushBeforeClose = useCallback(
    () =>
      Promise.race([
        // Si no se puede guardar, el texto queda en una copia y se avisa al volver a abrir.
        (flushRef.current?.(true) ?? Promise.resolve(true)).then(() => {}, () => {}),
        new Promise<void>((resolve) => setTimeout(resolve, CLOSE_SAVE_MS)),
      ]),
    [],
  );
  // Cerrar la ventana (X, Alt+F4, Quit): primero se guarda lo pendiente, después se cierra.
  useEffect(() => {
    const un = getCurrentWindow().onCloseRequested(flushBeforeClose);
    return () => {
      un.then((f) => f());
    };
  }, [flushBeforeClose]);
  /** Nota recién creada: el editor arranca con "Untitled" seleccionado. */
  const [newNoteId, setNewNoteId] = useState<string | null>(null);
  /** Búsqueda: por defecto dentro de la vista actual; "Search everywhere" la abre a todo. */
  const [query, setQuery] = useState("");
  const [searchAll, setSearchAll] = useState(false);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [layout, setLayout] = usePersisted<Layout>("layout", DEFAULT_LAYOUT);
  // Ventana angosta: las columnas se angostan y, si no alcanza, se ocultan solas (lib/layout.ts).
  const [winW, setWinW] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWinW(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  /** Si entra un solo panel, cuál queda: el último que mostraste a mano. */
  const [keepPane, setKeepPane] = useState<"sidebar" | "list">("list");
  const fit = useMemo(
    () => fitLayout(winW, layout, keepPane, { sidebar: SIDEBAR_W, list: LIST_W, mainMin: MAIN_FIT }),
    [winW, layout, keepPane],
  );
  /** Botón/atajo de panel: si estaba oculto por falta de lugar, se muestra (y se oculta el otro). */
  const toggleSidebar = useCallback(() => {
    if (fit.autoSidebar) setKeepPane("sidebar");
    else setLayout((l) => ({ ...l, hideSidebar: !l.hideSidebar }));
  }, [fit.autoSidebar, setLayout]);
  const toggleList = useCallback(() => {
    if (fit.autoList) setKeepPane("list");
    else setLayout((l) => ({ ...l, hideList: !l.hideList }));
  }, [fit.autoList, setLayout]);
  const [theme, setTheme] = usePersisted<ThemeChoice>("theme", "warnotes");
  const [custom, setCustom] = usePersisted<CustomTheme>("customTheme", DEFAULT_CUSTOM);
  // Tamaño del texto de las notas (px) y zoom de toda la interfaz (como Ctrl+= de Notable).
  const [noteFont, setNoteFont] = usePersisted<number>("noteFont", NOTE_FONT.default);
  const [uiZoom, setUiZoom] = usePersisted<number>("uiZoom", UI_ZOOM.default);
  useEffect(() => {
    document.documentElement.style.setProperty("--note-font-size", `${clampFont(noteFont)}px`);
  }, [noteFont]);
  useEffect(() => {
    getCurrentWebview().setZoom(clampZoom(uiZoom)).catch(console.error);
  }, [uiZoom]);
  // Las fuentes eran parte del tema Custom; ahora son de Preferences (para cualquier tema).
  useEffect(() => {
    if (storedPrefs.fontText === undefined && storedPrefs.fontCode === undefined && (custom.fontText || custom.fontCode)) {
      setPrefs({ ...withDefaults(storedPrefs), fontText: custom.fontText ?? "", fontCode: custom.fontCode ?? "" });
    }
  }, [storedPrefs, custom.fontText, custom.fontCode, setPrefs]);
  // Tema = base (atributo data-theme) + colores del perfil Custom + fuentes elegidas, como
  // variables en línea. Se guardan para que index.html las aplique antes del primer render.
  const shownBase = useRef<string | null>(null);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const base = theme === "custom" ? custom.base : theme;
    if (shownBase.current !== null && shownBase.current !== base) coverWhileRepainting();
    shownBase.current = base;
    root.dataset.theme = base;
    for (const v of PALETTE_VARS) root.style.removeProperty(v);
    const vars = { ...(theme === "custom" ? customVars(custom) : {}), ...fontVars(prefs.fontText, prefs.fontCode) };
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    try {
      localStorage.setItem("warnotes:themeVars", JSON.stringify(vars));
    } catch {
      /* sin storage: se recalcula al abrir */
    }
  }, [theme, custom, prefs.fontText, prefs.fontCode]);
  const customLabel = [
    THEMES.find((t) => t.id === custom.base)?.label ?? custom.base,
    PALETTES.find((p) => p.id === custom.palette)?.label,
    Object.keys(custom.overrides).length ? "tweaks" : undefined,
  ]
    .filter(Boolean)
    .join(" + ");

  useEffect(() => {
    mark("first render");
    api
      .startup()
      .then((s) => {
        mark("startup received");
        firstRun.current = !s.vault && s.workspaces.length === 0;
        setStartup(s);
        shownDir.current = s.vault?.dataDir ?? null;
        setVault(s.vault);
        setWorkspaces(s.workspaces);
        setActive(s.active);
        setError(s.error);
      })
      .catch((e) => setError(String(e)));
    const unlisten = api.onVaultChanged(setVault);
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  // Textos que no se pudieron guardar (disco lleno, un conflicto al cerrar): se avisa una vez cada uno.
  const [recoveredSeen, setRecoveredSeen] = usePersisted<string[]>("recoveredSeen", []);
  useEffect(() => {
    const fresh = (startup?.recovered ?? []).filter((p) => !recoveredSeen.includes(p));
    if (fresh.length === 0) return;
    setRecoveredSeen(startup?.recovered ?? []);
    setError(`WarNotes kept text it couldn't save last time:\n${fresh.slice(0, 5).join("\n")}`);
  }, [startup, recoveredSeen, setRecoveredSeen]);

  // La ventana arranca oculta (sin el destello blanco de WebKit) y aparece con la UI ya armada.
  // Si no llegara a pasar (un error al arrancar), el backend la muestra igual a los 3 s.
  const ready = startup !== null || error !== null;
  useEffect(() => {
    if (!ready) return;
    mark("show requested");
    getCurrentWindow()
      .show()
      .catch(() => {})
      .finally(() => {
        mark("window shown");
        // Después del primer cuadro dibujado con las notas: lo que el usuario ve como "abrió".
        requestAnimationFrame(() =>
          setTimeout(() => {
            mark("painted");
            sendTrace();
          }),
        );
      });
  }, [ready]);

  useEffect(() => {
    if (!startup || tourSeen) return;
    if (!firstRun.current) setTourSeen(true);
    else if (vault) setTour(true);
  }, [startup, vault, tourSeen, setTourSeen]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [flash]);

  const notes = vault?.notes ?? [];
  const order = vault?.order.lists;
  const extraFolders = vault?.folders;
  const tree = useMemo(() => buildTagTree(notes, extraFolders), [notes, extraFolders]);
  const direct = useMemo(() => notesByTag(notes), [notes]);
  const expandedSet = useMemo(() => new Set(treeExpanded), [treeExpanded]);
  const counts = useMemo<SpecialCounts>(() => {
    const c = { all: 0, favorites: 0, trash: 0 };
    for (const n of notes) {
      if (n.deleted) {
        c.trash++;
        continue;
      }
      c.all++;
      if (n.favorited) c.favorites++;
    }
    return c;
  }, [notes]);

  const folderNode = selection.kind === "tag" ? findNode(tree, selection.path) : null;
  const hasSubfolders = (folderNode?.children.length ?? 0) > 0;
  const inTree = folderNode !== null && hasSubfolders && !flat;
  /** Clave de orden de la vista como lista plana. */
  const flatKey =
    selection.kind === "tag"
      ? hasSubfolders
        ? `tag:${selection.path}/**`
        : folderKey(selection.path)
      : selection.kind;
  const flatStored = order?.[flatKey];

  /** Todas las notas de la vista, incluidas las que están en carpetas cerradas. */
  const subtree = useMemo(() => notes.filter((n) => matchesSelection(n, selection, true)), [notes, selection]);

  const rows = useMemo<ListRow[]>(() => {
    const sortWith = (key: string, list: NoteMeta[]) => {
      const st = order?.[key];
      return sortNotes(list, st?.active ? CUSTOM : sort, st?.ids);
    };
    if (inTree && folderNode) {
      return flattenTree(folderNode, direct, expandedSet, (path, list) => sortWith(folderKey(path), list));
    }
    return sortWith(flatKey, subtree).map((note) => ({ kind: "note" as const, note, depth: 0, orderKey: flatKey }));
  }, [inTree, folderNode, direct, expandedSet, order, sort, flatKey, subtree]);

  /** Notas visibles en orden de pantalla (sin repetir): lo que recorren ↑/↓. */
  const searching = query.trim() !== "";
  const notesById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  const treeVisible = useMemo(() => {
    const seen = new Set<string>();
    return rows.flatMap((r) => (r.kind === "note" && !seen.has(r.note.id) && seen.add(r.note.id) ? [r.note] : []));
  }, [rows]);
  /** Lo que recorren ↑/↓: resultados si se está buscando, si no las notas visibles. */
  const visible = useMemo(
    () =>
      searching
        ? (hits ?? []).flatMap((h) => {
            const n = notesById.get(h.id);
            return n ? [n] : [];
          })
        : treeVisible,
    [searching, hits, notesById, treeVisible],
  );
  const current = (searching ? notesById.get(noteId ?? "") : subtree.find((n) => n.id === noteId)) ?? null;

  // Búsqueda con 100 ms de pausa; se repite si cambian las notas (p. ej. al guardar).
  const scope: Selection = searchAll ? { kind: "all" } : selection;
  const scopeKey = JSON.stringify(scope);
  useEffect(() => {
    if (!searching) {
      setHits(null);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      api
        .search(query, JSON.parse(scopeKey) as Selection)
        .then((h) => alive && setHits(h))
        .catch((e) => alive && setError(String(e)));
    }, 100);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [searching, query, scopeKey, vault?.notes]);

  // Mientras buscás, la nota abierta es el primer resultado (salvo que elijas otro).
  useEffect(() => {
    if (searching && hits && visible.length > 0 && !visible.some((n) => n.id === noteId)) setNoteId(visible[0].id);
  }, [searching, hits, visible, noteId, setNoteId]);

  // Cambiar de vista, búsqueda o workspace limpia la selección múltiple.
  const viewKey = `${active}|${JSON.stringify(selection)}|${query}|${searchAll}`;
  useEffect(() => setMulti([]), [viewKey]);
  // Si una nota seleccionada deja de estar visible (se movió, se borró), sale de la selección.
  useEffect(() => {
    setMulti((m) => {
      const ids = new Set(visible.map((n) => n.id));
      const kept = m.filter((id) => ids.has(id));
      return kept.length === m.length ? m : kept.length > 1 ? kept : [];
    });
  }, [visible]);

  const customKeys = useMemo(
    () => new Set(Object.entries(order ?? {}).flatMap(([k, v]) => (v.active ? [k] : []))),
    [order],
  );

  // "Untitled" seleccionado solo la primera vez que se abre el editor de una nota nueva.
  useEffect(() => {
    if (newNoteId && (!editing || current?.id !== newNoteId)) setNewNoteId(null);
  }, [editing, current?.id, newNoteId]);

  // Si la nota elegida no está en la vista, elegir la primera visible.
  useEffect(() => {
    if (!current && visible.length > 0) setNoteId(visible[0].id);
  }, [current, visible, setNoteId]);

  /** Ir a un tag desde un link, chip o la ruta: lo despliega en el sidebar y lo resalta. */
  const goToTag = useCallback(
    (path: string) => {
      const p = normTag(path);
      setSelection({ kind: "tag", path: p });
      setExpanded((prev) => [...new Set([...prev, ...ancestorsOf(p), TAGS_SECTION])]);
      setCurrentKey(null);
      setFlash({ kind: "tag", id: p });
    },
    [setSelection, setExpanded],
  );

  /** Resuelve un @note/: por id exacto, después por nombre de archivo, después por título. */
  const openNote = useCallback(
    (target: string) => {
      const base = (s: string) => s.split("/").pop() ?? s;
      const n =
        notes.find((x) => x.id === target) ??
        notes.find((x) => base(x.id) === base(target)) ??
        notes.find((x) => x.title === target.replace(/\.[^.]+$/, ""));
      if (!n) return;
      if (!matchesSelection(n, selection, true)) {
        setSelection({ kind: n.deleted ? "trash" : "all" });
      } else if (selection.kind === "tag") {
        // Desplegar las carpetas del árbol que la contienen.
        const reveal = foldersToReveal(n, selection.path);
        setTreeExpanded((prev) => [...new Set([...prev, ...reveal])]);
      }
      setNoteId(n.id);
      setCurrentKey(null);
      setFlash({ kind: "note", id: n.id });
    },
    [notes, selection, setSelection, setNoteId, setTreeExpanded],
  );

  /** Guarda el orden manual de una carpeta/lista (optimista: la UI no espera al disco). */
  const saveOrder = useCallback(
    async (key: string, ids: string[], active: boolean) => {
      const before = vault?.order;
      if (!before) return;
      setVault((v) => v && { ...v, order: { ...v.order, lists: { ...v.order.lists, [key]: { active, ids } } } });
      try {
        const saved = await api.setListOrder(key, ids, active);
        setVault((v) => v && { ...v, order: saved });
      } catch (e) {
        setVault((v) => v && { ...v, order: before });
        setError(String(e));
      }
    },
    [vault],
  );

  /** Cambia las carpetas de una nota. Si la nota sale de la vista actual, la vista la sigue. */
  const setNoteFolders = useCallback(
    async (note: NoteMeta, next: string[], mtime?: number): Promise<VaultInfo | null> => {
      const prev = vault;
      if (!prev) return null;
      const moved = { ...note, tags: next };
      const dir = prev.dataDir;
      setVault((v) => v && { ...v, notes: v.notes.map((n) => (n.id === note.id ? moved : n)) });
      if (!matchesSelection(moved, selection, true)) {
        if (next.length > 0) goToTag(next[0]);
        else setSelection({ kind: "all" });
      } else if (selection.kind === "tag") {
        setTreeExpanded((p) => [...new Set([...p, ...foldersToReveal(moved, selection.path)])]);
      }
      try {
        const info = await api.setNoteFolders(note.id, next, mtime);
        setVault(info);
        return info;
      } catch (e) {
        // Solo lo que se había cambiado: el resto puede tener novedades del disco.
        setVault((v) => (v?.dataDir === dir ? { ...v, notes: v.notes.map((n) => (n.id === note.id ? { ...n, tags: note.tags } : n)) } : v));
        setError(String(e));
        return null;
      }
    },
    [vault, selection, goToTag, setSelection, setTreeExpanded],
  );

  const toggleNoteFolder = (note: NoteMeta, path: string, on: boolean, mtime: number) => {
    const cur = note.tags.map(normTag);
    const next = on ? (cur.includes(path) ? cur : [...cur, path]) : cur.filter((t) => t !== path);
    return setNoteFolders(note, next, mtime);
  };

  const createFolderFor = async (note: NoteMeta, path: string, mtime: number): Promise<VaultInfo | null> => {
    const p = normTag(path);
    if (!p) return null;
    try {
      const info = await api.createFolder(p);
      setVault((v) => (v?.dataDir === info.dataDir ? { ...v, folders: info.folders } : v));
    } catch (e) {
      setError(String(e));
      return null;
    }
    return toggleNoteFolder(note, p, true, mtime);
  };

  /** Nota vecina en pantalla: a dónde ir cuando la actual sale de la vista. */
  const neighborOf = (id: string) => {
    const i = visible.findIndex((n) => n.id === id);
    return (visible[i + 1] ?? visible[i - 1])?.id ?? null;
  };

  /** Favorito, pin, papelera. Si la nota sale de la vista (p. ej. a Trash), pasa a la vecina. */
  const setFlag = async (note: NoteMeta, flag: NoteFlag, value: boolean, mtime: number): Promise<VaultInfo | null> => {
    const prev = vault;
    if (!prev) return null;
    const changed = { ...note, [flag]: value };
    const leaves = !matchesSelection(changed, selection, true);
    const neighbor = leaves ? neighborOf(note.id) : null;
    setVault((v) => v && { ...v, notes: v.notes.map((n) => (n.id === note.id ? changed : n)) });
    if (leaves) setNoteId(neighbor);
    try {
      const info = await api.setNoteFlags(note.id, { [flag]: value }, mtime);
      setVault(info);
      return info;
    } catch (e) {
      setVault((v) => (v?.dataDir === prev.dataDir ? { ...v, notes: v.notes.map((n) => (n.id === note.id ? { ...n, [flag]: note[flag] } : n)) } : v));
      setError(String(e));
      return null;
    }
  };

  const deleteForever = async (note: NoteMeta) => {
    const ok = await ask(
      `“${note.title}” goes to your system trash. You can still recover it from your file manager's Trash.`,
      { title: "Delete permanently?", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel" },
    );
    if (!ok) return;
    const neighbor = neighborOf(note.id);
    try {
      setVault(await api.deleteNotePermanently(note.id));
      setNoteId(neighbor);
    } catch (e) {
      setError(String(e));
    }
  };

  /** Subcarpeta tocada en la columna del medio: queda resaltada y ahí se crean notas y carpetas. */
  const [listFolder, setListFolder] = useState<string | null>(null);
  useEffect(() => setListFolder(null), [viewKey]);
  /**
   * "Donde estás parado" (como el explorador de VS Code): la subcarpeta que tocaste en la
   * lista, si no la carpeta de la nota que tocaste, si no la carpeta elegida en el sidebar.
   */
  const here: string | null = (() => {
    if (selection.kind !== "tag") return null;
    if (listFolder) return listFolder;
    if (inTree && currentKey?.startsWith("tag:") && !currentKey.endsWith("/**")) return currentKey.slice(4);
    return selection.path;
  })();
  const hereLabel = here ? prettyPath(here) : selection.kind === "favorites" ? "Favorites" : "no folder";
  /** Que se vea lo recién creado en el árbol de la lista: abrir las carpetas hasta `path`. */
  const revealInList = (path: string) => {
    if (selection.kind !== "tag") return;
    const inside = [...ancestorsOf(path), path].filter((p) => p.startsWith(`${selection.path}/`));
    if (inside.length > 0) setTreeExpanded((prev) => [...new Set([...prev, ...inside])]);
  };

  /** Botón + / Ctrl+N: nota nueva "donde estás parado" (o favorita, si estás en Favorites). */
  const newNote = async () => {
    if (!vault) return;
    const folder = here;
    if (selection.kind === "trash") setSelection({ kind: "all" });
    try {
      const r = await api.createNote(folder, selection.kind === "favorites");
      setVault(r.vault);
      if (folder) revealInList(folder);
      setListFolder(null);
      setNoteId(r.id);
      setNewNoteId(r.id);
      setEditing(true);
      // La próxima nota nueva va a la misma carpeta.
      setCurrentKey(inTree && folder ? folderKey(folder) : null);
      setFlash({ kind: "note", id: r.id });
    } catch (e) {
      setError(String(e));
    }
  };

  /** Click en una nota: simple abre; Ctrl suma o saca; Shift selecciona el rango. */
  const selectNote = (id: string, key: string | null, mods: { ctrl: boolean; shift: boolean }) => {
    setListFolder(null);
    const order = visible.map((n) => n.id);
    if (mods.shift) {
      let a = order.indexOf(anchor.current ?? current?.id ?? id);
      // El ancla quedó en una nota que ya no se ve (p. ej. se buscó después): vale la abierta.
      if (a < 0) a = order.indexOf(current?.id ?? "");
      const b = order.indexOf(id);
      if (a < 0) a = b;
      const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      if (range.length > 1) {
        setMulti(range);
        return;
      }
    } else if (mods.ctrl) {
      const base = multi.length > 0 ? multi : current ? [current.id] : [];
      const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
      anchor.current = id;
      if (next.length > 1) {
        setMulti(order.filter((x) => next.includes(x)));
        return;
      }
      setMulti([]);
      if (next[0]) setNoteId(next[0]);
      return;
    }
    anchor.current = id;
    setMulti([]);
    setNoteId(id);
    setCurrentKey(key);
  };

  /** Quick Open: sale de la búsqueda y de la selección múltiple, y abre la nota en su lugar. */
  const openFromQuick = (id: string) => {
    setQuickOpen(false);
    setQuery("");
    setMulti([]);
    setListFolder(null);
    anchor.current = id;
    openNote(id);
  };

  /** Vista "desde la que" se mueven las notas: la búsqueda en todas las notas cuenta como All. */
  const view: Selection = searching ? scope : selection;
  const viewLabel =
    view.kind === "tag"
      ? prettyPath(view.path)
      : { all: "All Notes", favorites: "Favorites", untagged: "All Notes", trash: "Trash" }[view.kind];
  const notesFor = (ids: string[]) => ids.flatMap((id) => notesById.get(id) ?? []);

  /**
   * Escribe cambios de carpetas/papelera en las notas (UI optimista) y avisa fallas parciales.
   * false si el backend no respondió: la UI vuelve a como estaba.
   */
  const applyChanges = async (changes: NoteChange[]): Promise<boolean> => {
    if (!vault) return false;
    const prev = vault;
    setVault((v) => v && { ...v, notes: applyLocally(v.notes, changes) });
    setMulti([]);
    try {
      const r = await api.updateNotes(changes);
      setVault(r.vault);
      if (r.failed.length > 0) {
        setError(`${plural(r.failed.length, "note")} could not be changed:\n${r.failed.slice(0, 5).join("\n")}`);
      }
      return true;
    } catch (e) {
      const before = new Map(prev.notes.map((n) => [n.id, n]));
      const touched = new Set(changes.map((c) => c.id));
      setVault((v) => {
        if (v?.dataDir !== prev.dataDir) return v;
        const back = (n: NoteMeta) => ({ ...n, tags: before.get(n.id)?.tags ?? n.tags, deleted: before.get(n.id)?.deleted ?? n.deleted });
        return { ...v, notes: v.notes.map((n) => (touched.has(n.id) ? back(n) : n)) };
      });
      setError(String(e));
      return false;
    }
  };

  /** Aplica un plan (UI optimista), avisa fallas parciales y deja la acción lista para deshacer. */
  const runPlan = async (plan: Plan, text: string | null) => {
    if (!vault) return;
    if (plan.apply.length === 0) {
      if (plan.skipped.length > 0) setError(`Nothing changed${skippedNote(plan.skipped)}.`);
      else setNotice("Nothing to change: they're already there.");
      return;
    }
    const dir = vault.dataDir;
    if (!(await applyChanges(plan.apply))) return;
    if (text) {
      setNotice(null);
      if (dir === shownDir.current) setUndo({ text: text + skippedNote(plan.skipped), dir, changes: plan.undo });
    } else {
      setUndo(null);
      setNotice("Undone.");
    }
  };

  const changeFolders = (ids: string[], target: string, mode: FolderMode, note = "") => {
    const plan = planFolders(notesFor(ids), target, mode, view);
    const verb = mode === "move" ? "Moved" : "Added";
    void runPlan(plan, `${verb} ${plural(plan.apply.length, "note")} to ${prettyPath(target)}${note}`);
  };
  const removeFromView = (ids: string[]) => {
    const plan = planRemove(notesFor(ids), view);
    void runPlan(plan, `Removed ${plural(plan.apply.length, "note")} from ${viewLabel}`);
  };
  const trashMany = (ids: string[], deleted: boolean) => {
    const plan = planTrash(notesFor(ids), deleted);
    void runPlan(plan, `${deleted ? "Moved" : "Restored"} ${plural(plan.apply.length, "note")} ${deleted ? "to Trash" : "from Trash"}`);
  };
  /** Delete Permanently en bloque, desde la papelera: van a la del sistema (no hay Undo en la app). */
  const deleteManyForever = async (ids: string[]) => {
    const notes = notesFor(ids).filter((n) => n.deleted);
    if (notes.length === 0) return;
    const what = notes.length === 1 ? `“${notes[0].title}” goes` : `${plural(notes.length, "note")} go`;
    const ok = await ask(`${what} to your system trash. You can still recover them from your file manager's Trash.`, {
      title: "Delete permanently?",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
    try {
      const r = await api.deleteNotesPermanently(notes.map((n) => n.id));
      setMulti([]);
      setUndo(null);
      setVault(r.vault);
      if (r.failed.length > 0) {
        setError(`${plural(r.failed.length, "note")} could not be deleted:\n${r.failed.slice(0, 5).join("\n")}`);
      } else {
        setNotice(`Deleted ${plural(notes.length, "note")}. They're in your system trash.`);
      }
    } catch (e) {
      setError(String(e));
    }
  };
  const undoLast = () => {
    if (undo && undo.dir !== shownDir.current) setUndo(null);
    else if (undo?.run) void undo.run();
    else if (undo?.changes) void runPlan({ apply: undo.changes, undo: [], skipped: [] }, null);
  };

  // ---------- Renombrar y borrar carpetas ----------
  // Las notas se reescriben con update_notes (mismo camino verificado que mover); la lista de carpetas
  // creadas a mano y el orden manual acompañan. Undo deja todo exactamente como estaba.

  /** Todas las carpetas del árbol (las de las notas, las creadas a mano y sus padres). */
  const allFolderPaths = () => {
    const out: string[] = [];
    const walk = (nodes: typeof tree) => nodes.forEach((n) => (out.push(n.path), walk(n.children)));
    walk(tree);
    return out;
  };
  /** Notas visibles (no en la papelera) dentro de la carpeta o sus subcarpetas. */
  const liveNotesIn = (path: string) => notes.filter((n) => !n.deleted && n.tags.some((t) => inSubtree(normTag(t), path)));

  const takeFolders = (info: VaultInfo) => setVault((v) => (v?.dataDir === info.dataDir ? { ...v, folders: info.folders } : v));
  const applyOrder = async (dir: string, ops: OrderOp[]) => {
    for (const op of ops) {
      const order = await api.setListOrder(op.key, op.value?.ids ?? [], op.value?.active ?? false);
      setVault((v) => (v?.dataDir === dir ? { ...v, order } : v));
    }
  };
  /** La vista abierta y las carpetas desplegadas siguen a la carpeta renombrada. */
  const followRename = (from: string, to: string) => {
    const move = (p: string) => renamedPath(p, from, to);
    setSelection((s) => (s.kind === "tag" ? { kind: "tag", path: move(s.path) } : s));
    setExpanded((prev) => [...new Set(prev.map(move))]);
    setTreeExpanded((prev) => [...new Set(prev.map(move))]);
  };

  /** Renombra `from` (con sus subcarpetas). false = no se hizo (el diálogo queda abierto). */
  const renameFolder = async (from: string, raw: string): Promise<boolean> => {
    if (!vault) return false;
    const wanted = cleanPath(raw);
    if (!wanted) return false;
    if (wanted === from) return true;
    if (foldPath(wanted).startsWith(`${foldPath(from)}/`)) {
      setError(`“${prettyPath(wanted)}” is inside “${prettyPath(from)}”: a folder can't go inside itself.`);
      return false;
    }
    // Si ya hay una carpeta con ese nombre (aunque cambien mayúsculas o tildes), las dos se unen con el
    // nombre que ya tenía. Cambiar solo mayúsculas de la misma carpeta es un renombrado común.
    const existing = allFolderPaths().find((x) => foldPath(x) === foldPath(wanted) && !inSubtree(x, from));
    const to = existing ?? wanted;
    if ((await flushRef.current?.()) === false) return false;
    const dir = vault.dataDir;
    const plan = planRenameFolder(vault.notes, from, to);
    const foldersBefore = vault.folders;
    const foldersAfter = renamedFolderList(foldersBefore, from, to);
    const order = renameOrder(vault.order.lists, from, to);
    try {
      if (plan.apply.length > 0 && !(await applyChanges(plan.apply))) return false;
      if (foldersAfter.join("\n") !== foldersBefore.join("\n")) takeFolders(await api.setFolders(foldersAfter));
      await applyOrder(dir, order.apply);
    } catch (e) {
      setError(String(e));
      return false;
    }
    followRename(from, to);
    setFlash({ kind: "tag", id: to });
    const merged = existing !== undefined;
    const what = merged ? `Merged ${prettyPath(from)} into ${prettyPath(to)}` : `Renamed ${prettyPath(from)} to ${prettyPath(to)}`;
    setNotice(null);
    setUndo({
      text: what + (plan.apply.length > 0 ? ` (${plural(plan.apply.length, "note")})` : "") + skippedNote(plan.skipped),
      dir,
      run: async () => {
        setUndo(null);
        try {
          if (plan.undo.length > 0 && !(await applyChanges(plan.undo))) return;
          takeFolders(await api.setFolders(foldersBefore));
          await applyOrder(dir, order.undo);
          // Después de unir dos carpetas, la de destino ya existía: la vista se queda ahí.
          if (!merged) followRename(to, from);
          setNotice("Undone.");
        } catch (e) {
          setError(String(e));
        }
      },
    });
    return true;
  };

  /** Borra la carpeta (y sus subcarpetas). Las notas no se borran: solo pierden esa carpeta. */
  const deleteFolder = async (path: string) => {
    if (!vault) return;
    const live = liveNotesIn(path);
    if (live.length > 0) {
      const one = live.length === 1;
      const ok = await ask(
        `${plural(live.length, "note")} ${one ? "is" : "are"} in it or in its subfolders. ${one ? "It stays" : "They stay"} in All Notes and in ${one ? "its" : "their"} other folders: only the folder goes away. You can undo it.`,
        { title: `Delete folder “${prettyPath(path)}”?`, kind: "warning", okLabel: "Delete Folder", cancelLabel: "Cancel" },
      );
      if (!ok) return;
    }
    if ((await flushRef.current?.()) === false) return;
    const dir = vault.dataDir;
    const plan = planDeleteFolder(vault.notes, path);
    const foldersBefore = vault.folders;
    const foldersAfter = folderListWithout(foldersBefore, path);
    const order = deleteOrder(vault.order.lists, path);
    try {
      if (plan.apply.length > 0 && !(await applyChanges(plan.apply))) return;
      if (foldersAfter.length !== foldersBefore.length) takeFolders(await api.setFolders(foldersAfter));
      await applyOrder(dir, order.apply);
    } catch (e) {
      setError(String(e));
      return;
    }
    setSelection((s) => (s.kind === "tag" && inSubtree(s.path, path) ? { kind: "all" } : s));
    setExpanded((prev) => prev.filter((p) => !inSubtree(p, path)));
    setTreeExpanded((prev) => prev.filter((p) => !inSubtree(p, path)));
    setNotice(null);
    setUndo({
      text: `Deleted folder ${prettyPath(path)}` + (live.length > 0 ? ` (${plural(live.length, "note")} kept in All Notes)` : "") + skippedNote(plan.skipped),
      dir,
      run: async () => {
        setUndo(null);
        try {
          if (plan.undo.length > 0 && !(await applyChanges(plan.undo))) return;
          takeFolders(await api.setFolders(foldersBefore));
          await applyOrder(dir, order.undo);
          setNotice("Undone.");
        } catch (e) {
          setError(String(e));
        }
      },
    });
  };

  /** Mudar notas (o una carpeta entera) a otro workspace: los archivos cambian de carpeta en el disco. */
  const moveToWorkspace = async ({ ids, folder, target }: TransferRequest) => {
    try {
      // Lo que estés escribiendo en una de esas notas se guarda antes de moverla.
      if ((await flushRef.current?.()) === false) return;
      const r = await api.transferNotes(target.path, ids.map((id) => ({ from: id, to: id })), folder, null);
      setVault(r.vault);
      setMulti([]);
      if (r.failed.length > 0) {
        setError(`${plural(r.failed.length, "note")} could not be moved and stayed here:\n${r.failed.slice(0, 5).join("\n")}`);
      }
      // Deshacer = la mudanza al revés, cada nota con el nombre de archivo que tenía.
      const back = r.moved.map((m) => ({ from: m.to, to: m.from }));
      if (back.length === 0 && folder === null) return;
      setNotice(null);
      setUndo({
        dir: r.vault.dataDir,
        text: `Moved ${back.length > 0 ? plural(back.length, "note") : prettyPath(folder ?? "")} to ${target.name}`,
        run: async () => {
          setUndo(null);
          try {
            const u = await api.transferNotes(target.path, back, null, r.undo);
            setVault(u.vault);
            if (u.failed.length > 0) setError(`${plural(u.failed.length, "note")} could not be moved back:\n${u.failed.slice(0, 5).join("\n")}`);
            else setNotice("Undone.");
          } catch (e) {
            setError(String(e));
          }
        },
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setTransfer(null);
    }
  };
  /** Antes de preguntar se termina de guardar la nota abierta: guardarla puede renombrar su archivo. */
  const startTransfer = async (req: TransferRequest) => {
    renames.current.clear();
    if ((await flushRef.current?.()) === false) return;
    setTransfer({ ...req, ids: req.ids.map((id) => renames.current.get(id) ?? id) });
  };
  const reveal = (ids: string[]) => void api.revealNotes(ids).catch((e) => setError(String(e)));
  const workspaceEntries = (ids: string[], folder: string | null): MenuEntry[] => {
    const others = workspaces.filter((w) => w.path !== active);
    return [
      { kind: "separator" },
      { kind: "header", label: folder === null ? "Move to workspace" : "Move folder to workspace" },
      ...others.map<MenuEntry>((w) => ({
        kind: "item",
        label: w.name,
        title: w.path,
        onSelect: () => void startTransfer({ ids, folder, target: w }),
      })),
      ...(others.length === 0
        ? [{ kind: "item" as const, label: "Add workspace…", title: "You only have one: add another to move notes there", onSelect: () => void addWorkspace() }]
        : []),
    ];
  };
  /** Clic derecho en una nota: sobre ella, o sobre toda la selección si la nota está en ella. */
  const noteMenu = (id: string, key: string | null, e: ReactMouseEvent) => {
    e.preventDefault();
    const ids = multi.includes(id) ? multi : [id];
    if (ids.length === 1) selectNote(id, key, { ctrl: false, shift: false });
    const inTrash = selection.kind === "trash" && !searching;
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        { kind: "header", label: ids.length === 1 ? (notesById.get(id)?.title ?? "") : plural(ids.length, "note") },
        {
          kind: "item",
          label: "Open Containing Folder",
          title: "Show the file in your system's file manager",
          onSelect: () => reveal(ids),
        },
        ...(inTrash ? [] : workspaceEntries(ids, null)),
      ],
    });
  };
  /** Clic derecho en una carpeta (null = All Notes). */
  const folderMenu = (path: string | null, e: ReactMouseEvent) => {
    e.preventDefault();
    const inside = path === null ? [] : notes.filter((n) => !n.deleted && n.tags.map(normTag).some((t) => t === path || t.startsWith(`${path}/`)));
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        { kind: "header", label: path === null ? "All Notes" : prettyPath(path) },
        ...(path === null
          ? []
          : ([
              { kind: "item", label: "Rename…", title: "Change its name, or use / to move it inside another folder", onSelect: () => setRenaming(path) },
              {
                kind: "item",
                label: "Delete Folder…",
                title: "Only the folder goes away: its notes stay in All Notes and in their other folders",
                onSelect: () => void deleteFolder(path),
              },
              { kind: "separator" },
            ] as MenuEntry[])),
        {
          kind: "item",
          label: "Open Notes Folder",
          title: "Every note is a file in this workspace's notes/ folder. The folders you see here are labels inside each file",
          onSelect: () => reveal([]),
        },
        ...(path === null ? [] : workspaceEntries(inside.map((n) => n.id), path)),
      ],
    });
  };

  /** Carpeta nueva (vacía) en `.warnotes/folders.json`; queda visible y resaltada en el sidebar. */
  const createFolder = async (path: string): Promise<boolean> => {
    const p = normTag(path);
    if (!p) return false;
    const fold = foldPath;
    const all: string[] = [];
    const walk = (nodes: typeof tree) => nodes.forEach((n) => (all.push(n.path), walk(n.children)));
    walk(tree);
    const existing = all.find((x) => fold(x) === fold(p));
    if (!existing) {
      try {
        const info = await api.createFolder(p);
        setVault((v) => (v?.dataDir === info.dataDir ? { ...v, folders: info.folders } : v));
      } catch (e) {
        setError(String(e));
        return false;
      }
    }
    setExpanded((prev) => [...new Set([...prev, TAGS_SECTION, ...ancestorsOf(existing ?? p)])]);
    setFlash({ kind: "tag", id: existing ?? p });
    return true;
  };
  /** Carpeta nueva de la lista: arriba de todo, o (inside) dentro de donde estás parado. */
  const newFolder = async (name: string, inside: boolean) => {
    const base = inside ? (here ?? "") : "";
    const clean = normTag(name);
    const path = base && clean ? `${base}/${clean}` : clean;
    const ok = await createFolder(path);
    if (ok) revealInList(path);
    return ok;
  };
  /** File → New Folder… y Ctrl+Shift+N: el mismo cuadro del botón de la lista (con la lista a la vista). */
  const openNewFolder = () => {
    setLayout((l) => ({ ...l, focus: false, hideList: false }));
    window.setTimeout(() => setNewFolderOpen(true));
  };

  // Arrastrar: una nota, o toda la selección si la nota arrastrada está en ella.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const expandTimer = useRef<number | undefined>(undefined);
  const onDragStart = ({ active }: DragStartEvent) => {
    const { noteId: id } = parseDragId(String(active.id));
    setDragging(multi.includes(id) ? multi : [id]);
  };
  // Pasar un rato sobre una carpeta cerrada la abre (para llegar a subcarpetas).
  const onDragOver = ({ over }: DragOverEvent) => {
    window.clearTimeout(expandTimer.current);
    const f = over ? dropFolder(over.id) : null;
    if (!f || !over) return;
    const sidebar = isSidebarDrop(over.id);
    if (sidebar ? expanded.includes(f) : treeExpanded.includes(f)) return;
    if (!findNode(tree, f)?.children.length) return;
    expandTimer.current = window.setTimeout(() => {
      if (sidebar) setExpanded((prev) => [...new Set([...prev, f])]);
      else setTreeExpanded((prev) => [...new Set([...prev, f])]);
    }, 700);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    window.clearTimeout(expandTimer.current);
    const ids = dragging ?? [];
    setDragging(null);
    if (!over || ids.length === 0) return;
    const target = dropFolder(over.id);
    if (target !== null) {
      // Preferences decide: preguntar (popup) o mover/agregar directo (con Undo en el aviso).
      if (prefs.dropAction === "ask") setPendingDrop({ ids, target });
      else changeFolders(ids, target, prefs.dropAction);
      return;
    }
    // Sobre otra nota: reordenar (solo una nota, dentro de su carpeta).
    if (ids.length > 1 || active.id === over.id) return;
    const a = parseDragId(String(active.id));
    const b = parseDragId(String(over.id));
    if (a.orderKey !== b.orderKey) return;
    const list = rows.flatMap((r) => (r.kind === "note" && r.orderKey === a.orderKey ? [r.note.id] : []));
    saveOrder(a.orderKey, arrayMove(list, list.indexOf(a.noteId), list.indexOf(b.noteId)), true);
  };
  useEdgeScroll(dragging !== null);
  const draggedNotes = dragging ? notesFor(dragging) : [];

  /** Resultado de agregar adjuntos: actualiza el vault y avisa errores. */
  const attachResult = async (p: Promise<AttachResult>): Promise<AttachResult | null> => {
    try {
      const r = await p;
      setVault(r.vault);
      return r;
    } catch (e) {
      setError(String(e));
      return null;
    }
  };

  const saveNote = async (id: string, body: string, expectedMtime: number) => {
    const info = await api.saveNote(id, body, expectedMtime);
    setVault(info);
    return info;
  };

  const renameToTitle = async (id: string) => {
    const r = await api.renameNoteToTitle(id);
    renames.current.set(id, r.id);
    setVault(r.vault);
    setNoteId((cur) => (cur === id ? r.id : cur));
  };

  const onSort = (s: Sort) => {
    if (s.key === "custom") {
      // Activa el orden guardado, o congela el orden visible como punto de partida.
      saveOrder(flatKey, flatStored?.ids.length ? flatStored.ids : visible.map((n) => n.id), true);
      return;
    }
    setSort(s);
    if (!inTree && flatStored?.active) saveOrder(flatKey, flatStored.ids, false);
  };

  const focusSearch = useCallback(() => {
    setLayout((l) => ({ ...l, focus: false, hideList: false }));
    window.setTimeout(() => {
      const input = document.getElementById("note-search") as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
  }, [setLayout]);
  /** Tarjeta "Custom" de Preferences: el perfil arranca desde el tema que estás usando. */
  const startCustom = () => {
    if (theme !== "custom") setCustom((c) => ({ ...c, base: theme }));
    setTheme("custom");
  };
  /** Quit: guarda lo pendiente y cierra (el cierre pasa por onCloseRequested, que vuelve a guardar: no pasa nada). */
  /** manual = Help → Check for Updates: avisa también si no hay nada nuevo o si falló. */
  const checkForUpdates = useCallback(async (manual: boolean) => {
    try {
      const u = await api.checkUpdate();
      setUpdate(u);
      setUpdateStep({ kind: "available" });
      if (!u && manual) setNotice("WarNotes is up to date.");
    } catch (e) {
      if (manual) setError(String(e));
      else console.warn("[update]", e);
    }
  }, []);
  /** Guarda, baja e instala la versión nueva; el backend reinicia la app. Si vuelve acá, falló. */
  const installUpdate = useCallback(async () => {
    setUpdateStep({ kind: "working", progress: null });
    const unlisten = await api.onUpdateProgress((progress) => setUpdateStep({ kind: "working", progress }));
    try {
      if ((await flushRef.current?.()) === false) {
        setUpdateStep({ kind: "available" });
        return;
      }
      await api.installUpdate();
    } catch (e) {
      setError(String(e));
      setUpdateStep({ kind: "available" });
    } finally {
      unlisten();
    }
  }, []);
  // Al abrir (y cada 12 h si queda abierta), si la copia se actualiza sola y está activado.
  const autoUpdates = Boolean(startup?.updates) && prefs.checkUpdates;
  useEffect(() => {
    if (!autoUpdates) return;
    const first = setTimeout(() => void checkForUpdates(false), UPDATE_FIRST_CHECK_MS);
    const every = setInterval(() => void checkForUpdates(false), UPDATE_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [autoUpdates, checkForUpdates]);

  const quit = useCallback(async () => {
    await flushBeforeClose();
    await getCurrentWindow().close();
  }, [flushBeforeClose]);

  const toggleTreeFolder = useCallback(
    (path: string) =>
      setTreeExpanded((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path])),
    [setTreeExpanded],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (switching) {
        e.preventDefault();
        return;
      }
      const editable = document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable;
      // Menús: Alt+F / Alt+E / Alt+V / Alt+H.
      if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        const m = { KeyF: "file", KeyE: "edit", KeyV: "view", KeyH: "help" }[e.code];
        if (m) {
          e.preventDefault();
          setMenuOpen((o) => (o === m ? null : m));
          return;
        }
      }
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "Comma") {
        e.preventDefault();
        setPrefsTab("general");
        return;
      }
      if (e.key === "F1" || (e.ctrlKey && !e.altKey && e.code === "Slash" && !editable)) {
        e.preventDefault();
        setPrefsTab("shortcuts");
        return;
      }
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyQ") {
        e.preventDefault();
        void quit();
        return;
      }
      // Con un menú o un diálogo abierto, el resto de los atajos no corre por detrás.
      if (menuOpen || prefsTab || about || quickOpen || tour || renaming) return;
      // Quick Open: ir a una nota por su título (también desde el editor).
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyP") {
        e.preventDefault();
        if (vault) setQuickOpen(true);
        return;
      }
      // Mostrar/ocultar columnas: atajos de Notable (funcionan aunque haya un input con foco).
      if (e.ctrlKey && e.altKey) {
        const run = (f: () => void) => {
          e.preventDefault();
          f();
        };
        if (e.shiftKey && e.code === "KeyS") return run(toggleSidebar);
        if (e.shiftKey && e.code === "KeyL") return run(toggleList);
        if (!e.shiftKey && e.code === "KeyF") return run(() => setLayout((l) => ({ ...l, focus: !l.focus })));
      }
      // Zoom de la interfaz: Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0.
      if (e.ctrlKey && !e.altKey && ["Equal", "NumpadAdd", "Minus", "NumpadSubtract", "Digit0", "Numpad0"].includes(e.code)) {
        e.preventDefault();
        if (e.code === "Digit0" || e.code === "Numpad0") setUiZoom(UI_ZOOM.default);
        else setUiZoom((z) => clampZoom(z + (e.code === "Equal" || e.code === "NumpadAdd" ? UI_ZOOM.step : -UI_ZOOM.step)));
        return;
      }
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        void newNote();
        return;
      }
      if (e.ctrlKey && !e.altKey && e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        if (vault) openNewFolder();
        return;
      }
      const el = document.activeElement;
      // Ctrl+F: buscador de notas (dentro del editor, Ctrl+F busca en la nota).
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyF" && !(el instanceof HTMLElement && el.isContentEditable)) {
        e.preventDefault();
        focusSearch();
        return;
      }
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      )
        return;
      if (pendingDrop || transfer) return;
      // Ctrl+A: seleccionar todas las notas visibles (o resultados).
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyA") {
        e.preventDefault();
        if (visible.length > 1) setMulti(visible.map((n) => n.id));
        return;
      }
      // Ctrl+Z (fuera del editor): deshacer la última acción en bloque.
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyZ" && undo) {
        e.preventDefault();
        undoLast();
        return;
      }
      if (e.key === "Escape" && multi.length > 0) {
        e.preventDefault();
        setMulti([]);
        return;
      }
      // Alt+← : la raíz del árbol sube al tag padre.
      if (e.altKey && e.key === "ArrowLeft" && selection.kind === "tag") {
        e.preventDefault();
        const parent = ancestorsOf(selection.path).pop();
        if (parent) {
          goToTag(parent);
          setListTop((n) => n + 1);
        }
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const down = e.key === "ArrowDown";
      if (e.altKey) {
        // Alt+↑/↓ : mover la nota dentro de su carpeta (orden manual).
        if (!current) return;
        const key =
          currentKey ?? rows.find((r) => r.kind === "note" && r.note.id === current.id)?.orderKey ?? null;
        if (!key) return;
        const ids = rows.flatMap((r) => (r.kind === "note" && r.orderKey === key ? [r.note.id] : []));
        const i = ids.indexOf(current.id);
        const j = i + (down ? 1 : -1);
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        saveOrder(key, ids, true);
        return;
      }
      // ↑/↓ : recorrer las notas visibles.
      if (visible.length === 0) return;
      setMulti([]);
      setListFolder(null);
      const i = current ? visible.findIndex((n) => n.id === current.id) : -1;
      const j = down ? Math.min(i + 1, visible.length - 1) : Math.max(i - 1, 0);
      setNoteId(visible[j].id);
      setCurrentKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, visible, current, currentKey, selection, goToTag, saveOrder, setNoteId, setLayout, newNote, setUiZoom, pendingDrop, transfer, switching, undo, multi, undoLast, menuOpen, prefsTab, about, quickOpen, tour, renaming, vault, quit, focusSearch, toggleSidebar, toggleList, openNewFolder]);

  /** Buscador: escribir, ↑/↓ entre resultados, Enter abre el primero, Escape limpia. */
  const onQuery = (q: string) => {
    setQuery(q);
    if (!q.trim()) setSearchAll(false);
  };
  const onSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onQuery("");
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (visible.length === 0) return;
      const i = visible.findIndex((n) => n.id === noteId);
      const j = e.key === "ArrowDown" ? Math.min(i + 1, visible.length - 1) : Math.max(i - 1, 0);
      setNoteId(visible[j].id);
    } else if (e.key === "Enter" && visible.length > 0 && !visible.some((n) => n.id === noteId)) {
      setNoteId(visible[0].id);
    }
  };

  /** Abrir un resultado: la nota a la derecha y su carpeta resaltada en el sidebar. */
  const openResult = (id: string, mods: { ctrl: boolean; shift: boolean }) => {
    if (mods.ctrl || mods.shift || multi.length > 0) {
      selectNote(id, null, mods);
      if (mods.ctrl || mods.shift) return;
    }
    anchor.current = id;
    setNoteId(id);
    setCurrentKey(null);
    const folder = notesById.get(id)?.tags[0];
    if (folder) {
      const f = normTag(folder);
      setExpanded((prev) => [...new Set([...prev, TAGS_SECTION, ...ancestorsOf(f)])]);
      setFlash({ kind: "tag", id: f });
    }
  };

  /** Click en la carpeta de un resultado: se cierra la búsqueda y quedás en esa carpeta con la nota abierta. */
  const goToResultFolder = (id: string, folder: string) => {
    const n = notesById.get(id);
    onQuery("");
    goToTag(folder);
    if (n) setTreeExpanded((prev) => [...new Set([...prev, ...foldersToReveal(n, normTag(folder))])]);
    setNoteId(id);
    setFlash({ kind: "note", id });
  };

  const scopeLabel =
    scope.kind === "tag"
      ? scope.path.split("/").join(" › ")
      : { all: "All Notes", favorites: "Favorites", untagged: "All Notes", trash: "Trash" }[scope.kind];

  const applyWorkspace = useCallback((w: WorkspaceState) => {
    shownDir.current = w.vault?.dataDir ?? null;
    setVault(w.vault);
    setWorkspaces(w.workspaces);
    setActive(w.active);
    setError(null);
    setCurrentKey(null);
    // Todo esto es de las notas del workspace anterior. Un Undo que quedara vivo se aplicaría
    // sobre las notas del nuevo que tengan el mismo nombre de archivo.
    setUndo(null);
    setMulti([]);
    setPendingDrop(null);
    setTransfer(null);
    setContextMenu(null);
    setListFolder(null);
    anchor.current = null;
  }, []);
  const runWorkspace = useCallback(
    async (op: () => Promise<WorkspaceState | null>) => {
      try {
        // Nada se puede tocar desde acá (ni teclado: .app queda inert), y se guarda lo que se está
        // editando ANTES de cambiar: después ya se escribiría en el otro. Si no se pudo guardar, no
        // se cambia (el motivo ya está en pantalla).
        flushSync(() => setSwitching(true));
        if ((await flushRef.current?.()) === false) return;
        const w = await op();
        if (w) applyWorkspace(w);
      } catch (e) {
        // Pudo fallar a mitad de camino: se muestra el workspace que quedó abierto de verdad.
        await api.startup().then(applyWorkspace, () => {});
        setError(String(e));
      } finally {
        setSwitching(false);
      }
    },
    [applyWorkspace],
  );
  const addWorkspace = () => runWorkspace(api.addWorkspace);
  const switchWorkspace = (path: string) => path !== active && runWorkspace(() => api.switchWorkspace(path));
  const removeWorkspace = (path: string) => runWorkspace(() => api.removeWorkspace(path));

  /** Claves de orden de esta vista (raíz + carpetas visibles + lista plana) con orden manual activo. */
  const viewCustomKeys = [
    ...new Set([
      flatKey,
      ...(selection.kind === "tag" ? [folderKey(selection.path)] : []),
      ...rows.map((r) => r.orderKey),
    ]),
  ].filter((k) => customKeys.has(k));
  const resetView = async () => {
    for (const k of viewCustomKeys) await saveOrder(k, order?.[k]?.ids ?? [], false);
  };

  if (!startup && !error) return null;
  if (!vault && workspaces.length === 0) return <Welcome error={error} onAdd={addWorkspace} />;

  const { showSidebar, showList, sidebarW, listW } = fit;
  const columns = [showSidebar && `${sidebarW}px`, showList && `${listW}px`, `minmax(0, 1fr)`].filter(Boolean).join(" ");
  const resizeSidebar = (x: number) => setLayout((l) => ({ ...l, sidebar: clamp(Math.round(x), SIDEBAR_W.min, SIDEBAR_W.max) }));
  const resizeList = (x: number) =>
    setLayout((l) => {
      // La nota nunca queda por debajo de MAIN_MIN.
      const max = Math.min(LIST_W.max, window.innerWidth - sidebarW - MAIN_MIN);
      return { ...l, list: clamp(Math.round(x - sidebarW), LIST_W.min, Math.max(LIST_W.min, max)) };
    });

  const canEdit = !!current && !current.metadataError && multi.length < 2;
  const item = (label: string, onSelect: () => void, extra: Partial<Extract<BarItem, { kind: "item" }>> = {}): BarItem => ({
    kind: "item",
    label,
    onSelect,
    ...extra,
  });
  const sep: BarItem = { kind: "separator" };
  const menus: BarMenu[] = [
    {
      id: "file",
      label: "File",
      mnemonic: "F",
      items: [
        item(`New Note`, () => void newNote(), { keys: "Ctrl+N" }),
        item("New Folder…", openNewFolder, { keys: "Ctrl+Shift+N", disabled: !vault }),
        item("Open Containing Folder", () => current && reveal([current.id]), { disabled: !current }),
        sep,
        item("Quick Open…", () => setQuickOpen(true), { keys: "Ctrl+P", disabled: !vault }),
        sep,
        item("Add Workspace…", addWorkspace),
        sep,
        item("Preferences…", () => setPrefsTab("general"), { keys: "Ctrl+," }),
        sep,
        item("Quit", () => void quit(), { keys: "Ctrl+Q" }),
      ],
    },
    {
      id: "edit",
      label: "Edit",
      mnemonic: "E",
      items: [
        item(editing ? "Save and Close Editor" : "Edit Note", () => setEditing(!editing), {
          keys: editing ? "Ctrl+S" : "Ctrl+E",
          disabled: !canEdit,
        }),
        item(
          "Split View",
          () => {
            // Como Ctrl+Alt+S: desde la vista previa abre el editor ya en split.
            if (editing) setSplit(!split);
            else {
              setSplit(true);
              setEditing(true);
            }
          },
          { keys: "Ctrl+Alt+S", checked: editing && split, disabled: !canEdit },
        ),
        item(
          "Note Folders…",
          () => window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, shiftKey: true, code: "KeyT", key: "T" })),
          { keys: "Ctrl+Shift+T", disabled: !canEdit },
        ),
        sep,
        item(undo ? `Undo: ${undo.text}` : "Undo", undoLast, { keys: "Ctrl+Z", disabled: !undo }),
        item("Select All Notes", () => visible.length > 1 && setMulti(visible.map((n) => n.id)), { keys: "Ctrl+A" }),
        sep,
        item("Find Notes", focusSearch, { keys: "Ctrl+F" }),
      ],
    },
    {
      id: "view",
      label: "View",
      mnemonic: "V",
      items: [
        item("Sidebar", toggleSidebar, { keys: "Ctrl+Alt+Shift+S", checked: showSidebar }),
        item("Note List", toggleList, { keys: "Ctrl+Alt+Shift+L", checked: showList }),
        item("Focus Mode", () => setLayout((l) => ({ ...l, focus: !l.focus })), { keys: "Ctrl+Alt+F", checked: layout.focus }),
        sep,
        item("Zoom In", () => setUiZoom((z) => clampZoom(z + UI_ZOOM.step)), { keys: "Ctrl+=" }),
        item("Zoom Out", () => setUiZoom((z) => clampZoom(z - UI_ZOOM.step)), { keys: "Ctrl+-" }),
        item("Actual Size", () => setUiZoom(UI_ZOOM.default), { keys: "Ctrl+0" }),
        sep,
        { kind: "header", label: `Note text: ${clampFont(noteFont)} px` },
        item("Larger Note Text", () => setNoteFont((f) => clampFont(f + 1)), { disabled: clampFont(noteFont) >= NOTE_FONT.max }),
        item("Smaller Note Text", () => setNoteFont((f) => clampFont(f - 1)), { disabled: clampFont(noteFont) <= NOTE_FONT.min }),
        item("Default Note Text", () => setNoteFont(NOTE_FONT.default), { disabled: clampFont(noteFont) === NOTE_FONT.default }),
        sep,
        { kind: "header", label: "Theme" },
        ...THEMES.map((t) => item(t.label, () => setTheme(t.id), { checked: theme === t.id })),
        item(`Custom — ${customLabel}`, () => setTheme("custom"), { checked: theme === "custom" }),
        item("Customize…", () => setPrefsTab("appearance")),
      ],
    },
    {
      id: "help",
      label: "Help",
      mnemonic: "H",
      items: [
        item("Getting Started", () => setTour(true)),
        item("Keyboard Shortcuts", () => setPrefsTab("shortcuts"), { keys: "F1" }),
        sep,
        ...(startup?.updates ? [item("Check for Updates…", () => void checkForUpdates(true))] : []),
        item("About WarNotes", () => setAbout(true)),
      ],
    },
  ];

  return (
    <div className="app" style={{ gridTemplateColumns: columns }} inert={switching}>
      <MenuBar menus={menus} open={menuOpen} onOpen={setMenuOpen} />
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        autoScroll={false}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          window.clearTimeout(expandTimer.current);
          setDragging(null);
        }}
      >
      {showSidebar && (
        <Sidebar
          tree={tree}
          counts={counts}
          selection={selection}
          onSelect={(s) => {
            setSelection(s);
            setCurrentKey(null);
            setListTop((n) => n + 1);
          }}
          expanded={expanded}
          onToggle={(path) =>
            setExpanded((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]))
          }
          flashTag={flash?.kind === "tag" ? flash.id : null}
          workspaces={workspaces}
          active={active}
          onSwitchWorkspace={switchWorkspace}
          onAddWorkspace={addWorkspace}
          onRemoveWorkspace={removeWorkspace}
          devBuild={startup?.devBuild ?? false}
          theme={theme}
          customLabel={customLabel}
          onTheme={setTheme}
          onCustomize={() => setPrefsTab("appearance")}
          onFolderMenu={folderMenu}
        />
      )}
      {showList && (
        <NoteList
          rows={rows}
          tree={inTree}
          selectedId={current?.id ?? null}
          toTop={listTop}
          multi={multiSet}
          flashId={flash?.kind === "note" ? flash.id : null}
          onSelectNote={selectNote}
          onFolderClick={(path) => {
            setListFolder(path);
            setMulti([]);
            toggleTreeFolder(path);
          }}
          activeFolder={listFolder}
          hereLabel={hereLabel}
          sort={!inTree && flatStored?.active ? CUSTOM : sort}
          onSort={onSort}
          customKeys={customKeys}
          onResetOrder={(key) => saveOrder(key, order?.[key]?.ids ?? [], false)}
          hasCustomInView={viewCustomKeys.length > 0}
          onResetView={resetView}
          flat={hasSubfolders ? flat : null}
          onFlat={setFlat}
          onNewNote={() => void newNote()}
          newFolderParent={here}
          newFolderOpen={newFolderOpen}
          onNewFolderOpen={setNewFolderOpen}
          onNewFolder={newFolder}
          query={query}
          onQuery={onQuery}
          onSearchKeyDown={onSearchKeyDown}
          onNoteMenu={noteMenu}
          onFolderMenu={folderMenu}
          results={
            !searching ? null : hits === null ? (
              <p className="empty">Searching…</p>
            ) : (
              <SearchResults
                hits={hits}
                notesById={notesById}
                selectedId={current?.id ?? null}
                multi={multiSet}
                scopeLabel={scopeLabel}
                onSearchEverywhere={scope.kind === "all" ? null : () => setSearchAll(true)}
                onOpen={openResult}
                onSelectAll={() => setMulti(visible.map((n) => n.id))}
                onGoToFolder={goToResultFolder}
                onNoteMenu={noteMenu}
              />
            )
          }
        />
      )}
      <DragOverlay dropAnimation={null} modifiers={[badgeAtCursor]}>
        {dragging && (
          <div className="drag-badge">
            {draggedNotes.length === 1 ? draggedNotes[0].title : plural(draggedNotes.length, "note")}
          </div>
        )}
      </DragOverlay>
      </DndContext>
      {multi.length > 1 ? (
        <BulkPanel
          notes={notesFor(multi)}
          view={view}
          viewLabel={viewLabel}
          tree={tree}
          onFolders={(target, mode) => changeFolders(multi, target, mode)}
          onCreateFolder={createFolder}
          onRemoveFromView={() => removeFromView(multi)}
          onTrash={(deleted) => trashMany(multi, deleted)}
          onDeleteForever={() => void deleteManyForever(multi)}
          onClear={() => setMulti([])}
        />
      ) : current ? (
        <NoteView
          key={`${vault?.dataDir}:${current.id}`}
          note={current}
          flushRef={flushRef}
          attachmentsDir={vault?.attachmentsDir ?? ""}
          onOpenNote={openNote}
          onOpenTag={goToTag}
          folderTree={tree}
          onToggleFolder={(path, on, mtime) => toggleNoteFolder(current, path, on, mtime)}
          onCreateFolder={(path, mtime) => createFolderFor(current, path, mtime)}
          editing={editing}
          split={split}
          onEditing={setEditing}
          onSplit={setSplit}
          isNew={newNoteId === current.id}
          onSave={saveNote}
          onRenameToTitle={renameToTitle}
          onFlag={(flag, value, mtime) => setFlag(current, flag, value, mtime)}
          onDeleteForever={() => void deleteForever(current)}
          onError={setError}
          onNotice={setNotice}
          onImport={(paths, mtime) => attachResult(api.importAttachments(current.id, paths, mtime))}
          onPasteData={(name, data, mtime) => attachResult(api.saveAttachmentData(current.id, name, data, mtime))}
          onRemoveAttachment={async (name, mtime) => {
            try {
              const v = await api.removeAttachment(current.id, name, mtime);
              setVault(v);
              return v;
            } catch (e) {
              setError(String(e));
              return null;
            }
          }}
        />
      ) : (
        <article className="mainbar no-note">
          <header className="toolbar note-toolbar" />
          <div className="no-note-body">
            <p className="no-note-title">
              {selection.kind === "tag" && visible.length === 0 && !searching ? `${hereLabel} is empty` : "No note selected"}
            </p>
            {selection.kind !== "trash" && (
              <button className="tb labeled" onClick={() => void newNote()} title={`New note in ${hereLabel}`}>
                <Plus size={15} />
                <span className="btn-label keep">New note</span>
                <kbd>Ctrl+N</kbd>
              </button>
            )}
            {selection.kind === "tag" && visible.length === 0 && !searching && (
              <p className="muted">Or select notes in another folder and drag them here.</p>
            )}
          </div>
        </article>
      )}
      {showSidebar && (
        <Sash x={sidebarW} onMove={resizeSidebar} onReset={() => setLayout((l) => ({ ...l, sidebar: SIDEBAR_W.def }))} />
      )}
      {showList && (
        <Sash
          x={sidebarW + listW}
          onMove={resizeList}
          onReset={() => setLayout((l) => ({ ...l, list: LIST_W.def }))}
        />
      )}
      <StatusBar note={multi.length > 1 ? null : current} />
      {pendingDrop && (
        <MoveDialog
          notes={notesFor(pendingDrop.ids)}
          target={pendingDrop.target}
          view={view}
          viewLabel={viewLabel}
          onChoose={(mode, remember) => {
            if (remember) setPrefs({ ...prefs, dropAction: mode });
            changeFolders(pendingDrop.ids, pendingDrop.target, mode, remember ? ". It won't ask again: change that in Preferences" : "");
            setPendingDrop(null);
          }}
          onCancel={() => setPendingDrop(null)}
        />
      )}
      {renaming && (
        <RenameFolderDialog
          path={renaming}
          count={liveNotesIn(renaming).length}
          onRename={(to) => renameFolder(renaming, to)}
          onCancel={() => setRenaming(null)}
        />
      )}
      {transfer && (
        <TransferDialog
          {...transfer}
          notes={notesFor(transfer.ids)}
          onMove={() => moveToWorkspace(transfer)}
          onCancel={() => setTransfer(null)}
        />
      )}
      {switching && <div className="busy-cover" />}
      {contextMenu && <ContextMenu {...contextMenu} onClose={closeContextMenu} />}
      {prefsTab && (
        <Preferences
          tab={prefsTab}
          onTab={setPrefsTab}
          prefs={prefs}
          onPrefs={setPrefs}
          theme={theme}
          onTheme={setTheme}
          onStartCustom={startCustom}
          custom={custom}
          customLabel={customLabel}
          onCustom={setCustom}
          noteFont={clampFont(noteFont)}
          uiZoom={clampZoom(uiZoom)}
          onNoteFont={setNoteFont}
          onUiZoom={setUiZoom}
          onClose={() => setPrefsTab(null)}
          updates={startup?.updates ?? null}
        />
      )}
      {tour && (
        <GettingStarted
          onClose={() => {
            setTour(false);
            setTourSeen(true);
          }}
        />
      )}
      {quickOpen && <QuickOpen notes={notes} onOpen={openFromQuick} onClose={() => setQuickOpen(false)} />}
      {about && <About devBuild={startup?.devBuild ?? false} onClose={() => setAbout(false)} />}
      <div className="toasts">
        {undo && !error && (
          <div className="toast ok undo-toast">
            <span>{undo.text}</span>
            <button className="link-button" onClick={undoLast} title="Ctrl+Z">
              Undo
            </button>
            <button className="tb" onClick={() => setUndo(null)} title="Dismiss">
              ×
            </button>
          </div>
        )}
        {notice && (
          <div className="toast ok" onClick={() => setNotice(null)} title="Click to dismiss">
            {notice}
          </div>
        )}
        {error && (
          <div className="toast warn" onClick={() => setError(null)} title="Click to dismiss">
            {error}
          </div>
        )}
        {update && (
          <UpdateToast
            info={update}
            step={updateStep}
            channel={startup?.updates ?? ""}
            onInstall={() => void installUpdate()}
            onLater={() => setUpdate(null)}
          />
        )}
      </div>
    </div>
  );
}
