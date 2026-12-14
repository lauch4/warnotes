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

/** Qué pasaría al mover notas a otro workspace (transfer.rs). */
export interface TransferPreview {
  attachments: number;
  brokenLinks: number;
  renamed: number;
}

/** Una nota mudada: id en el origen e id en el destino. */
export interface Moved {
  from: string;
  to: string;
}

/** Lo que hace falta para deshacer sin llevarse nada que ya estuviera en el destino. */
export interface TransferUndo {
  attachments: string[];
  folders: string[];
  newFolders: string[];
}

export interface TransferResult {
  moved: Moved[];
  undo: TransferUndo;
  /** "id: motivo" de cada nota que quedó donde estaba. */
  failed: string[];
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
  readNote: (id: string) => invoke<{ body: string; mtime: number }>("read_note", { id }),
  /** Búsqueda en la vista `scope` (All, Favorites, Trash o carpeta con subcarpetas). */
  search: (query: string, scope: Selection) => invoke<SearchHit[]>("search", { query, scope }),
  openAttachment: (name: string) => invoke<void>("open_attachment", { name }),
  /** Abre el diálogo de carpeta; null si se cancela. */
  addWorkspace: () => invoke<WorkspaceState | null>("add_workspace"),
  switchWorkspace: (path: string) => invoke<WorkspaceState>("switch_workspace", { path }),
  /** Solo lo quita de la lista: no borra archivos. */
  removeWorkspace: (path: string) => invoke<WorkspaceState>("remove_workspace", { path }),
  /** Cambia las carpetas de una nota: escribe solo su `tags:` y `modified:`. */
  setNoteFolders: (id: string, folders: string[], expectedMtime?: number) =>
    invoke<VaultInfo>("set_note_folders", { id, folders, expectedMtime }),
  createFolder: (path: string) => invoke<VaultInfo>("create_folder", { path }),
  /** Reemplaza la lista de carpetas creadas a mano (renombrar/borrar una carpeta y su Undo). */
  setFolders: (folders: string[]) => invoke<VaultInfo>("set_folders", { folders }),
  /** Acciones en bloque: cada nota se escribe aparte; `failed` lista las que no se pudieron. */
  updateNotes: (changes: NoteChange[]) => invoke<BulkResult>("update_notes", { changes }),
  setNoteFlags: (id: string, flags: { favorited?: boolean; pinned?: boolean; deleted?: boolean }, expectedMtime?: number) =>
    invoke<VaultInfo>("set_note_flags", { id, ...flags, expectedMtime }),
  /** Guarda el cuerpo; falla (sin pisar) si el archivo cambió en disco desde expectedMtime. */
  saveNote: (id: string, body: string, expectedMtime: number) =>
    invoke<VaultInfo>("save_note", { id, body, expectedMtime }),
  renameNoteToTitle: (id: string) => invoke<NoteResult>("rename_note_to_title", { id }),
  createNote: (folder: string | null, favorited: boolean) => invoke<NoteResult>("create_note", { folder, favorited }),
  /** A la papelera del sistema (recuperable), nunca rm. */
  deleteNotePermanently: (id: string) => invoke<VaultInfo>("delete_note_permanently", { id }),
  /** Solo las que están en la papelera de la app; las demás vuelven en `failed`. */
  deleteNotesPermanently: (ids: string[]) => invoke<BulkResult>("delete_notes_permanently", { ids }),
  openNoteExternal: (id: string) => invoke<void>("open_note_external", { id }),
  /** Gestor de archivos con esas notas resaltadas; sin ids, la carpeta notes/. */
  revealNotes: (ids: string[]) => invoke<void>("reveal_notes", { ids }),
  previewTransfer: (target: string, ids: string[]) => invoke<TransferPreview>("preview_transfer", { target, ids }),
  /** Mueve notas al workspace `other`. Con `undo`, al revés: desde `other` hacia el abierto. */
  transferNotes: (other: string, notes: Moved[], folder: string | null, undo: TransferUndo | null) =>
    invoke<TransferResult>("transfer_notes", { other, notes, folder, undo }),
  /** Copia archivos a attachments/ (nunca pisa) y los registra en la nota. */
  importAttachments: (id: string, paths: string[], expectedMtime?: number) =>
    invoke<AttachResult>("import_attachments", { id, paths, expectedMtime }),
  /** Imagen pegada del portapapeles, en base64. */
  saveAttachmentData: (id: string, name: string, data: string, expectedMtime?: number) =>
    invoke<AttachResult>("save_attachment_data", { id, name, data, expectedMtime }),
  /** Saca el adjunto de la lista de la nota; el archivo no se borra. */
  removeAttachment: (id: string, name: string, expectedMtime?: number) =>
    invoke<VaultInfo>("remove_attachment", { id, name, expectedMtime }),
  /** Texto que no se pudo guardar: queda en una carpeta de la app. Devuelve dónde. */
  keepRecoveryCopy: (title: string, body: string) => invoke<string>("keep_recovery_copy", { title, body }),
  /** html = render de la vista previa (para HTML y PDF). Nunca dentro del data dir. */
  exportNote: (id: string, format: ExportFormat, path: string, html?: string) =>
    invoke<void>("export_note", { id, format, path, html }),
  setListOrder: (key: string, ids: string[], active: boolean) =>
    invoke<OrderFile>("set_list_order", { key, ids, active }),
  onVaultChanged: (cb: (vault: VaultInfo) => void) =>
    listen<VaultInfo>("vault-changed", (e) => cb(e.payload)),
};
