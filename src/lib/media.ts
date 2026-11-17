// WebKitGTK no reproduce <video>/<audio> servidos por el protocolo asset:// de Tauri
// (los codecs están: desde un blob sí reproduce). Se cargan como blob una vez y se cachean,
// porque la vista previa se re-renderiza en cada tecla.

const cache = new Map<string, Promise<string>>();

function blobUrl(src: string): Promise<string> {
  let p = cache.get(src);
  if (!p) {
    p = fetch(src)
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.blob();
      })
      .then((b) => URL.createObjectURL(b));
    p.catch(() => cache.delete(src));
    cache.set(src, p);
  }
  return p;
}

/** Reemplaza los src asset:// de los videos/audios dentro de `root` por blobs reproducibles. */
export function hydrateMedia(root: HTMLElement | null) {
  if (!root) return;
  for (const el of root.querySelectorAll<HTMLMediaElement | HTMLSourceElement>("video[src], audio[src], source[src]")) {
    const src = el.getAttribute("src") ?? "";
    if (!/^(asset:|https?:\/\/asset\.localhost)/.test(src)) continue;
    blobUrl(src)
      .then((url) => {
        if (el.getAttribute("src") !== src) return;
        el.setAttribute("src", url);
        const media = el instanceof HTMLSourceElement ? el.parentElement : el;
        if (media instanceof HTMLMediaElement) media.load();
      })
      .catch(console.error);
  }
}
