// GIF del README: arrastrar un archivo, pegar una captura y redimensionar con el mouse.
// Cada cuadro es una captura real de la app (WebDriver); encima se dibujan el puntero,
// el archivo que se arrastra y los títulos. El "soltar" usa los mismos eventos de Tauri
// que el escritorio (tauri://drag-*), con rutas reales: la importación es la de verdad.
//
// Lo llama scripts/screenshots.sh con la sesión abierta (WD_DIR) sobre una copia de
// fixtures/demo. Uso: node scripts/demo-gif.mjs <salida.gif>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = process.argv[2];
if (!OUT) {
  console.error("uso: node scripts/demo-gif.mjs <salida.gif>");
  process.exit(2);
}
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MEDIA = join(ROOT, "fixtures/demo-media");
const DIR = process.env.WD_DIR ?? join(tmpdir(), "warnotes-wd");
const SID = readFileSync(`${DIR}/wd-session`, "utf8").trim();
const BASE = "http://127.0.0.1:4444";
const ELEM = "element-6066-11e4-a52e-4f735466cecf";
const TMP = mkdtempSync(join(tmpdir(), "warnotes-gif-"));
const FONT = execFileSync("fc-match", ["-f", "%{file}", "monospace:bold"]).toString();
const NOTE = "Postmortem: DNS outage";

