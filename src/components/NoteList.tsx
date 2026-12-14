import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  ArrowDownUp,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Paperclip,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import { formatDate } from "../lib/sorting";
import type { ListRow } from "../lib/tree";
import type { Sort } from "../lib/types";
import { Menu, type MenuEntry } from "./Menu";
import { Popover } from "./Popover";
import { dragId, listFolderDropId } from "../lib/dnd";

type NoteRowData = Extract<ListRow, { kind: "note" }>;

interface Props {
  rows: ListRow[];
  /** Vista árbol (carpetas desplegables) o lista plana. */
  tree: boolean;
  selectedId: string | null;
  /** Cambia cada vez que se elige una vista en el sidebar: la lista vuelve arriba de todo. */
  toTop: number;
  /** Selección múltiple (Ctrl/Shift+click, Ctrl+A). */
  multi: Set<string>;
  flashId: string | null;
  /** Click en una nota; `mods` decide si es selección simple, Ctrl (sumar) o Shift (rango). */
  onSelectNote: (id: string, orderKey: string, mods: { ctrl: boolean; shift: boolean }) => void;
  /** Click en una subcarpeta de la lista: la selecciona (ahí se crean notas/carpetas) y la abre/cierra. */
  onFolderClick: (path: string) => void;
  /** Subcarpeta seleccionada en la lista (resaltada). */
  activeFolder: string | null;
  /** Dónde se crean la nota y la carpeta nuevas ("Linux › Storage"), para los tooltips. */
  hereLabel: string;
  sort: Sort;
  onSort: (s: Sort) => void;
  /** Claves de orden con orden manual activo. */
  customKeys: Set<string>;
  onResetOrder: (orderKey: string) => void;
  /** Hay orden manual en alguna carpeta de esta vista. */
  hasCustomInView: boolean;
  onResetView: () => void;
  /** null = la vista no tiene subcarpetas, no se ofrece la opción. */
  flat: boolean | null;
  onFlat: (v: boolean) => void;
  /** Botón + (Ctrl+N): nota nueva en la carpeta actual. */
  onNewNote: () => void;
  /** Botón de carpeta nueva: se crea dentro de la carpeta que estás viendo. */
  newFolderParent: string | null;
  /** El popover de carpeta nueva lo abre también el menú File → New Folder. */
  newFolderOpen: boolean;
  onNewFolderOpen: (open: boolean) => void;
  onNewFolder: (name: string, inside: boolean) => Promise<boolean>;
  query: string;
  onQuery: (q: string) => void;
  /** ↑/↓ recorren resultados, Escape limpia. */
  onSearchKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** Clic derecho en una nota / en una subcarpeta de la lista. */
  onNoteMenu: (id: string, orderKey: string | null, e: MouseEvent) => void;
  onFolderMenu: (path: string, e: MouseEvent) => void;
  /** Si hay búsqueda, la lista se reemplaza por los resultados. */
  results: ReactNode | null;
}

const SORTS: { label: string; value: Sort }[] = [
  { label: "Date created · newest first", value: { key: "created", dir: "desc" } },
  { label: "Date created · oldest first", value: { key: "created", dir: "asc" } },
  { label: "Date modified · newest first", value: { key: "modified", dir: "desc" } },
  { label: "Date modified · oldest first", value: { key: "modified", dir: "asc" } },
  { label: "Title · A → Z", value: { key: "title", dir: "asc" } },
  { label: "Title · Z → A", value: { key: "title", dir: "desc" } },
];

const same = (a: Sort, b: Sort) => a.key === b.key && (a.key === "custom" || a.dir === b.dir);
const indent = (depth: number) => 8 + depth * 16;

/** Alto de cada fila: el mismo que `.note-list li` en styles.css (con border-box). */
const ROW_H = 30;
/** Filas de más arriba y abajo de lo visible: al scrollear rápido no se ve el hueco. */
const OVERSCAN = 15;

/**
 * Qué filas se ven. Solo esas se dibujan: con miles de notas, armar todas las filas demoraba
 * segundos al abrir y en cada cambio. Se actualiza solo al pasar de una fila a otra.
 */
