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
  /** Cómo se instaló, si se actualiza sola desde la app; null = Dev, install.sh o build propio. */
  updates: "appimage" | "deb" | "rpm" | null;
  /** Textos que no se pudieron guardar (rutas, del más viejo al más nuevo). */
  recovered: string[];
}

/** Versión nueva publicada (update.rs). */
export interface UpdateInfo {
  version: string;
  current: string;
  notes: string | null;
}

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
  installing: boolean;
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

/**
 * Temas: dark/light (sobrios, como Notable), sepia (papel de e-reader), aero (Windows 7/Vista),
 * cia/kgb (los de inteligencia, su marca), og = "Zune" (XP Zune: negro y naranja; el id quedó
 * "og" para no perder el tema guardado de quien lo usaba).
 */
export type Theme = "warnotes" | "war" | "cia" | "kgb" | "dark" | "light" | "sepia" | "aero" | "aero-dark" | "og";

/** Lo que se elige en el menú: un tema fijo o el perfil Custom (base + paleta). */
export type ThemeChoice = Theme | "custom";

/** Colores para la miniatura de cada tema en Preferences (copiados de styles.css). */
export interface ThemePreview {
  sidebar: string;
  toolbar: string;
  main: string;
  text: string;
  accent: string;
}

export const THEMES: { id: Theme; label: string; hint: string; preview: ThemePreview }[] = [
  {
    id: "warnotes",
    label: "Default",
    hint: "Graphite and amber, like an equipment panel",
    preview: { sidebar: "#0d0f10", toolbar: "#111315", main: "#131517", text: "#c4cacf", accent: "#d9a21b" },
  },
  {
    id: "war",
    label: "War",
    hint: "Desert camo: sand, khaki and olive drab",
    preview: { sidebar: "#c4b388", toolbar: "#cbbb91", main: "#e2d6b5", text: "#2c3122", accent: "#4b5320" },
  },
  {
    id: "cia",
    label: "CIA",
    hint: "Navy, parchment and gold, like a classified dossier",
    preview: { sidebar: "#08111e", toolbar: "#0a1524", main: "#0d1a2c", text: "#e3d9bd", accent: "#d4af37" },
  },
  {
    id: "kgb",
    label: "KGB",
    hint: "Black and dark candy red, like a cold war file",
    preview: { sidebar: "#0d0909", toolbar: "#110b0b", main: "#150e0e", text: "#d8ccc8", accent: "#d42a32" },
  },
  {
    id: "dark",
    label: "Dark",
    hint: "Neutral dark for long reading",
    preview: { sidebar: "#181818", toolbar: "#1b1b1b", main: "#222222", text: "#d6d6d6", accent: "#f0912f" },
  },
  {
    id: "light",
    label: "Light",
    hint: "Neutral light",
    preview: { sidebar: "#ebebeb", toolbar: "#f2f2f2", main: "#ffffff", text: "#222222", accent: "#dd7712" },
  },
  {
    id: "sepia",
    label: "Sepia",
    hint: "Warm paper and brown ink, like an e-reader",
    preview: { sidebar: "#eadcbc", toolbar: "#efe2c5", main: "#fbf0d9", text: "#5f4b32", accent: "#8b5a2b" },
  },
  {
    id: "aero",
    label: "Aero",
    hint: "Glossy blue, late-2000s desktop",
    preview: {
      sidebar: "linear-gradient(180deg, #f6faff 0%, #e4eefa 100%)",
      toolbar: "linear-gradient(180deg, #fdfeff 0%, #eef3fa 45%, #dde7f4 46%, #e7eff9 100%)",
      main: "#ffffff",
      text: "#1b1b1b",
      accent: "#2b7de1",
    },
  },
  {
    id: "aero-dark",
    label: "Aero Dark",
    hint: "Dark glass, bright blue",
    preview: {
      sidebar: "linear-gradient(180deg, #1b2735 0%, #0f1720 100%)",
      toolbar: "linear-gradient(180deg, #5a6f88 0%, #34465d 45%, #1d2b3c 46%, #26374c 100%)",
      main: "#141c26",
      text: "#dfe8f3",
      accent: "#4aa3ff",
    },
  },
  {
    id: "og",
    label: "Zune",
    hint: "Glossy black and orange, like the Zune desktop theme",
    preview: {
      sidebar: "linear-gradient(180deg, #1c1c1c 0%, #0d0d0d 100%)",
      toolbar: "linear-gradient(180deg, #4d4d4d 0%, #2c2c2c 48%, #121212 50%, #1e1e1e 100%)",
      main: "#151515",
      text: "#ececec",
      accent: "#ff8c00",
    },
  },
];

export type SortKey = "created" | "modified" | "title" | "custom";

export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}