async function wd(method, path, body) {
  const res = await fetch(`${BASE}/session/${SID}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json.value;
}
const js = (script, ...args) => wd("POST", "/execute/sync", { script, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const magick = (...args) => execFileSync("magick", args);
const pointer = (actions) =>
  wd("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions }] });
const keys = async (...codes) => {
  const actions = [...codes.map((k) => ({ type: "keyDown", value: k })), ...[...codes].reverse().map((k) => ({ type: "keyUp", value: k }))];
  await wd("POST", "/actions", { actions: [{ type: "key", id: "kb", actions }] });
  await wd("DELETE", "/actions");
};
const click = async (css) => {
  const el = await wd("POST", "/element", { using: "css selector", value: css });
  await wd("POST", `/element/${el[ELEM]}/click`, {});
};

let n = 0;
async function shot() {
  const file = join(TMP, `s${String(++n).padStart(3, "0")}.png`);
  writeFileSync(file, Buffer.from(await wd("GET", "/screenshot"), "base64"));
  return file;
}

// ---- dibujos ----
const CURSOR = join(TMP, "cursor.png");
magick("-size", "28x40", "xc:none", "-fill", "white", "-stroke", "black", "-strokewidth", "1.6",
  "-draw", "polygon 2,2 2,31 9,24 14,35 19,33 14,22 24,22", CURSOR);
const GHOST = join(TMP, "ghost.png");
magick(join(MEDIA, "cpu-web-01.png"), "-resize", "170x", "-bordercolor", "#d9a21b", "-border", "1",
  "(", "-size", "172x24", "xc:#15181a", "-fill", "#c4cacf", "-font", FONT, "-pointsize", "12",
  "-gravity", "center", "-annotate", "+0+0", "cpu-web-01.png", ")", "-gravity", "center", "-append",
  "-alpha", "set", "-channel", "A", "-evaluate", "multiply", "0.82", "+channel", GHOST);

let dpr = 1;
const frames = [];
/** Compone un cuadro: captura + archivo arrastrado + puntero + tecla + título. */
function frame(base, ms, { at, ghost, keycap, box, caption }) {
  const file = join(TMP, `f${String(frames.length + 1).padStart(3, "0")}.png`);
  const args = [base];
  if (ghost && at) args.push(GHOST, "-geometry", `+${Math.round(at.x * dpr + 14)}+${Math.round(at.y * dpr + 18)}`, "-composite");
  if (box) {
    args.push("-fill", "none", "-stroke", "#d9a21b", "-strokewidth", "3",
      "-draw", `rectangle ${box.x * dpr - 4},${box.y * dpr - 3} ${(box.x + box.w) * dpr + 4},${(box.y + box.h) * dpr + 3}`);
  }
  if (at) args.push(CURSOR, "-geometry", `+${Math.round(at.x * dpr - 2)}+${Math.round(at.y * dpr - 2)}`, "-composite");
  if (keycap) {
    const [w, h] = magick("identify", "-format", "%w %h", base).toString().split(" ").map(Number);
    const x = w / 2;
    const y = h - 90;
    args.push("-fill", "#15181a", "-stroke", "#d9a21b", "-strokewidth", "2",
      "-draw", `roundrectangle ${x - 110},${y - 32} ${x + 110},${y + 32} 6,6`,
      "-stroke", "none", "-fill", "#d9a21b", "-font", FONT, "-pointsize", "30",
      "-gravity", "north", "-annotate", `+0+${y - 19}`, "CTRL + V", "-gravity", "northwest");
  }
  args.push("-gravity", "north", "-background", "#0d1014", "-splice", "0x52",
    "-fill", "#d9a21b", "-font", FONT, "-pointsize", "22", "-annotate", "+0+14", caption, file);
  magick(...args);
  frames.push({ file, ms });
}

const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const emit = (event, payload) => js("return window.__TAURI_INTERNALS__.invoke('plugin:event|emit', arguments[0])", { event, payload });
const scrollPreviewToEnd = () =>
  js("document.querySelectorAll('.note-body .pane').forEach(p => p.scrollTop = p.scrollHeight); return 1");

try {
  dpr = await js("return window.devicePixelRatio || 1");
  await wd("POST", "/window/rect", { width: 1280, height: 780 });
  await js(`const r=[...document.querySelectorAll('.note-row')].find(e=>e.textContent.includes(${JSON.stringify(NOTE)})); r.click(); return 1`);
  await sleep(600);
  // Focus Mode (Ctrl+Alt+F): solo la nota.
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, altKey: true, code: 'KeyF', key: 'f' })); return 1");
  await sleep(300);
  await click('button[title^="Edit"]');
  await sleep(400);
  await click('button[title^="Split View"]');
  await sleep(400);
  await js("document.querySelector('.cm-content').focus(); return 1");
  await keys("", ""); // Ctrl+End: cursor al final de la nota
  await sleep(300);
  await scrollPreviewToEnd();
  await sleep(300);

  // ---- 1. Arrastrar un archivo ----
  const cap1 = "1/3   DRAG A FILE ONTO THE NOTE";
  const size = await js("return [innerWidth, innerHeight]");
  const drop = { x: size[0] * 0.72, y: size[1] * 0.5 };
  const start = { x: size[0] - 40, y: size[1] - 30 };
  const base1 = await shot();
  for (let i = 0; i <= 9; i++) frame(base1, i === 0 ? 600 : 70, { at: lerp(start, drop, i / 9), ghost: true, caption: cap1 });
  const phys = { x: drop.x * dpr, y: drop.y * dpr };
  const file = join(MEDIA, "cpu-web-01.png");
  await emit("tauri://drag-enter", { paths: [file], position: phys });
  await emit("tauri://drag-over", { position: phys });
  await sleep(350);
  frame(await shot(), 800, { at: drop, ghost: true, caption: cap1 });
  await emit("tauri://drag-drop", { paths: [file], position: phys });
  await sleep(1300);
  await scrollPreviewToEnd();
  await sleep(300);
  const base3 = await shot();
  frame(base3, 1700, { at: drop, caption: cap1 });

  // ---- 2. Pegar una captura ----
  const cap2 = "2/3   PASTE A SCREENSHOT";
  frame(base3, 900, { keycap: true, caption: cap2 });
  const png = readFileSync(join(MEDIA, "terminal-dig.png")).toString("base64");
  await js(`const b=Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0)); const dt=new DataTransfer();
    dt.items.add(new File([b],"image.png",{type:"image/png"}));
    const v=document.querySelector('.cm-content'); v.focus();
    v.dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true})); return 1`, png);
  await sleep(1300);
  await scrollPreviewToEnd();
  await sleep(300);
  const base4 = await shot();
  frame(base4, 500, { keycap: true, caption: cap2 });
  frame(base4, 1500, { caption: cap2 });

  // ---- 3. Redimensionar con el mouse ----
  const cap3 = "3/3   RESIZE  ›  DRAG A CORNER  ›  APPLY  ·  NO HTML BY HAND";
  const imgCss = '.preview img[src*="cpu-web-01"]';
  const rectOf = (css) => js(`const r=document.querySelector(arguments[0]).getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2}`, css);
  await js(`document.querySelector(arguments[0]).scrollIntoView({block:'center'}); return 1`, imgCss);
  await sleep(300);
  // Pasar el mouse por la imagen muestra el botón Resize (un clic en la imagen no hace nada).
  const imgC = await rectOf(imgCss);
  await pointer([{ type: "pointerMove", duration: 0, x: Math.round(imgC.x), y: Math.round(imgC.y) }]);
  await sleep(350);
  const btn = await rectOf(".img-tool");
  const baseHover = await shot();
  for (let i = 0; i <= 5; i++) frame(baseHover, i === 0 ? 700 : 60, { at: lerp(imgC, btn, i / 5), caption: cap3 });
  frame(baseHover, 400, { at: btn, caption: cap3 });
  await click(".img-tool");
  await sleep(400);
  let h = await rectOf(".img-resizer .handle.se");
  const base5 = await shot();
  for (let i = 0; i <= 5; i++) frame(base5, i === 0 ? 500 : 60, { at: lerp(btn, h, i / 5), caption: cap3 });
  frame(base5, 300, { at: h, caption: cap3 });
  await pointer([
    { type: "pointerMove", duration: 0, x: Math.round(h.x), y: Math.round(h.y) },
    { type: "pointerDown", button: 0 },
  ]);
  for (let i = 0; i < 8; i++) {
    await pointer([{ type: "pointerMove", duration: 30, origin: "pointer", x: -26, y: 0 }]);
    await sleep(60);
    h = await rectOf(".img-resizer .handle.se");
    frame(await shot(), 90, { at: h, caption: cap3 });
  }
  await pointer([{ type: "pointerUp", button: 0 }]);
  await wd("DELETE", "/actions");
  await sleep(300);
  // Nada cambia en la nota hasta Apply.
  const ap = await rectOf(".img-size .apply");
  const base7 = await shot();
  for (let i = 0; i <= 4; i++) frame(base7, i === 0 ? 500 : 60, { at: lerp(h, ap, i / 4), caption: cap3 });
  frame(base7, 400, { at: ap, caption: cap3 });
  await click(".img-size .apply");
  await sleep(1000);
  // El editor muestra el <img … width> que escribió la app.
  const line = await js(`const l=[...document.querySelectorAll('.cm-line')].find(e=>e.textContent.includes('<img') && e.textContent.includes('cpu-web-01'));
    if(!l) return null; l.scrollIntoView({block:'center'}); const r=l.getBoundingClientRect(); return {x:r.x, y:r.y, w:Math.min(r.width, l.parentElement.getBoundingClientRect().width), h:r.height}`);
  await js(`document.querySelector(arguments[0])?.scrollIntoView({block:'center'}); return 1`, imgCss);
  await sleep(300);
  const box = await js(`const l=[...document.querySelectorAll('.cm-line')].find(e=>e.textContent.includes('<img') && e.textContent.includes('cpu-web-01'));
    if(!l) return null; const r=l.getBoundingClientRect(); return {x:r.x, y:r.y, w:Math.min(r.width, 600), h:r.height}`);
  const base6 = await shot();
  frame(base6, 600, { at: ap, caption: cap3 });
  frame(base6, 3200, { box: box ?? line ?? undefined, caption: cap3 });
  await click("button[title^=\"Save and close\"]").catch(() => {});

  // ---- GIF ----
  const list = frames.map((f) => `file '${f.file}'\nduration ${(f.ms / 1000).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1).file}'\n`;
  writeFileSync(join(TMP, "list.txt"), list);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(TMP, "list.txt"),
    "-vf", "fps=15,scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle",
    "-loop", "0", OUT]);
  console.log(`${OUT}: ${frames.length} cuadros`);
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
