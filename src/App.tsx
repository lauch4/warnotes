import { useCallback, useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { NoteList } from "./components/NoteList";
import { ask } from "@tauri-apps/plugin-dialog";
import { NoteView, type NoteFlag } from "./components/NoteView";
import { PaneToggles } from "./components/PaneToggles";
import { Sash } from "./components/Sash";
import { Sidebar, type SpecialCounts } from "./components/Sidebar";
import { Welcome } from "./components/Welcome";
import { SearchResults } from "./components/SearchResults";
import { StatusBar } from "./components/StatusBar";
import { ThemeCustomizer } from "./components/ThemeCustomizer";
import { DEFAULT_CUSTOM, PALETTES, PALETTE_VARS, customVars, type CustomTheme } from "./lib/palettes";
import { TEXT_FONTS, findFont } from "./lib/fonts";
import { api, type AttachResult } from "./lib/api";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { TextSize, NOTE_FONT, UI_ZOOM, clampFont, clampZoom } from "./components/TextSize";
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
import { THEMES, type NoteMeta, type SearchHit, type Selection, type Sort, type Startup, type ThemeChoice, type VaultInfo, type Workspace, type WorkspaceState } from "./lib/types";
import { usePersisted } from "./lib/usePersisted";

const CUSTOM: Sort = { key: "custom", dir: "asc" };

/** Límites de ancho de Notable 1.5.1 (sidebar 165–350, lista 193–450, nota ≥ 327). */
const SIDEBAR_W = { min: 165, max: 350, def: 230 };
const LIST_W = { min: 193, max: 450, def: 300 };
const MAIN_MIN = 327;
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

type Flash = { kind: "tag" | "note"; id: string } | null;

export default function App() {
  const [startup, setStartup] = useState<Startup | null>(null);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Aviso de éxito (se va solo). */
  const [notice, setNotice] = useState<string | null>(null);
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
  const [flash, setFlash] = useState<Flash>(null);
  /** Modo edición (como Notable: se mantiene al cambiar de nota). */
  const [editing, setEditing] = useState(false);
  const [split, setSplit] = usePersisted<boolean>("split", false);
  /** Nota recién creada: el editor arranca con "Untitled" seleccionado. */
  const [newNoteId, setNewNoteId] = useState<string | null>(null);
  /** Búsqueda: por defecto dentro de la vista actual; "Search everywhere" la abre a todo. */
  const [query, setQuery] = useState("");
  const [searchAll, setSearchAll] = useState(false);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [layout, setLayout] = usePersisted<Layout>("layout", DEFAULT_LAYOUT);
  const [theme, setTheme] = usePersisted<ThemeChoice>("theme", "warnotes");
  const [custom, setCustom] = usePersisted<CustomTheme>("customTheme", DEFAULT_CUSTOM);
  const [customizing, setCustomizing] = useState(false);
  // Tamaño del texto de las notas (px) y zoom de toda la interfaz (como Ctrl+= de Notable).
  const [noteFont, setNoteFont] = usePersisted<number>("noteFont", NOTE_FONT.default);
  const [uiZoom, setUiZoom] = usePersisted<number>("uiZoom", UI_ZOOM.default);
  useEffect(() => {
    document.documentElement.style.setProperty("--note-font-size", `${clampFont(noteFont)}px`);
  }, [noteFont]);
  useEffect(() => {
    getCurrentWebview().setZoom(clampZoom(uiZoom)).catch(console.error);
  }, [uiZoom]);
  // Tema = base (atributo data-theme) + colores del perfil Custom como variables en línea.
  // Las variables se guardan para que index.html las aplique antes del primer render.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme === "custom" ? custom.base : theme;
    for (const v of PALETTE_VARS) root.style.removeProperty(v);
    const vars = theme === "custom" ? customVars(custom) : {};
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    try {
      localStorage.setItem("warnotes:themeVars", JSON.stringify(vars));
    } catch {
      /* sin storage: se recalcula al abrir */
    }
  }, [theme, custom]);
  const customLabel = [
    THEMES.find((t) => t.id === custom.base)?.label ?? custom.base,
    PALETTES.find((p) => p.id === custom.palette)?.label,
    findFont(TEXT_FONTS, custom.fontText)?.label,
    Object.keys(custom.overrides).length ? "tweaks" : undefined,
  ]
    .filter(Boolean)
    .join(" + ");

  useEffect(() => {
    api
      .startup()
      .then((s) => {
        setStartup(s);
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

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [flash]);

  const notes = vault?.notes ?? [];
  const order = vault?.order.lists;
  const extraFolders = vault?.folders;
  const tree = useMemo(() => buildTagTree(notes, extraFolders), [notes, extraFolders]);
  const folderCount = useMemo(() => {
    const walk = (nodes: typeof tree): number => nodes.reduce((n, x) => n + 1 + walk(x.children), 0);
    return walk(tree);
  }, [tree]);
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
    async (note: NoteMeta, next: string[]): Promise<VaultInfo | null> => {
      const prev = vault;
      if (!prev) return null;
      const moved = { ...note, tags: next };
      setVault((v) => v && { ...v, notes: v.notes.map((n) => (n.id === note.id ? moved : n)) });
      if (!matchesSelection(moved, selection, true)) {
        if (next.length > 0) goToTag(next[0]);
        else setSelection({ kind: "all" });
      } else if (selection.kind === "tag") {
        setTreeExpanded((p) => [...new Set([...p, ...foldersToReveal(moved, selection.path)])]);
      }
      try {
        const info = await api.setNoteFolders(note.id, next);
        setVault(info);
        return info;
      } catch (e) {
        setVault(prev);
        setError(String(e));
        return null;
      }
    },
    [vault, selection, goToTag, setSelection, setTreeExpanded],
  );

  const toggleNoteFolder = (note: NoteMeta, path: string, on: boolean) => {
    const cur = note.tags.map(normTag);
    const next = on ? (cur.includes(path) ? cur : [...cur, path]) : cur.filter((t) => t !== path);
    return setNoteFolders(note, next);
  };

  const createFolderFor = async (note: NoteMeta, path: string): Promise<VaultInfo | null> => {
    const p = normTag(path);
    if (!p) return null;
    try {
      const info = await api.createFolder(p);
      setVault((v) => v && { ...v, folders: info.folders });
    } catch (e) {
      setError(String(e));
      return null;
    }
    return toggleNoteFolder(note, p, true);
  };

  /** Nota vecina en pantalla: a dónde ir cuando la actual sale de la vista. */
  const neighborOf = (id: string) => {
    const i = visible.findIndex((n) => n.id === id);
    return (visible[i + 1] ?? visible[i - 1])?.id ?? null;
  };

  /** Favorito, pin, papelera. Si la nota sale de la vista (p. ej. a Trash), pasa a la vecina. */
  const setFlag = async (note: NoteMeta, flag: NoteFlag, value: boolean): Promise<VaultInfo | null> => {
    const prev = vault;
    if (!prev) return null;
    const changed = { ...note, [flag]: value };
    const leaves = !matchesSelection(changed, selection, true);
    const neighbor = leaves ? neighborOf(note.id) : null;
    setVault((v) => v && { ...v, notes: v.notes.map((n) => (n.id === note.id ? changed : n)) });
    if (leaves) setNoteId(neighbor);
    try {
      const info = await api.setNoteFlags(note.id, { [flag]: value });
      setVault(info);
      return info;
    } catch (e) {
      setVault(prev);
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

  /** Botón + / Ctrl+N: nota nueva en la carpeta que estás viendo (o favorita, si estás en Favorites). */
  const newNote = async () => {
    if (!vault) return;
    const folder = selection.kind === "tag" ? selection.path : null;
    if (selection.kind === "trash") setSelection({ kind: "all" });
    try {
      const r = await api.createNote(folder, selection.kind === "favorites");
      setVault(r.vault);
      setNoteId(r.id);
      setNewNoteId(r.id);
      setEditing(true);
      setCurrentKey(null);
      setFlash({ kind: "note", id: r.id });
    } catch (e) {
      setError(String(e));
    }
  };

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

  const toggleTreeFolder = useCallback(
    (path: string) =>
      setTreeExpanded((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path])),
    [setTreeExpanded],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Mostrar/ocultar columnas: atajos de Notable (funcionan aunque haya un input con foco).
      if (e.ctrlKey && e.altKey) {
        const toggle = (k: "hideSidebar" | "hideList" | "focus") => {
          e.preventDefault();
          setLayout((l) => ({ ...l, [k]: !l[k] }));
        };
        if (e.shiftKey && e.code === "KeyS") return toggle("hideSidebar");
        if (e.shiftKey && e.code === "KeyL") return toggle("hideList");
        if (!e.shiftKey && e.code === "KeyF") return toggle("focus");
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
      const el = document.activeElement;
      // Ctrl+F: buscador de notas (dentro del editor, Ctrl+F busca en la nota).
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "KeyF" && !(el instanceof HTMLElement && el.isContentEditable)) {
        e.preventDefault();
        setLayout((l) => ({ ...l, focus: false, hideList: false }));
        window.setTimeout(() => {
          const input = document.getElementById("note-search") as HTMLInputElement | null;
          input?.focus();
          input?.select();
        });
        return;
      }
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      )
        return;
      // Alt+← : la raíz del árbol sube al tag padre.
      if (e.altKey && e.key === "ArrowLeft" && selection.kind === "tag") {
        e.preventDefault();
        const parent = ancestorsOf(selection.path).pop();
        if (parent) goToTag(parent);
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
      const i = current ? visible.findIndex((n) => n.id === current.id) : -1;
      const j = down ? Math.min(i + 1, visible.length - 1) : Math.max(i - 1, 0);
      setNoteId(visible[j].id);
      setCurrentKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, visible, current, currentKey, selection, goToTag, saveOrder, setNoteId, setLayout, newNote, setUiZoom]);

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
  const openResult = (id: string) => {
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
    setVault(w.vault);
    setWorkspaces(w.workspaces);
    setActive(w.active);
    setError(null);
    setCurrentKey(null);
  }, []);
  const runWorkspace = useCallback(
    async (op: () => Promise<WorkspaceState | null>) => {
      try {
        const w = await op();
        if (w) applyWorkspace(w);
      } catch (e) {
        setError(String(e));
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

  const showSidebar = !layout.focus && !layout.hideSidebar;
  const showList = !layout.focus && !layout.hideList;
  const sidebarW = showSidebar ? layout.sidebar : 0;
  const columns = [showSidebar && `${layout.sidebar}px`, showList && `${layout.list}px`, `minmax(${MAIN_MIN}px, 1fr)`]
    .filter(Boolean)
    .join(" ");
  const toggles = (
    <PaneToggles
      sidebar={showSidebar}
      noteList={showList}
      focus={layout.focus}
      onToggleSidebar={() => setLayout((l) => ({ ...l, hideSidebar: !l.hideSidebar }))}
      onToggleNoteList={() => setLayout((l) => ({ ...l, hideList: !l.hideList }))}
      onToggleFocus={() => setLayout((l) => ({ ...l, focus: !l.focus }))}
    />
  );
  const resizeSidebar = (x: number) => setLayout((l) => ({ ...l, sidebar: clamp(Math.round(x), SIDEBAR_W.min, SIDEBAR_W.max) }));
  const resizeList = (x: number) =>
    setLayout((l) => {
      // La nota nunca queda por debajo de MAIN_MIN.
      const max = Math.min(LIST_W.max, window.innerWidth - sidebarW - MAIN_MIN);
      return { ...l, list: clamp(Math.round(x - sidebarW), LIST_W.min, Math.max(LIST_W.min, max)) };
    });

  return (
    <div className="app" style={{ gridTemplateColumns: columns }}>
      {showSidebar && (
        <Sidebar
          tree={tree}
          counts={counts}
          selection={selection}
          onSelect={(s) => {
            setSelection(s);
            setCurrentKey(null);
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
          onCustomize={() => {
            // El perfil arranca desde el tema que estás usando, y se ve en vivo.
            if (theme !== "custom") setCustom((c) => ({ ...c, base: theme }));
            setTheme("custom");
            setCustomizing(true);
          }}
        />
      )}
      {showList && (
        <NoteList
          rows={rows}
          tree={inTree}
          selectedId={current?.id ?? null}
          flashId={flash?.kind === "note" ? flash.id : null}
          onSelectNote={(id, key) => {
            setNoteId(id);
            setCurrentKey(key);
          }}
          onToggleFolder={toggleTreeFolder}
          sort={!inTree && flatStored?.active ? CUSTOM : sort}
          onSort={onSort}
          onReorder={(key, ids) => saveOrder(key, ids, true)}
          customKeys={customKeys}
          onResetOrder={(key) => saveOrder(key, order?.[key]?.ids ?? [], false)}
          hasCustomInView={viewCustomKeys.length > 0}
          onResetView={resetView}
          flat={hasSubfolders ? flat : null}
          onFlat={setFlat}
          onNewNote={() => void newNote()}
          query={query}
          onQuery={onQuery}
          onSearchKeyDown={onSearchKeyDown}
          results={
            !searching ? null : hits === null ? (
              <p className="empty">Searching…</p>
            ) : (
              <SearchResults
                hits={hits}
                notesById={notesById}
                selectedId={current?.id ?? null}
                scopeLabel={scopeLabel}
                onSearchEverywhere={scope.kind === "all" ? null : () => setSearchAll(true)}
                onOpen={openResult}
                onGoToFolder={goToResultFolder}
              />
            )
          }
        />
      )}
      {current ? (
        <NoteView
          key={current.id}
          note={current}
          attachmentsDir={vault?.attachmentsDir ?? ""}
          onOpenNote={openNote}
          onOpenTag={goToTag}
          toolbarStart={toggles}
          toolbarEnd={<TextSize noteFont={clampFont(noteFont)} uiZoom={clampZoom(uiZoom)} onNoteFont={setNoteFont} onUiZoom={setUiZoom} />}
          folderTree={tree}
          onToggleFolder={(path, on) => toggleNoteFolder(current, path, on)}
          onCreateFolder={(path) => createFolderFor(current, path)}
          editing={editing}
          split={split}
          onEditing={setEditing}
          onSplit={setSplit}
          isNew={newNoteId === current.id}
          onSave={saveNote}
          onRenameToTitle={renameToTitle}
          onFlag={(flag, value) => setFlag(current, flag, value)}
          onDeleteForever={() => void deleteForever(current)}
          onError={setError}
          onNotice={setNotice}
          onImport={(paths) => attachResult(api.importAttachments(current.id, paths))}
          onPasteData={(name, data) => attachResult(api.saveAttachmentData(current.id, name, data))}
          onRemoveAttachment={async (name) => {
            try {
              const v = await api.removeAttachment(current.id, name);
              setVault(v);
              return v;
            } catch (e) {
              setError(String(e));
              return null;
            }
          }}
        />
      ) : (
        <article className="mainbar empty">
          <header className="toolbar note-toolbar">{toggles}</header>
          <div className="empty-label">
            No note selected · <button className="link-button" onClick={() => void newNote()}>New note (Ctrl+N)</button>
          </div>
        </article>
      )}
      {showSidebar && (
        <Sash x={layout.sidebar} onMove={resizeSidebar} onReset={() => setLayout((l) => ({ ...l, sidebar: SIDEBAR_W.def }))} />
      )}
      {showList && (
        <Sash
          x={sidebarW + layout.list}
          onMove={resizeList}
          onReset={() => setLayout((l) => ({ ...l, list: LIST_W.def }))}
        />
      )}
      <StatusBar
        workspace={workspaces.find((w) => w.path === active)?.name ?? "No workspace"}
        notes={counts.all}
        folders={folderCount}
        editing={editing}
        devBuild={startup?.devBuild ?? false}
        note={current}
      />
      {customizing && <ThemeCustomizer value={custom} onChange={setCustom} onClose={() => setCustomizing(false)} />}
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
    </div>
  );
}
