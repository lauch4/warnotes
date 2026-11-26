import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { OrderFile, SearchHit, Selection, Startup, UpdateInfo, UpdateProgress, VaultInfo, WorkspaceState } from "./types";

export type ExportFormat = "pdf" | "docx" | "md" | "html";

import type { NoteChange } from "./bulk";

export interface BulkResult {
  vault: VaultInfo;
  /** "id: motivo" de cada nota que no se pudo cambiar (las demás sí). */
  failed: string[];
}

export interface AttachResult {
  /** Nombres finales en attachments/ (pueden llevar " (2)"). */
  names: string[];
  vault: VaultInfo;
}

export interface NoteResult {
  id: string;
  vault: VaultInfo;
}

/** Puente con los comandos Rust. Toda escritura de notas pasa por edit.rs (autoverificación) en el backend. */
export const api = {
  startup: () => invoke<Startup>("get_startup"),
  /** ¿Hay versión nueva en GitHub Releases? null = esta es la última. */
  checkUpdate: () => invoke<UpdateInfo | null>("check_update"),
  /** Baja, verifica la firma, instala y reinicia la app (guardar antes). */
  installUpdate: () => invoke<void>("install_update"),
  onUpdateProgress: (cb: (p: UpdateProgress) => void) => listen<UpdateProgress>("update-progress", (e) => cb(e.payload)),
  readNote: (id: string) => invoke<string>("read_note", { id }),
  /** Búsqueda en la vista `scope` (All, Favorites, Trash o carpeta con subcarpetas). */
  search: (query: string, scope: Selection) => invoke<SearchHit[]>("search", { query, scope }),
  openAttachment: (name: string) => invoke<void>("open_attachment", { name }),
  /** Abre el diálogo de carpeta; null si se cancela. */
  addWorkspace: () => invoke<WorkspaceState | null>("add_workspace"),
  switchWorkspace: (path: string) => invoke<WorkspaceState>("switch_workspace", { path }),
  /** Solo lo quita de la lista: no borra archivos. */
  removeWorkspace: (path: string) => invoke<WorkspaceState>("remove_workspace", { path }),
  /** Cambia las carpetas de una nota: escribe solo su `tags:` y `modified:`. */
  setNoteFolders: (id: string, folders: string[]) => invoke<VaultInfo>("set_note_folders", { id, folders }),
  createFolder: (path: string) => invoke<VaultInfo>("create_folder", { path }),
  /** Acciones en bloque: cada nota se escribe aparte; `failed` lista las que no se pudieron. */
  updateNotes: (changes: NoteChange[]) => invoke<BulkResult>("update_notes", { changes }),
  setNoteFlags: (id: string, flags: { favorited?: boolean; pinned?: boolean; deleted?: boolean }) =>
    invoke<VaultInfo>("set_note_flags", { id, ...flags }),
  /** Guarda el cuerpo; falla (sin pisar) si el archivo cambió en disco desde expectedMtime. */
  saveNote: (id: string, body: string, expectedMtime: number) =>
    invoke<VaultInfo>("save_note", { id, body, expectedMtime }),
  renameNoteToTitle: (id: string) => invoke<NoteResult>("rename_note_to_title", { id }),
  createNote: (folder: string | null, favorited: boolean) => invoke<NoteResult>("create_note", { folder, favorited }),
  /** A la papelera del sistema (recuperable), nunca rm. */
  deleteNotePermanently: (id: string) => invoke<VaultInfo>("delete_note_permanently", { id }),
  openNoteExternal: (id: string) => invoke<void>("open_note_external", { id }),
  /** Copia archivos a attachments/ (nunca pisa) y los registra en la nota. */
  importAttachments: (id: string, paths: string[]) => invoke<AttachResult>("import_attachments", { id, paths }),
  /** Imagen pegada del portapapeles, en base64. */
  saveAttachmentData: (id: string, name: string, data: string) =>
    invoke<AttachResult>("save_attachment_data", { id, name, data }),
  /** Saca el adjunto de la lista de la nota; el archivo no se borra. */
  removeAttachment: (id: string, name: string) => invoke<VaultInfo>("remove_attachment", { id, name }),
  /** html = render de la vista previa (para HTML y PDF). Nunca dentro del data dir. */
  exportNote: (id: string, format: ExportFormat, path: string, html?: string) =>
    invoke<void>("export_note", { id, format, path, html }),
  setListOrder: (key: string, ids: string[], active: boolean) =>
    invoke<OrderFile>("set_list_order", { key, ids, active }),
  onVaultChanged: (cb: (vault: VaultInfo) => void) =>
    listen<VaultInfo>("vault-changed", (e) => cb(e.payload)),
};
