import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, FolderTree, Inbox, Layers, Palette, Star, Trash2 } from "lucide-react";
import { TAGS_SECTION, type TagNode } from "../lib/tags";
import { THEMES, type Selection, type ThemeChoice, type Workspace } from "../lib/types";
import { Menu, type MenuEntry } from "./Menu";
import { useDroppable } from "@dnd-kit/core";
import { sidebarFolderDropId } from "../lib/dnd";

export interface SpecialCounts {
  all: number;
  favorites: number;
  trash: number;
}

interface Props {
  tree: TagNode[];
  counts: SpecialCounts;
  selection: Selection;
  onSelect: (s: Selection) => void;
  expanded: string[];
  onToggle: (path: string) => void;
  /** Tag al que se llegó por un link/chip: se resalta y se hace visible. */
  flashTag: string | null;
  workspaces: Workspace[];
  active: string | null;
  onSwitchWorkspace: (path: string) => void;
  onAddWorkspace: () => void;
  onRemoveWorkspace: (path: string) => void;
  devBuild: boolean;
  theme: ThemeChoice;
  /** Descripción del perfil Custom ("Aero Dark + Pastel"). */
  customLabel: string;
  onTheme: (t: ThemeChoice) => void;
  onCustomize: () => void;
  /** Clic derecho en una carpeta (null = All Notes). */
  onFolderMenu: (path: string | null, e: MouseEvent) => void;
}

const ICON = 15;

interface RowProps {
  depth?: number;
  icon?: ReactNode;
  label: string;
  count?: number;
  selected?: boolean;
  flash?: boolean;
  onClick: () => void;
  expandable?: boolean;
  open?: boolean;
  onToggle?: () => void;
  /** Carpeta que recibe notas arrastradas (path del tag). */
  dropPath?: string;
  onMenu?: (e: MouseEvent) => void;
}

function Row({ depth = 0, icon, label, count, selected, flash, onClick, expandable, open, onToggle, dropPath, onMenu }: RowProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { setNodeRef, isOver } = useDroppable({ id: dropPath ? sidebarFolderDropId(dropPath) : `nodrop:${label}`, disabled: !dropPath });
  useEffect(() => {
    if (flash) ref.current?.scrollIntoView({ block: "nearest" });
  }, [flash]);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        setNodeRef(el);
      }}
      className={`row${selected ? " selected" : ""}${flash ? " flash" : ""}${isOver ? " drop-over" : ""}`}
      style={{ paddingLeft: 6 + depth * 14 }}
      onClick={onClick}
      onContextMenu={onMenu}
      role="button"
      title={label}
    >
      <span
        className="chevron"
        onClick={(e) => {
          if (!expandable) return;
          e.stopPropagation();
          onToggle?.();
        }}
      >
        {expandable && <ChevronRight size={13} className={open ? "open" : ""} />}
      </span>
      {icon}
      <span className="label">{label}</span>
      {count !== undefined && count > 0 && <span className="count">{count}</span>}
    </div>
  );
}

