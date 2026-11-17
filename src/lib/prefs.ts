// Preferencias (File → Preferences, Ctrl+,). Se guardan en este equipo (localStorage,
// como el tema y los anchos), no en el workspace: cada máquina puede tener las suyas.

import type { FolderMode } from "./bulk";

export type DropAction = "ask" | FolderMode;

export interface Prefs {
  /** Soltar notas sobre una carpeta: preguntar, mover siempre o agregar siempre. */
  dropAction: DropAction;
}

export const DEFAULT_PREFS: Prefs = { dropAction: "ask" };

/** Preferencias guardadas + las que falten (versiones viejas no tienen todas las claves). */
export const withDefaults = (p: Partial<Prefs> | null | undefined): Prefs => ({ ...DEFAULT_PREFS, ...(p ?? {}) });
