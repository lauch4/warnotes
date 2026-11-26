// Preferencias (File → Preferences, Ctrl+,). Se guardan en este equipo (localStorage,
// como el tema y los anchos), no en el workspace: cada máquina puede tener las suyas.

import type { FolderMode } from "./bulk";

export type DropAction = "ask" | FolderMode;

export interface Prefs {
  /** Soltar notas sobre una carpeta: preguntar, mover siempre o agregar siempre. */
  dropAction: DropAction;
  /** Fuentes (ids de lib/fonts.ts), para cualquier tema. Ausente o "" = la del tema. */
  fontText?: string;
  fontCode?: string;
  /** Buscar versiones nuevas al abrir (solo copias instaladas desde un paquete del release). */
  checkUpdates: boolean;
}

/** Pestañas de la ventana de Preferences. */
export type PrefsTab = "general" | "appearance" | "fonts" | "shortcuts";

export const DEFAULT_PREFS: Prefs = { dropAction: "ask", checkUpdates: true };

/** Preferencias guardadas + las que falten (versiones viejas no tienen todas las claves). */
export const withDefaults = (p: Partial<Prefs> | null | undefined): Prefs => ({ ...DEFAULT_PREFS, ...(p ?? {}) });
