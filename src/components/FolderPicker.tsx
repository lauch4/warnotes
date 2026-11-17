import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, Check, Folder, FolderPlus, Plus } from "lucide-react";
import { normTag, type TagNode } from "../lib/tags";

interface Props {
  tree: TagNode[];
  /** Carpetas donde vive la nota (normalizadas). */
  selected: string[];
  onToggle: (path: string, on: boolean) => void;
  onCreate: (path: string) => void;
  /** Ir a la carpeta (cierra el selector). Sin esto no se muestra el botón. */
  onOpen?: (path: string) => void;
  /** Modo "elegir una" (acciones en bloque): sin tildes; el texto completa "Create X and …". */
  pickLabel?: string;
}

/** "Configuración" -> "configuracion": buscar sin importar acentos ni mayúsculas. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

interface Row {
  node: TagNode;
  depth: number;
  /** false = se muestra solo como contexto (es padre de una que coincide). */
  match: boolean;
}

/**
 * Checklist de todas las carpetas del workspace. Tildar = la nota vive ahí
 * (puede vivir en varias). Escribir filtra; si la carpeta no existe, se crea.
 */
export function FolderPicker({ tree, selected, onToggle, onCreate, onOpen, pickLabel }: Props) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const q = fold(normTag(query));
  const checked = new Set(selected);

  const rows: Row[] = [];
  const walk = (nodes: TagNode[], depth: number): boolean => {
    let any = false;
    for (const node of nodes) {
      const match = !q || fold(node.path).includes(q);
      const start = rows.length;
      rows.push({ node, depth, match });
      const childMatch = walk(node.children, depth + 1);
      if (!match && !childMatch) rows.splice(start);
      else any = true;
    }
    return any;
  };
  walk(tree, 0);

  const typed = normTag(query);
  // "linux" no crea otra carpeta si ya existe "Linux" (sin importar mayúsculas ni acentos).
  const allPaths: string[] = [];
  const collect = (nodes: TagNode[]) =>
    nodes.forEach((n) => {
      allPaths.push(n.path);
      collect(n.children);
    });
  collect(tree);
  const canCreate = typed !== "" && !allPaths.some((p) => fold(p) === fold(typed));
  const matches = rows.filter((r) => r.match);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const exact = matches.find((r) => fold(r.node.path) === q) ?? (matches.length === 1 ? matches[0] : null);
    if (exact) {
      onToggle(exact.node.path, !checked.has(exact.node.path));
      setQuery("");
    } else if (canCreate) {
      onCreate(typed);
      setQuery("");
    }
  };

  return (
    <div className="folder-picker">
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Find or create a folder…"
        spellCheck={false}
      />
      <ul className="pick-list">
        {rows.map(({ node, depth, match }) => {
          const on = checked.has(node.path);
          return (
            <li
              key={node.path}
              className={`pick-row${match ? "" : " context"}`}
              style={{ paddingLeft: 8 + depth * 16 }}
              onClick={() => onToggle(node.path, !on)}
              title={node.path.split("/").join(" › ")}
            >
              {!pickLabel && <span className={`checkbox${on ? " on" : ""}`}>{on && <Check size={11} strokeWidth={3} />}</span>}
              <Folder size={14} />
              <span className="pick-name">{node.name}</span>
              <button
                className="pick-add"
                title="New subfolder here"
                onClick={(e) => {
                  e.stopPropagation();
                  setQuery(`${node.path}/`);
                  inputRef.current?.focus();
                }}
              >
                <Plus size={12} />
              </button>
              {onOpen && (
                <button
                  className="pick-add"
                  title="Open this folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(node.path);
                  }}
                >
                  <ArrowRight size={12} />
                </button>
              )}
            </li>
          );
        })}
        {rows.length === 0 && !canCreate && <li className="pick-empty">No folders yet. Type a name to create one.</li>}
      </ul>
      {canCreate && (
        <button
          className="pick-create"
          onClick={() => {
            onCreate(typed);
            setQuery("");
          }}
        >
          <FolderPlus size={14} />
          Create “{typed.split("/").join(" › ")}” and {pickLabel ?? "add this note"}
        </button>
      )}
      <div className="pick-hint">
        {pickLabel ? "Use / for subfolders · Enter to choose" : "Use / for subfolders · Enter to add · a note can live in many folders"}
      </div>
    </div>
  );
}
