import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { EditorView } from "@codemirror/view";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { openUrl } from "@tauri-apps/plugin-opener";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Check,
  Columns2,
  Download,
  File,
  Film,
  Folder,
  Image as ImageIcon,
  Paperclip,
  Scaling,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { api, type AttachResult, type ExportFormat } from "../lib/api";
import { attachmentSnippet, isImage, isVideo, setImageWidth } from "../lib/attachments";
import { copyText } from "../lib/clipboard";
import { codeBlockText, findAnchor, parseSpecialHref, PREVIEW_IMAGES, renderMarkdown } from "../lib/markdown";
import { hydrateMedia } from "../lib/media";
import { normTag, type TagNode } from "../lib/tags";
import type { NoteMeta, VaultInfo } from "../lib/types";
import { Editor } from "./Editor";
import { FolderPicker } from "./FolderPicker";
import { ImageResizer } from "./ImageResizer";
import { Menu } from "./Menu";
import { Popover } from "./Popover";

export type NoteFlag = "favorited" | "pinned" | "deleted";

interface Props {
  note: NoteMeta;
  /** App lo llama antes de cerrar la ventana (Quit, X): guarda lo que estás escribiendo. */
  /** Guarda lo pendiente. false = no se pudo (con `recover`, el texto quedó en una copia aparte). */
  flushRef: { current: ((recover?: boolean) => Promise<boolean>) | null };
  attachmentsDir: string;
  onOpenNote: (target: string) => void;
  onOpenTag: (path: string) => void;
  /** Árbol de carpetas del workspace, para el selector 📁. */
  folderTree: TagNode[];
  /** `mtime`: la versión que muestra la nota; si en disco hay otra, el cambio se rechaza. */
  onToggleFolder: (path: string, on: boolean, mtime: number) => Promise<VaultInfo | null>;
  onCreateFolder: (path: string, mtime: number) => Promise<VaultInfo | null>;
  editing: boolean;
  split: boolean;
  onEditing: (on: boolean) => void;
  onSplit: (on: boolean) => void;
  /** Nota recién creada: el editor arranca con el título seleccionado. */
  isNew: boolean;
  onSave: (id: string, body: string, expectedMtime: number) => Promise<VaultInfo>;
  /** Al terminar de editar, si cambió el título: el archivo pasa a llamarse igual. */
  onRenameToTitle: (id: string) => Promise<void>;
  onFlag: (flag: NoteFlag, value: boolean, mtime: number) => Promise<VaultInfo | null>;
  onDeleteForever: () => void;
  onError: (message: string) => void;
  /** Aviso verde (p. ej. "Exported…"). */
  onNotice: (message: string) => void;
  /** Adjuntos: archivos soltados / elegidos, imagen pegada, quitar de la lista. */
  onImport: (paths: string[], mtime: number) => Promise<AttachResult | null>;
  onPasteData: (name: string, base64: string, mtime: number) => Promise<AttachResult | null>;
  onRemoveAttachment: (name: string, mtime: number) => Promise<VaultInfo | null>;
}

