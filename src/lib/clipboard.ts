/**
 * Texto al portapapeles. La API async del navegador pide un contexto seguro y algunos webviews
 * no la dan; si falta o falla, el camino viejo (un textarea oculto + execCommand), que anda
 * siempre que venga de un clic. Devuelve si se pudo.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* sigue con el camino viejo */
  }
  const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  prev?.focus();
  return ok;
}
