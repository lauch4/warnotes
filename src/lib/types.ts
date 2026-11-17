// Tipos compartidos con el backend Rust (src-tauri/src/note.rs, vault.rs, lib.rs).

export interface NoteMeta {
  /** Ruta relativa a notes/, con "/". Identidad de la nota. */
  id: string;
  title: string;
  /** ISO 8601 UTC, normalizado por el backend: se puede comparar como string. */
  created: string;
  modified: string;
  tags: string[];
  attachments: string[];
  favorited: boolean;
  pinned: boolean;
  deleted: boolean;
  metadataError: boolean;
  mtime: number;
}

export interface ListOrder {
  active: boolean;
  ids: string[];
}

/** <data-dir>/.warnotes/order.json: orden manual por lista (ver src-tauri/src/order.rs). */
export interface OrderFile {
  version: number;
  lists: Record<string, ListOrder>;
}

export interface VaultInfo {
  dataDir: string;
  attachmentsDir: string;
  notes: NoteMeta[];
  order: OrderFile;
  /** Carpetas creadas a mano (pueden estar vacías). */
  folders: string[];
}

/** Un workspace = un data dir propio (notes/ + attachments/). */
export interface Workspace {
  name: string;
  path: string;
}

export interface WorkspaceState {
  vault: VaultInfo | null;
  workspaces: Workspace[];
  active: string | null;
}

export interface Startup extends WorkspaceState {
  error: string | null;
  devBuild: boolean;
}

export type Selection =
  | { kind: "all" }
  | { kind: "favorites" }
  | { kind: "untagged" }
  | { kind: "trash" }
  | { kind: "tag"; path: string };

/** Resultado de búsqueda. Los *Html vienen escapados desde Rust; solo traen <mark>. */
export interface SearchHit {
  id: string;
  score: number;
  titleHtml: string;
  snippetHtml: string;
}

/** Temas: dark/light (sobrios, como Notable), aero (Windows 7/Vista), og (XP Zune: negro y naranja). */
export type Theme = "warnotes" | "war" | "dark" | "light" | "aero" | "aero-dark" | "og";

/** Lo que se elige en el menú: un tema fijo o el perfil Custom (base + paleta). */
export type ThemeChoice = Theme | "custom";

export const THEMES: { id: Theme; label: string }[] = [
  { id: "warnotes", label: "Default" },
  { id: "war", label: "War" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "aero", label: "Aero" },
  { id: "aero-dark", label: "Aero Dark" },
  { id: "og", label: "OG" },
];

export type SortKey = "created" | "modified" | "title" | "custom";

export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}