function useVisibleRows(list: HTMLUListElement | null) {
  const [view, setView] = useState({ first: 0, count: 40 });
  useLayoutEffect(() => {
    if (!list) return;
    const update = () => {
      const first = Math.floor(list.scrollTop / ROW_H);
      const count = Math.ceil(list.clientHeight / ROW_H) + 1;
      setView((v) => (v.first === first && v.count === count ? v : { first, count }));
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(list);
    list.addEventListener("scroll", update, { passive: true });
    return () => {
      resize.disconnect();
      list.removeEventListener("scroll", update);
    };
  }, [list]);
  return view;
}

function ResetOrder({ onClick }: { onClick: () => void }) {
  return (
    <button
      className="order-badge"
      title="Custom order. Click to go back to the default sort."
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <ArrowDownUp size={12} />
    </button>
  );
}

interface NoteRowProps {
  row: NoteRowData;
  selected: boolean;
  inMulti: boolean;
  flash: boolean;
  onSelect: Props["onSelectNote"];
  onMenu: Props["onNoteMenu"];
}

function NoteRow({ row, selected, inMulti, flash, onSelect, onMenu }: NoteRowProps) {
  const { note } = row;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dragId(row.orderKey, note.id),
  });
  const cls = ["note-row", selected && "selected", inMulti && "multi", flash && "flash", isDragging && "dragging"]
    .filter(Boolean)
    .join(" ");
  const tooltip = [
    note.title,
    note.tags.length ? `In: ${note.tags.map((t) => t.split("/").join(" › ")).join("  ·  ")}` : "Not in any folder",
    `Created ${formatDate(note.created)} · Modified ${formatDate(note.modified)}`,
  ].join("\n");
  return (
    <li
      ref={setNodeRef}
      data-note-id={note.id}
      className={cls}
      style={{
        transform: DndCSS.Translate.toString(transform),
        transition,
        paddingLeft: indent(row.depth) + 20,
      }}
      onClick={(e: MouseEvent) => onSelect(note.id, row.orderKey, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })}
      onContextMenu={(e) => onMenu(note.id, row.orderKey, e)}
      title={tooltip}
      {...attributes}
      {...listeners}
    >
      <span className="note-name">{note.title}</span>
      <span className="note-icons">
        {note.metadataError && <AlertTriangle size={12} className="icon-warn" />}
        {note.attachments.length > 0 && <Paperclip size={12} />}
        {note.favorited && <Star size={12} className="icon-fav" />}
        {note.pinned && <Pin size={12} className="icon-pin" />}
      </span>
    </li>
  );
}

interface FolderRowProps {
  row: Extract<ListRow, { kind: "folder" }>;
  custom: boolean;
  selected: boolean;
  onToggle: (path: string) => void;
  onResetOrder: (orderKey: string) => void;
  onMenu: Props["onFolderMenu"];
}

/** Subcarpeta en la vista árbol: click la selecciona y la abre/cierra; recibe notas arrastradas. */
function FolderRow({ row, custom, selected, onToggle, onResetOrder, onMenu }: FolderRowProps) {
  const { setNodeRef, isOver } = useDroppable({ id: listFolderDropId(row.path) });
  return (
    <li
      ref={setNodeRef}
      className={`folder-row${selected ? " selected" : ""}${isOver ? " drop-over" : ""}`}
      style={{ paddingLeft: indent(row.depth) }}
      onClick={() => onToggle(row.path)}
      onContextMenu={(e) => onMenu(row.path, e)}
      title={row.path}
    >
      <ChevronRight size={13} className={`chevron${row.open ? " open" : ""}`} />
      {row.open ? <FolderOpen size={15} /> : <Folder size={15} />}
      <span className="folder-name">{row.name}</span>
      {custom && <ResetOrder onClick={() => onResetOrder(row.orderKey)} />}
      {row.count > 0 && <span className="count">{row.count}</span>}
    </li>
  );
}

interface NewFolderProps {
  /** Donde estás parado ("Linux/Storage"); null = no hay (All Notes, Favorites, Trash). */
  parent: string | null;
  /** inside: dentro de `parent`; si no, arriba de todo. */
  onCreate: (name: string, inside: boolean) => Promise<boolean>;
  open: boolean;
  setOpen: (open: boolean) => void;
}

