import { useEffect, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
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
  onNewFolder: (name: string) => Promise<boolean>;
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
  /** Dónde se crea ("Linux › Storage"); null = arriba de todo. */
  parent: string | null;
  onCreate: (name: string) => Promise<boolean>;
  open: boolean;
  setOpen: (open: boolean) => void;
}

/** Botón "carpeta nueva": la crea dentro de la carpeta que estás viendo (vacía hasta que muevas notas). */
function NewFolder({ parent, onCreate, open, setOpen }: NewFolderProps) {
  const [name, setName] = useState("");
  const where = parent ? parent.split("/").join(" › ") : "the top level";
  const submit = async () => {
    if (!name.trim()) return;
    if (await onCreate(name)) {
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
      title={`New folder in ${where}`}
    >
      <div className="new-folder">
        <div className="menu-header">New folder in {where}</div>
        <input
          autoFocus
          value={name}
          placeholder="Name (use / for subfolders)"
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button className="primary" disabled={!name.trim()} onClick={() => void submit()}>
          Create
        </button>
        <p className="pick-hint">Then select notes and drag them onto it.</p>
      </div>
    </Popover>
  );
}

export function NoteList(props: Props) {
  const { rows, selectedId, sort, onSort, flat, customKeys } = props;

  useEffect(() => {
    if (!selectedId) return;
    document
      .querySelector(`[data-note-id="${window.CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  // Notas contiguas de la misma carpeta = un grupo reordenable propio.
  const body: ReactNode[] = [];
  let i = 0;
  while (i < rows.length) {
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
    const group: NoteRowData[] = [];
    while (i < rows.length && rows[i].kind === "note" && rows[i].orderKey === row.orderKey) {
      group.push(rows[i] as NoteRowData);
      i++;
    }
    body.push(
      <SortableContext
        key={`g:${row.orderKey}`}
        id={row.orderKey}
        items={group.map((r) => dragId(r.orderKey, r.note.id))}
        strategy={verticalListSortingStrategy}
      >
        {group.map((r) => (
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
        <ul className="note-list">{body}</ul>
      )}
    </section>
  );
}