/** ArrayBuffer -> base64 (en pedazos, para imágenes grandes). */
function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Nombre para una imagen pegada: el portapapeles suele traer "image.png". */
function pastedName(file: File): string {
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg").replace(/\+.*/, "") || "png";
  if (file.name && !/^image\.\w+$/i.test(file.name)) return file.name;
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `pasted-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

const AUTOSAVE_MS = 600;

const EXPORTS: Record<ExportFormat, { label: string; filter: string; ext: string; hint?: string }> = {
  pdf: { label: "PDF…", filter: "PDF", ext: "pdf" },
  docx: {
    label: "Word / Google Docs (.docx)…",
    filter: "Word document",
    ext: "docx",
    hint: "Upload it to Google Drive and open it with Google Docs: headings, lists and code blocks are kept",
  },
  md: { label: "Markdown (.md)…", filter: "Markdown", ext: "md", hint: "Images are copied to a “<name> files” folder next to it" },
  html: { label: "HTML (single file)…", filter: "HTML", ext: "html", hint: "One file with the images inside" },
};
/** Nombre de archivo sugerido a partir del título. */
const fileName = (title: string) => title.replace(/[\\/:*?"<>|]/g, "-").trim() || "note";
const pretty = (path: string) => path.split("/").join(" › ");

/** Barra de la nota + vista previa / editor / ambos. Se remonta por nota (key = id). */
export function NoteView(props: Props) {
  const { note, attachmentsDir, onOpenNote, onOpenTag, editing, split } = props;
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Sube cuando el texto se recarga desde disco: remonta el editor con la versión nueva. */
  const [loadVersion, setLoadVersion] = useState(0);
  const [conflict, setConflict] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [attOpen, setAttOpen] = useState(false);
  /** Archivos arrastrándose sobre la nota (overlay "Drop to attach"). */
  const [dropping, setDropping] = useState<false | "ok" | "blocked">(false);
  /** Imagen elegida en la vista previa para redimensionar (índice entre las imágenes). */
  const [selImg, setSelImg] = useState<number | null>(null);
  const [selImgEl, setSelImgEl] = useState<HTMLImageElement | null>(null);
  const [hoverImg, setHoverImg] = useState<HTMLImageElement | null>(null);
  const articleRef = useRef<HTMLElement>(null);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const editorView = useRef<EditorView | null>(null);
  /** Indicador de guardado mientras se edita. */
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving">("saved");

  // Estado del guardado automático (refs: no re-renderizan al tipear).
  const latest = useRef<string>("");
  const dirty = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  /** mtime de la versión que tenemos (leída o guardada por nosotros). */
  const knownMtime = useRef(note.mtime);
  /** Ya se leyó el texto al menos una vez. */
  const loaded = useRef(false);
  const alive = useRef(true);
  const titleAtStart = useRef(note.title);
  /** Título según la última escritura: al guardar cambia antes de que llegue el `note` nuevo. */
  const titleNow = useRef(note.title);
  useEffect(() => {
    titleNow.current = note.title;
  }, [note.title]);
  const noteRef = useRef(note);
  noteRef.current = note;
  const propsRef = useRef(props);
  propsRef.current = props;

  const folders = note.tags.map(normTag).filter(Boolean);
  const folderLabel =
    folders.length === 0
      ? "No folder"
      : folders.length === 1
        ? pretty(folders[0])
        : `${pretty(folders[0])}  +${folders.length - 1}`;

  /** Lee la nota del disco. `discard` = el usuario eligió quedarse con esa versión. */
  const load = useCallback((discard = false): Promise<void> => {
    if (discard) {
      window.clearTimeout(timer.current);
      dirty.current = false;
    }
    return api
      .readNote(noteRef.current.id)
      .then(({ body, mtime }) => {
        // Justo se está escribiendo (guardado, favorito, carpeta): lo leído puede ser de antes.
        if (saving.current) return saving.current.then(() => load());
        if (dirty.current) {
          // Se escribió mientras se leía: no se pisa lo tipeado. Solo es un conflicto si cambió afuera.
          if (mtime !== knownMtime.current) setConflict(true);
          return;
        }
        knownMtime.current = mtime;
        setError(null);
        setConflict(false);
        // Mismo texto (cambió una carpeta, un favorito): no se toca el editor, ni el cursor ni Ctrl+Z.
        if (loaded.current && body === latest.current) return;
        loaded.current = true;
        latest.current = body;
        setContent(body);
        setSaveState("saved");
        setLoadVersion((v) => v + 1);
      })
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Adopta el mtime de nuestra propia escritura, para no confundirla con un cambio externo. */
  const adopt = (info: VaultInfo | null | undefined) => {
    const n = info?.notes.find((x) => x.id === noteRef.current.id);
    if (!n) return;
    knownMtime.current = n.mtime;
    titleNow.current = n.title;
  };

  /** true = en el disco está lo que se ve. Si falla, el texto queda pendiente (y el error, avisado). */
  const saveNow = async (): Promise<boolean> => {
    if (!dirty.current) return true;
    dirty.current = false;
    setSaveState("saving");
    try {
      adopt(await propsRef.current.onSave(noteRef.current.id, latest.current, knownMtime.current));
      setSaveState(dirty.current ? "dirty" : "saved");
      setConflict(false);
      return true; // aunque se haya seguido escribiendo: eso se guarda en la próxima
    } catch (e) {
      dirty.current = true;
      setSaveState("dirty");
      if (String(e).includes("changed on disk")) setConflict(true);
      propsRef.current.onError(String(e));
      return false;
    }
  };

  /** Cola de escrituras: nunca corren dos a la vez sobre la misma nota. */
  const enqueue = useCallback((job: () => Promise<unknown>): Promise<void> => {
    const next: Promise<void> = (saving.current ?? Promise.resolve()).then(job).then(() => {}).finally(() => {
      if (saving.current !== next) return;
      saving.current = null;
      // Un cambio de afuera que llegó mientras se escribía no se atendió: se mira ahora (con la
      // pantalla ya al día). Si el texto es el mismo, load() no toca nada.
      window.setTimeout(() => {
        if (alive.current && !saving.current && !dirty.current && noteRef.current.mtime !== knownMtime.current) void load();
      }, 300);
    });
    saving.current = next;
    return next;
  }, [load]);

  const save = useCallback(() => enqueue(saveNow), [enqueue]);

  /** Carpetas, favorito, pin, papelera: primero se guarda lo que estás escribiendo. */
  const writeOp = useCallback(
    (op: (mtime: number) => Promise<VaultInfo | null>) => {
      window.clearTimeout(timer.current);
      return enqueue(async () => {
        // Si lo escrito no se pudo guardar, no se sigue: adoptar la fecha del archivo haría que el
        // próximo guardado pise la versión que está en el disco.
        if (!(await saveNow())) return;
        adopt(await op(knownMtime.current));
      });
    },
    [enqueue],
  );

  /** Terminar de editar: guardar lo pendiente y, si cambió el título, renombrar el archivo. */
  const finish = useCallback(async (recover = false): Promise<boolean> => {
    window.clearTimeout(timer.current);
    // Si se sigue tipeando mientras se guarda, otra vuelta (con tope, por si algo tipea sin parar).
    let ok = true;
    for (let i = 0; i < 5 && ok; i++) {
      await enqueue(async () => {
        ok = await saveNow();
      });
      if (!dirty.current) break;
    }
    window.clearTimeout(timer.current);
    if (!dirty.current && titleNow.current !== titleAtStart.current) {
      titleAtStart.current = titleNow.current;
      await propsRef.current.onRenameToTitle(noteRef.current.id).catch((e) => propsRef.current.onError(String(e)));
    }
    if (!dirty.current) return true;
    if (recover) {
      await api
        .keepRecoveryCopy(noteRef.current.title, latest.current)
        .then((path) => {
          dirty.current = false;
          propsRef.current.onError(`“${noteRef.current.title}” couldn't be saved. Your text is safe in:\n${path}`);
        })
        .catch((e) => propsRef.current.onError(String(e)));
    }
    return false;
  }, [enqueue]);

  // Cambio en disco que no hicimos nosotros (otro editor, Dropbox): recargar si no hay nada sin guardar.
  useEffect(() => {
    if (saving.current || note.mtime === knownMtime.current) return;
    if (dirty.current) setConflict(true);
    else void load();
  }, [note.mtime, load]);

  // Salir del modo edición o cambiar de nota = terminar de editar.
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) void finish();
    wasEditing.current = editing;
  }, [editing, finish]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Al irse de la nota: si no se puede guardar, el texto no se tira.
  useEffect(() => () => void finish(true), [finish]);
  useEffect(() => {
    const ref = propsRef.current.flushRef;
    ref.current = finish;
    return () => {
      if (ref.current === finish) ref.current = null;
    };
  }, [finish]);

  const onChange = (text: string) => {
    latest.current = text;
    dirty.current = true;
    setSaveState("dirty");
    setContent(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), AUTOSAVE_MS);
  };

  // Atajos (como Notable): Ctrl+S guarda y cierra el editor, Ctrl+E editar, Ctrl+Shift+T carpetas, Ctrl+Alt+S split
  // (desde la vista previa abre el editor con el split).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyS") {
        e.preventDefault();
        // Salir de edición dispara finish(): guarda lo pendiente y renombra si cambió el título.
        if (propsRef.current.editing) propsRef.current.onEditing(false);
      } else if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === "KeyT") {
        e.preventDefault();
        if (!noteRef.current.metadataError) setPickerOpen((o) => !o);
      } else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyE") {
        e.preventDefault();
        if (!noteRef.current.metadataError) propsRef.current.onEditing(!propsRef.current.editing);
      } else if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === "KeyS") {
        e.preventDefault();
        // Editando, prende o apaga el split. Desde la vista previa, 2 en 1: abre el editor ya en split.
        const p = propsRef.current;
        if (p.editing) p.onSplit(!p.split);
        else if (!noteRef.current.metadataError) {
          p.onSplit(true);
          p.onEditing(true);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  /** Reemplaza el texto entero (inserción en vista previa, redimensionar) y guarda. */
  const setBody = (text: string, remountEditor: boolean) => {
    latest.current = text;
    dirty.current = true;
    setSaveState("dirty");
    setContent(text);
    if (remountEditor) setLoadVersion((v) => v + 1);
    window.clearTimeout(timer.current);
    void save();
  };

  /**
   * Cambia el texto de la nota. En Edit Mode va como una edición del editor (Ctrl+Z la
   * deshace y el cursor no se mueve); fuera de Edit Mode se guarda directo.
   */
  const applyText = (next: string) => {
    const view = editorView.current;
    if (propsRef.current.editing && view) {
      const cur = view.state.doc.toString();
      let a = 0;
      while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
      let b = 0;
      while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
      view.dispatch({ changes: { from: a, to: cur.length - b, insert: next.slice(a, next.length - b) } });
    } else {
      setBody(next, false);
    }
  };

  /** Inserta adjuntos en el editor, donde se soltó o en el cursor. Solo en Edit Mode. */
  const insertSnippets = (snippets: string[], at?: { x: number; y: number }) => {
    const text = snippets.join("\n\n");
    const view = editorView.current;
    if (propsRef.current.editing && view) {
      let pos = (at && view.posAtCoords(at)) ?? view.state.selection.main.head;
      // Nunca arriba del título ni partiéndolo: el título define el nombre del archivo.
      const first = view.state.doc.line(1);
      if (/^#\s/.test(first.text) && pos <= first.to) pos = first.to;
      // Siempre en su propio párrafo (línea en blanco antes y después): si no, al
      // redimensionar, el <img> de una imagen se "comería" la línea de la siguiente.
      const doc = view.state.doc;
      const before = doc.sliceString(Math.max(0, pos - 2), pos);
      const after = doc.sliceString(pos, pos + 2);
      const prefix = pos === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      const suffix = pos === doc.length ? "\n" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
      const insert = `${prefix}${text}${suffix}`;
      view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, scrollIntoView: true });
      view.focus();
    }
  };

  const EDIT_FIRST = "Edit the note first (Ctrl+E): images and files are added in Edit mode.";

  /**
   * Copia/guarda adjuntos (primero guarda lo que estás escribiendo). En Edit Mode los inserta
   * en el texto; fuera (solo "Add attachments…" del 📎) quedan en la lista de la nota.
   */
  const attach = async (op: (mtime: number) => Promise<AttachResult | null>, at?: { x: number; y: number }) => {
    if (noteRef.current.metadataError) {
      propsRef.current.onError("This note's front matter is broken: fix it before adding attachments.");
      return;
    }
    let names: string[] = [];
    await writeOp(async (mtime) => {
      const r = await op(mtime);
      names = r?.names ?? [];
      return r?.vault ?? null;
    });
    if (!names.length) return;
    if (propsRef.current.editing && editorView.current) insertSnippets(names.map(attachmentSnippet), at);
    else propsRef.current.onNotice(`Added to this note's attachments: ${names.join(", ")}. To place them in the text, edit the note and use + in 📎.`);
  };

  const pasteFiles = (files: File[]) => {
    void (async () => {
      for (const f of files) {
        const data = toBase64(await f.arrayBuffer());
        await attach((mtime) => propsRef.current.onPasteData(pastedName(f), data, mtime));
      }
    })();
  };

  const addFromDialog = async () => {
    const picked = await openDialog({ multiple: true, title: `Add attachments to “${note.title}”` });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    if (paths.length) await attach((mtime) => propsRef.current.onImport(paths, mtime));
  };

  // Arrastrar archivos desde el escritorio (Tauri da las rutas reales).
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let alive = true;
    /** Solo archivos de afuera: arrastrar notas dentro de la app no muestra el aviso. */
    let hasFiles = false;
    void getCurrentWebview()
      .onDragDropEvent((ev) => {
        const p = ev.payload;
        if (p.type === "leave") {
          setDropping(false);
          return;
        }
        if (p.type === "enter") hasFiles = p.paths.length > 0;
        if (!hasFiles && p.type !== "drop") return;
        const dpr = window.devicePixelRatio || 1;
        const x = p.position.x / dpr;
        const y = p.position.y / dpr;
        const r = articleRef.current?.getBoundingClientRect();
        const over = !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        const editing = propsRef.current.editing;
        if (p.type === "drop") {
          setDropping(false);
          if (!over || !p.paths.length) return;
          if (editing) void attach((mtime) => propsRef.current.onImport(p.paths, mtime), { x, y });
          else propsRef.current.onNotice(EDIT_FIRST);
        } else {
          setDropping(over ? (editing ? "ok" : "blocked") : false);
        }
      })
      .then((f) => (alive ? (unlisten = f) : f()));
    return () => {
      alive = false;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pegar una imagen: solo en Edit Mode. Si el foco está en el editor lo maneja el editor;
  // si está en otro lado (p. ej. la vista previa del Split) va al cursor del editor.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => /^(image|video)\//.test(f.type));
      if (!files.length) return;
      e.preventDefault();
      if (propsRef.current.editing && editorView.current) pasteFiles(files);
      else propsRef.current.onNotice(EDIT_FIRST);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Exportar: guarda lo pendiente, pide dónde guardar y exporta. */
  const doExport = async (format: ExportFormat) => {
    window.clearTimeout(timer.current);
    await save();
    const spec = EXPORTS[format];
    const path = await saveDialog({
      title: `Export “${note.title}”`,
      defaultPath: `${fileName(note.title)}.${spec.ext}`,
      filters: [{ name: spec.filter, extensions: [spec.ext] }],
    });
    if (!path) return;
    const rendered =
      format === "pdf" || format === "html" ? renderMarkdown(latest.current, attachmentsDir, { forExport: true }) : undefined;
    setExporting(format);
    try {
      await api.exportNote(note.id, format, path, rendered);
      props.onNotice(`Exported to ${path}`);
    } catch (e) {
      props.onError(String(e));
    } finally {
      setExporting(null);
    }
  };

  const resizeImage = (index: number, width: number | null) => {
    setSelImg(null);
    const next = setImageWidth(latest.current, index, width);
    if (next !== latest.current) applyText(next);
  };

  const imgIndex = (img: HTMLImageElement) =>
    [...(previewWrapRef.current?.querySelectorAll(PREVIEW_IMAGES) ?? [])].indexOf(img);

  /** Botón "Resize" sobre la imagen que tiene el mouse (un clic en la imagen no hace nada). */
  const onPreviewOver = (e: MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLImageElement && t.closest(".preview")) setHoverImg(t);
    else if (!t.closest(".img-tool")) setHoverImg(null);
  };

  const onPreviewDouble = (e: MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!(t instanceof HTMLImageElement) || note.metadataError) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    setHoverImg(null);
    setSelImg(imgIndex(t));
  };

  const html = useMemo(
    () => (content === null ? "" : renderMarkdown(content, attachmentsDir)),
    [content, attachmentsDir],
  );

  // La imagen elegida se vuelve a buscar después de cada render (el HTML se reemplaza).
  useLayoutEffect(() => {
    hydrateMedia(previewWrapRef.current);
    setHoverImg((h) => (h && h.isConnected ? h : null));
    const el = selImg === null ? null : previewWrapRef.current?.querySelectorAll(PREVIEW_IMAGES)[selImg];
    setSelImgEl(el instanceof HTMLImageElement ? el : null);
  }, [selImg, html]);

  const onPreviewClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const copyBtn = target.closest(".code-copy");
    if (copyBtn instanceof HTMLButtonElement) {
      void copyText(codeBlockText(copyBtn)).then((ok) => {
        if (!ok) return props.onError("Couldn't copy to the clipboard.");
        // Un momento con el tilde, como confirmación; el botón puede ya no existir (render nuevo).
        window.clearTimeout(Number(copyBtn.dataset.timer));
        copyBtn.classList.add("copied");
        copyBtn.title = "Copied";
        copyBtn.dataset.timer = String(
          window.setTimeout(() => {
            copyBtn.classList.remove("copied");
            copyBtn.title = "Copy";
          }, 1500),
        );
      });
      return;
    }
    const a = target.closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    const special = parseSpecialHref(href);
    if (special?.kind === "note") onOpenNote(special.target);
    else if (special?.kind === "tag") onOpenTag(special.target);
    else if (special?.kind === "attachment") api.openAttachment(special.target).catch(console.error);
    else if (/^(https?:|mailto:)/i.test(href)) openUrl(href).catch(console.error);
    else if (href.startsWith("#")) {
      // Índice de la nota: bajar hasta el título dentro del panel (no mover el resto de la ventana).
      const wrap = previewWrapRef.current;
      const pane = wrap?.parentElement;
      const el = wrap && findAnchor(wrap, href);
      if (el && pane) pane.scrollTo({ top: pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12 });
    }
  };

  const locked = note.metadataError;
  const showPreview = !editing || split;

  return (
    <article className="mainbar" ref={articleRef}>
      {dropping && (
        <div className={`drop-overlay ${dropping}`}>
          {dropping === "ok" ? `Drop to attach to “${note.title}”` : "Edit the note first (Ctrl+E) to add files"}
        </div>
      )}
      <header className="toolbar note-toolbar">
        <Popover
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          buttonClass={`tb folder-button${folders.length === 0 ? " empty" : ""}`}
          trigger={
            <>
              <Folder size={16} />
              <span className="folder-label">{folderLabel}</span>
            </>
          }
          title={
            locked
              ? "This note's front matter is broken: fix it before moving it"
              : `${folders.length ? folders.map(pretty).join("\n") : "Not in any folder"}\n\nClick to choose folders (Ctrl+Shift+T)`
          }
          disabled={locked}
        >
          <FolderPicker
            tree={props.folderTree}
            selected={folders}
            onToggle={(path, on) => void writeOp((mtime) => props.onToggleFolder(path, on, mtime))}
            onCreate={(path) => void writeOp((mtime) => props.onCreateFolder(path, mtime))}
            onOpen={(path) => {
              setPickerOpen(false);
              onOpenTag(path);
            }}
          />
        </Popover>

        <Popover
          open={attOpen}
          onOpenChange={setAttOpen}
          trigger={
            <>
              <Paperclip size={16} />
              {note.attachments.length > 0 && <span className="btn-count">{note.attachments.length}</span>}
            </>
          }
          title="Attachments: images, videos, files (in Edit mode: drag them onto the note or paste an image)"
          disabled={locked}
        >
          <div className="att-panel">
            <div className="menu-header">Attachments</div>
            {note.attachments.length === 0 ? (
              <p className="pick-empty">None yet. In Edit mode, drag files onto the note or paste an image (Ctrl+V).</p>
            ) : (
              <ul className="pick-list">
                {note.attachments.map((name) => (
                  <li key={name} className="pick-row" title={name} onClick={() => api.openAttachment(name).catch((e) => props.onError(String(e)))}>
                    {isImage(name) ? <ImageIcon size={14} /> : isVideo(name) ? <Film size={14} /> : <File size={14} />}
                    <span className="pick-name">{name}</span>
                    <button
                      className="pick-add"
                      title={editing ? "Insert into the note at the cursor" : "Edit the note to insert it into the text"}
                      disabled={!editing}
                      onClick={(e) => {
                        e.stopPropagation();
                        insertSnippets([attachmentSnippet(name)]);
                      }}
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      className="pick-add"
                      title="Remove from this note (the file is kept)"
                      onClick={(e) => {
                        e.stopPropagation();
                        void writeOp((mtime) => props.onRemoveAttachment(name, mtime));
                      }}
                    >
                      <X size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button className="pick-create" onClick={() => void addFromDialog()}>
              <Paperclip size={14} />
              Add attachments…
            </button>
          </div>
        </Popover>

        <div className="seg">
          <button
            className={`tb labeled${editing ? " active" : ""}`}
            title={locked ? "Fix the front matter before editing" : editing ? "Save and close the editor (Ctrl+S)" : "Edit (Ctrl+E)"}
            onClick={() => props.onEditing(!editing)}
            disabled={locked}
          >
            {editing ? <Check size={16} /> : <Pencil size={16} />}
            <span className="btn-label keep">{editing ? "Done" : "Edit"}</span>
          </button>
          {editing && (
            <button
              className={`tb labeled${split ? " active" : ""}`}
              title="Split View: editor and preview side by side (Ctrl+Alt+S)"
              onClick={() => props.onSplit(!split)}
            >
              <Columns2 size={16} />
              <span className="btn-label">Split</span>
            </button>
          )}
        </div>

        <div className="seg">
          <button
            className={`tb${note.favorited ? " on-fav" : ""}`}
            title={note.favorited ? "Unfavorite" : "Favorite"}
            onClick={() => void writeOp((mtime) => props.onFlag("favorited", !note.favorited, mtime))}
            disabled={locked}
          >
            <Star size={16} fill={note.favorited ? "currentColor" : "none"} />
          </button>
          <button
            className={`tb${note.pinned ? " on-pin" : ""}`}
            title={note.pinned ? "Unpin" : "Pin: keep it on top of its list"}
            onClick={() => void writeOp((mtime) => props.onFlag("pinned", !note.pinned, mtime))}
            disabled={locked}
          >
            <Pin size={16} fill={note.pinned ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="seg">
          {note.deleted ? (
            <>
              <button
                className="tb labeled"
                title="Restore from Trash"
                onClick={() => void writeOp((mtime) => props.onFlag("deleted", false, mtime))}
                disabled={locked}
              >
                <RotateCcw size={16} />
                <span className="btn-label">Restore</span>
              </button>
              <button
                className="tb labeled danger"
                title="Delete permanently (goes to your system trash, still recoverable there)"
                onClick={() => void save().then(props.onDeleteForever)}
              >
                <Trash2 size={16} />
                <span className="btn-label">Delete</span>
              </button>
            </>
          ) : (
            <button
              className="tb"
              title="Move to Trash"
              onClick={() => void writeOp((mtime) => props.onFlag("deleted", true, mtime))}
              disabled={locked}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>

        <div className="toolbar-spacer" />
        {editing && (
          <span className={`save-state ${saveState}`} title="Ctrl+S saves and closes the editor. It also saves by itself while you type.">
            {saveState === "saved" ? (
              <>
                <Check size={13} /> Saved
              </>
            ) : saveState === "saving" ? (
              "Saving…"
            ) : (
              "Unsaved"
            )}
          </span>
        )}
        {exporting && <span className="save-state saving">Exporting {exporting.toUpperCase()}…</span>}
        <Menu
          className="export-menu"
          align="right"
          triggerClass="tb"
          title="Export this note (PDF, Google Docs, Markdown, HTML)"
          entries={[
            { kind: "header", label: "Export as" },
            ...(Object.keys(EXPORTS) as ExportFormat[]).map((f) => ({
              kind: "item" as const,
              label: EXPORTS[f].label,
              title: EXPORTS[f].hint,
              disabled: exporting !== null,
              onSelect: () => void doExport(f),
            })),
            { kind: "separator" as const },
            {
              kind: "item" as const,
              label: "Open in Default App",
              title: "Open the .md file in your system's editor",
              onSelect: () => void api.openNoteExternal(note.id).catch((e) => props.onError(String(e))),
            },
          ]}
          button={
            <>
              <Download size={16} />
              <span className="btn-label">Export</span>
            </>
          }
        />
      </header>
      {(locked || note.deleted || conflict) && (
        <div className="note-notices">
          {locked && (
            <span className="warn">
              <AlertTriangle size={13} />
              <span>
                The front matter (the block between the --- lines at the top) isn't valid YAML, so this note is
                read-only and WarNotes won't change it.{" "}
                <button className="link-button" onClick={() => api.openNoteExternal(note.id).catch((e) => props.onError(String(e)))}>
                  Open it in your editor to fix it
                </button>{" "}
                (it reloads here by itself).
              </span>
            </span>
          )}
          {note.deleted && (
            <span className="warn">
              <Trash2 size={13} /> In Trash
            </span>
          )}
          {conflict && (
            <span className="warn">
              <AlertTriangle size={13} /> Changed on disk while you were editing. Your text wasn't saved: copy it, then
              <button className="link-button" onClick={() => void load(true)}>
                reload the note
              </button>
            </span>
          )}
        </div>
      )}
      {error ? (
        <p className="warn note-error">Couldn't read the note: {error}</p>
      ) : (
        <div className={`note-body${editing && split ? " split" : ""}`}>
          {editing && content !== null && (
            <div className="pane">
              <Editor
                key={`${note.id}:${loadVersion}`}
                initial={latest.current}
                onChange={onChange}
                autoFocus
                selectTitle={props.isNew}
                onReady={(v) => (editorView.current = v)}
                onPasteFiles={pasteFiles}
              />
            </div>
          )}
          {showPreview && (
            <div className="pane">
              <div
                className="preview-wrap"
                ref={previewWrapRef}
                onMouseOver={onPreviewOver}
                onMouseLeave={() => setHoverImg(null)}
                onDoubleClick={onPreviewDouble}
              >
                <div className="preview markdown" onClick={onPreviewClick} dangerouslySetInnerHTML={{ __html: html }} />
                {hoverImg && selImg === null && !locked && previewWrapRef.current && (() => {
                  const r = hoverImg.getBoundingClientRect();
                  const c = previewWrapRef.current.getBoundingClientRect();
                  return (
                    <button
                      className="img-tool"
                      style={{ top: r.top - c.top + 8, left: r.right - c.left - 8 }}
                      title="Resize this image (or double-click it). Nothing changes until you press Apply."
                      onClick={() => {
                        setSelImg(imgIndex(hoverImg));
                        setHoverImg(null);
                      }}
                    >
                      <Scaling size={13} /> Resize
                    </button>
                  );
                })()}
                {selImg !== null && selImgEl && previewWrapRef.current && (
                  <ImageResizer
                    container={previewWrapRef.current}
                    img={selImgEl}
                    onApply={(w) => resizeImage(selImg, w)}
                    onCancel={() => setSelImg(null)}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