/**
 * Carpeta nueva (vacía hasta que muevas notas). Enter la crea arriba de todo, que es lo más
 * común: uno anda por cualquier nota y "donde estás parado" suele ser casualidad. Ctrl+Enter,
 * dentro de la carpeta donde estás parado. Ctrl+Shift+N la abre desde cualquier lado.
 */
function NewFolder({ parent, onCreate, open, setOpen }: NewFolderProps) {
  const [name, setName] = useState("");
  const here = parent ? parent.split("/").join(" › ") : null;
  const submit = async (inside: boolean) => {
    if (!name.trim()) return;
    if (await onCreate(name, inside && !!parent)) {
      setName("");
      setOpen(false);
    }
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setName("");
      }}
      align="right"
      trigger={<FolderPlus size={16} />}
      title="New folder (Ctrl+Shift+N)"
    >
      <div className="new-folder">
        <div className="menu-header">New folder</div>
        <input
          autoFocus
          value={name}
          placeholder="Name (use / for subfolders)"
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit(e.ctrlKey);
            }
          }}
        />
        <button className="primary new-folder-go" disabled={!name.trim()} onClick={() => void submit(false)}>
          <span className="new-folder-where">At the top level</span>
          <kbd className="menu-keys">Enter</kbd>
        </button>
        {here && (
          <button className="primary new-folder-go" disabled={!name.trim()} onClick={() => void submit(true)} title={`Inside ${here}`}>
            <span className="new-folder-where">Inside {here}</span>
            <kbd className="menu-keys">Ctrl+Enter</kbd>
          </button>
        )}
        <p className="pick-hint">Then select notes and drag them onto it.</p>
      </div>
    </Popover>
  );
}