export function Sidebar(props: Props) {
  const { tree, counts, selection, onSelect, expanded, onToggle, flashTag, workspaces, active } = props;
  const isOpen = (path: string) => expanded.includes(path);
  const isTag = (path: string) => selection.kind === "tag" && selection.path === path;

  const renderTag = (node: TagNode, depth: number): ReactNode => (
    <div key={node.path}>
      <Row
        depth={depth}
        icon={isOpen(node.path) && node.children.length > 0 ? <FolderOpen size={ICON} /> : <Folder size={ICON} />}
        label={node.name}
        count={node.count}
        selected={isTag(node.path)}
        flash={flashTag === node.path}
        onClick={() => {
          // Como un explorador de archivos: el primer click selecciona y despliega;
          // click sobre el que ya está seleccionado lo pliega/despliega.
          const hasChildren = node.children.length > 0;
          if (hasChildren && (!isOpen(node.path) || isTag(node.path))) onToggle(node.path);
          onSelect({ kind: "tag", path: node.path });
        }}
        expandable={node.children.length > 0}
        open={isOpen(node.path)}
        onToggle={() => onToggle(node.path)}
        dropPath={node.path}
        onMenu={(e) => props.onFolderMenu(node.path, e)}
      />
      {isOpen(node.path) && node.children.map((c) => renderTag(c, depth + 1))}
    </div>
  );

  const current = workspaces.find((w) => w.path === active);
  const wsEntries: MenuEntry[] = [
    { kind: "header", label: "Workspaces" },
    ...workspaces.map<MenuEntry>((w) => ({
      kind: "item",
      label: w.name,
      checked: w.path === active,
      title: w.path,
      onSelect: () => props.onSwitchWorkspace(w.path),
    })),
    { kind: "separator" },
    { kind: "item", label: "Add workspace…", title: "A folder with notes/ and attachments/", onSelect: props.onAddWorkspace },
    {
      kind: "item",
      label: current ? `Remove “${current.name}” from list` : "Remove from list",
      title: "Only removes it from this list. No files are touched.",
      disabled: !current,
      onSelect: () => current && props.onRemoveWorkspace(current.path),
    },
  ];

  return (
    <aside className="sidebar">
      <Menu
        className="workspace-menu"
        title={current?.path ?? "No workspace"}
        entries={wsEntries}
        button={
          <>
            <Layers size={14} />
            <span className="ws-name">{current?.name ?? "No workspace"}</span>
            <ChevronDown size={13} />
          </>
        }
      />
      <nav>
        <Row
          icon={<Inbox size={ICON} />}
          label="All Notes"
          count={counts.all}
          selected={selection.kind === "all"}
          onClick={() => onSelect({ kind: "all" })}
          onMenu={(e) => props.onFolderMenu(null, e)}
        />
        <Row
          icon={<Star size={ICON} />}
          label="Favorites"
          count={counts.favorites}
          selected={selection.kind === "favorites"}
          onClick={() => onSelect({ kind: "favorites" })}
        />
        {tree.length > 0 && (
          <div>
            <Row
              icon={<FolderTree size={ICON} />}
              label="Folders"
              onClick={() => onToggle(TAGS_SECTION)}
              expandable
              open={isOpen(TAGS_SECTION)}
              onToggle={() => onToggle(TAGS_SECTION)}
            />
            {isOpen(TAGS_SECTION) && tree.map((t) => renderTag(t, 1))}
          </div>
        )}
      </nav>
      <footer className="sidebar-footer">
        <button
          className={`footer-trash${selection.kind === "trash" ? " selected" : ""}`}
          onClick={() => onSelect({ kind: "trash" })}
          title="Deleted notes (restore them from here)"
        >
          <Trash2 size={14} />
          <span>Trash</span>
          {counts.trash > 0 && <span className="count">{counts.trash}</span>}
        </button>
        <Menu
          className="theme-menu"
          align="left"
          title="Theme and fonts"
          triggerClass="icon-only"
          entries={[
            { kind: "header", label: "Theme" },
            ...THEMES.map<MenuEntry>((t) => ({
              kind: "item",
              label: t.label,
              checked: t.id === props.theme,
              onSelect: () => props.onTheme(t.id),
            })),
            {
              kind: "item",
              label: `Custom — ${props.customLabel}`,
              checked: props.theme === "custom",
              onSelect: () => props.onTheme("custom"),
            },
            { kind: "separator" },
            { kind: "item", label: "Customize…", title: "Preferences: themes, your own colors, fonts and sizes", onSelect: props.onCustomize },
          ]}
          button={<Palette size={15} />}
        />
        {props.devBuild && (
          <span className="badge-dev" title="Development build: starts on the fixtures workspace">
            DEV
          </span>
        )}
      </footer>
    </aside>
  );
}
