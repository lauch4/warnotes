import { useEffect, type KeyboardEvent, type ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  ArrowDownUp,
  ChevronRight,
  Folder,
  FolderOpen,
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

type NoteRowData = Extract<ListRow, { kind: "note" }>;

interface Props {
  rows: ListRow[];
  /** Vista árbol (carpetas desplegables) o lista plana. */
  tree: boolean;
  selectedId: string | null;
  flashId: string | null;
  onSelectNote: (id: string, orderKey: string) => void;
  onToggleFolder: (path: string) => void;
  sort: Sort;
  onSort: (s: Sort) => void;
  onReorder: (orderKey: string, ids: string[]) => void;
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
  query: string;
  onQuery: (q: string) => void;
  /** ↑/↓ recorren resultados, Escape limpia. */
  onSearchKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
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
/** Una misma nota puede aparecer en dos carpetas: el id de drag incluye la carpeta. */
const SEP = "\u0000";
const dragId = (orderKey: string, noteId: string) => `${orderKey}${SEP}${noteId}`;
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
  flash: boolean;
  onSelect: (id: string, orderKey: string) => void;
}

function NoteRow({ row, selected, flash, onSelect }: NoteRowProps) {
  const { note } = row;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dragId(row.orderKey, note.id),
  });
  const cls = ["note-row", selected && "selected", flash && "flash", isDragging && "dragging"]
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
      onClick={() => onSelect(note.id, row.orderKey)}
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

export function NoteList(props: Props) {
  const { rows, selectedId, sort, onSort, flat, customKeys } = props;
  // distance: un click no arranca un drag; hay que mover el mouse 6 px.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  useEffect(() => {
    if (!selectedId) return;
    document
      .querySelector(`[data-note-id="${window.CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  // Solo se reordena dentro de la misma carpeta; mover entre carpetas llega con el editor.
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const [keyA, idA] = String(active.id).split(SEP);
    const [keyB, idB] = String(over.id).split(SEP);
    if (keyA !== keyB) return;
    const ids = rows.flatMap((r) => (r.kind === "note" && r.orderKey === keyA ? [r.note.id] : []));
    props.onReorder(keyA, arrayMove(ids, ids.indexOf(idA), ids.indexOf(idB)));
  };

  // Notas contiguas de la misma carpeta = un grupo reordenable propio.
  const body: ReactNode[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row.kind === "folder") {
      body.push(
        <li
          key={`f:${row.path}`}
          className="folder-row"
          style={{ paddingLeft: indent(row.depth) }}
          onClick={() => props.onToggleFolder(row.path)}
          title={row.path}
        >
          <ChevronRight size={13} className={`chevron${row.open ? " open" : ""}`} />
          {row.open ? <FolderOpen size={15} /> : <Folder size={15} />}
          <span className="folder-name">{row.name}</span>
          {customKeys.has(row.orderKey) && <ResetOrder onClick={() => props.onResetOrder(row.orderKey)} />}
          {row.count > 0 && <span className="count">{row.count}</span>}
        </li>,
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
            selected={r.note.id === selectedId}
            flash={r.note.id === props.flashId}
            onSelect={props.onSelectNote}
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
        <button className="tb new-note" title="New Note (Ctrl+N), in the folder you're viewing" onClick={props.onNewNote}>
          <Plus size={17} />
        </button>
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
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragEnd={onDragEnd}
        >
          <ul className="note-list">{body}</ul>
        </DndContext>
      )}
    </section>
  );
}