export function NoteList(props: Props) {
  const { rows, selectedId, toTop, sort, onSort, flat, customKeys } = props;
  const [list, setList] = useState<HTMLUListElement | null>(null);
  const view = useVisibleRows(list);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const shownTop = useRef(toTop);

  // Elegir una vista en el sidebar lleva la lista arriba de todo, aunque la nota abierta quede más
  // abajo (antes heredaba el scroll de la vista anterior o saltaba hasta la nota abierta).
  // En los demás casos, la nota elegida (con el teclado, desde la búsqueda, una nota nueva) queda a
  // la vista. Por posición, no por el DOM: si está lejos, su fila todavía no está dibujada.
  useLayoutEffect(() => {
    if (!list) return;
    if (shownTop.current !== toTop) {
      shownTop.current = toTop;
      list.scrollTop = 0;
      return;
    }
    if (!selectedId) return;
    const index = rowsRef.current.findIndex((r) => r.kind === "note" && r.note.id === selectedId);
    if (index < 0) return;
    const top = index * ROW_H;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW_H > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW_H - list.clientHeight;
  }, [selectedId, list, toTop]);

  // Notas contiguas de la misma carpeta = un grupo reordenable propio. Se calcula una vez por lista
  // (no en cada scroll): dónde empieza y termina el grupo de cada fila, y los ids de sus notas.
  const groups = useMemo(() => {
    const start = new Int32Array(rows.length);
    const end = new Int32Array(rows.length);
    const items = new Map<number, string[]>();
    let i = 0;
    while (i < rows.length) {
      const row = rows[i];
      if (row.kind !== "note") {
        start[i] = i;
        end[i] = ++i;
        continue;
      }
      const first = i;
      const ids: string[] = [];
      while (i < rows.length && rows[i].kind === "note" && rows[i].orderKey === row.orderKey) {
        ids.push(dragId(row.orderKey, (rows[i] as NoteRowData).note.id));
        i++;
      }
      start.fill(first, first, i);
      end.fill(i, first, i);
      items.set(first, ids);
    }
    return { start, end, items };
  }, [rows]);

  const start = Math.max(0, Math.min(view.first - OVERSCAN, rows.length - view.count - OVERSCAN));
  const end = Math.min(rows.length, view.first + view.count + OVERSCAN);

  // Cada grupo lleva todas sus notas (dnd-kit ordena por posición), aunque solo se dibujen las visibles.
  const body: ReactNode[] = [];
  let i = start;
  while (i < end) {
    const row = rows[i];
    if (row.kind === "folder") {
      body.push(
        <FolderRow
          key={`f:${row.path}`}
          row={row}
          custom={customKeys.has(row.orderKey)}
          selected={row.path === props.activeFolder && props.multi.size === 0}
          onToggle={props.onFolderClick}
          onResetOrder={props.onResetOrder}
          onMenu={props.onFolderMenu}
        />,
      );
      i++;
      continue;
    }
    const groupStart = groups.start[i];
    const stop = Math.min(groups.end[i], end);
    const shown = rows.slice(i, stop) as NoteRowData[];
    i = stop;
    body.push(
      <SortableContext
        key={`g:${row.orderKey}`}
        id={row.orderKey}
        items={groups.items.get(groupStart)!}
        strategy={verticalListSortingStrategy}
      >
        {shown.map((r) => (
          <NoteRow
            key={dragId(r.orderKey, r.note.id)}
            row={r}
            selected={r.note.id === selectedId && props.multi.size === 0 && !props.activeFolder}
            inMulti={props.multi.has(r.note.id)}
            flash={r.note.id === props.flashId}
            onSelect={props.onSelectNote}
            onMenu={props.onNoteMenu}
          />
        ))}
      </SortableContext>,
    );
  }

  const menu: MenuEntry[] = [
    { kind: "header", label: "Sort by" },
    ...SORTS.map<MenuEntry>((s) => ({
      kind: "item",
      label: s.label,
      checked: same(sort, s.value),
      onSelect: () => onSort(s.value),
    })),
  ];
  if (!props.tree) {
    menu.push({
      kind: "item",
      label: "Custom order (drag & drop)",
      checked: sort.key === "custom",
      onSelect: () => onSort({ key: "custom", dir: "asc" }),
    });
  }
  menu.push({ kind: "separator" });
  if (flat !== null) {
    menu.push({
      kind: "item",
      label: "Show subfolders as a flat list",
      checked: flat,
      onSelect: () => props.onFlat(!flat),
    });
  }
  menu.push({
    kind: "item",
    label: "Reset custom order in this view",
    title: "Every folder here goes back to the sort chosen above",
    disabled: !props.hasCustomInView,
    onSelect: props.onResetView,
  });

  return (
    <section className="middlebar">
      <header className="middlebar-header">
        <div className="search-box">
          <Search size={14} />
          <input
            id="note-search"
            type="search"
            placeholder="Search… (Ctrl+F)"
            value={props.query}
            onChange={(e) => props.onQuery(e.target.value)}
            onKeyDown={props.onSearchKeyDown}
            spellCheck={false}
            title={'Whole words, no accents needed, typos OK.\n"exact phrase"  -exclude  folder:name  title:word'}
          />
        </div>
        <button className="tb new-note" title={`New note in ${props.hereLabel} (Ctrl+N)`} onClick={props.onNewNote}>
          <Plus size={17} />
        </button>
        <NewFolder
          parent={props.newFolderParent}
          onCreate={props.onNewFolder}
          open={props.newFolderOpen}
          setOpen={props.onNewFolderOpen}
        />
        <Menu
          className="sort-menu"
          align="right"
          title="Sort and view options"
          entries={menu}
          button={<SlidersHorizontal size={16} />}
        />
      </header>
      {props.results ? (
        props.results
      ) : rows.length === 0 ? (
        <p className="empty">No notes here.</p>
      ) : (
        <ul className="note-list" ref={setList}>
          {/* Lo que no se dibuja ocupa su lugar igual (la barra de scroll mide la lista entera).
              Con bloques vacíos, no con padding: con padding WebKit pintaba toda la altura de la
              lista y 10.000 notas tardaban más de 10 s en aparecer (0,7 s así). */}
          <li className="list-spacer" aria-hidden style={{ height: start * ROW_H }} />
          {body}
          <li className="list-spacer" aria-hidden style={{ height: (rows.length - end) * ROW_H }} />
        </ul>
      )}
    </section>
  );
}
