// Cliente WebDriver mínimo para probar la app real vía tauri-driver (puerto 4444).
// Ver scripts/readme.txt. Capturas en $WD_DIR/shots (por defecto /tmp/warnotes-wd).
// Uso: node wd.mjs start | shot <nombre> | js '<código>' | click '<css>' | type '<css>' '<texto>'
//      | keys <combo...> (p. ej. ctrl+n, Escape, ArrowDown) | drag '<css>' dx dy | hold '<css>' dx dy | release
//      | size w h | stop
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = process.env.WD_DIR ?? join(tmpdir(), "warnotes-wd");
const SESSION = `${DIR}/wd-session`;
const SHOTS = `${DIR}/shots`;
const APP = process.env.WD_APP ?? fileURLToPath(new URL("../src-tauri/target/debug/warnotes", import.meta.url));
const BASE = "http://127.0.0.1:4444";
const ELEM = "element-6066-11e4-a52e-4f735466cecf";

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json).slice(0, 400)}`);
  return json.value;
}

const sid = () => readFileSync(SESSION, "utf8").trim();
const KEYS = { ctrl: "", shift: "", alt: "", Escape: "", Enter: "", ArrowDown: "", ArrowUp: "", ArrowLeft: "", ArrowRight: "", Backspace: "", Tab: "", Home: "", End: "", F1: "\uE031" };

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case "start": {
    const v = await call("POST", "/session", {
      capabilities: { alwaysMatch: { "tauri:options": { application: APP } } },
    });
    mkdirSync(DIR, { recursive: true });
    writeFileSync(SESSION, v.sessionId);
    console.log("session", v.sessionId);
    break;
  }
  case "shot": {
    mkdirSync(SHOTS, { recursive: true });
    const b64 = await call("GET", `/session/${sid()}/screenshot`);
    const out = `${SHOTS}/${args[0]}.png`;
    writeFileSync(out, Buffer.from(b64, "base64"));
    console.log(out);
    break;
  }
  case "js": {
    const v = await call("POST", `/session/${sid()}/execute/sync`, { script: args[0], args: [] });
    console.log(typeof v === "string" ? v : JSON.stringify(v, null, 1));
    break;
  }
  case "click": {
    const el = await call("POST", `/session/${sid()}/element`, { using: "css selector", value: args[0] });
    await call("POST", `/session/${sid()}/element/${el[ELEM]}/click`, {});
    console.log("clicked", args[0]);
    break;
  }
  case "type": {
    const el = await call("POST", `/session/${sid()}/element`, { using: "css selector", value: args[0] });
    await call("POST", `/session/${sid()}/element/${el[ELEM]}/value`, { text: args[1] });
    console.log("typed into", args[0]);
    break;
  }
  case "keys": {
    // Cada argumento es un combo: "ctrl+n", "Escape", "ArrowDown"…
    const actions = [];
    for (const combo of args) {
      const parts = combo.split("+").map((k) => KEYS[k] ?? k);
      for (const k of parts) actions.push({ type: "keyDown", value: k });
      for (const k of [...parts].reverse()) actions.push({ type: "keyUp", value: k });
    }
    await call("POST", `/session/${sid()}/actions`, { actions: [{ type: "key", id: "kb", actions }] });
    await call("DELETE", `/session/${sid()}/actions`);
    console.log("keys", args.join(" "));
    break;
  }
  case "size": {
    // size <ancho> <alto>: tamaño de la ventana (capturas reproducibles).
    await call("POST", `/session/${sid()}/window/rect`, { width: Number(args[0]), height: Number(args[1]) });
    console.log("size", args[0], args[1]);
    break;
  }
  case "drag": {
    // drag '<css>' dx dy: arrastra desde el centro del elemento (mouse real, no eventos sintéticos).
    const el = await call("POST", `/session/${sid()}/element`, { using: "css selector", value: args[0] });
    const origin = { [ELEM]: el[ELEM] };
    const [dx, dy] = [Number(args[1]), Number(args[2])];
    const steps = [1, 2, 3, 4].map((i) => ({ type: "pointerMove", duration: 40, origin: "pointer", x: Math.round(dx / 4), y: Math.round(dy / 4) }));
    await call("POST", `/session/${sid()}/actions`, {
      actions: [{
        type: "pointer", id: "mouse", parameters: { pointerType: "mouse" },
        actions: [{ type: "pointerMove", duration: 0, origin, x: 0, y: 0 }, { type: "pointerDown", button: 0 }, ...steps, { type: "pointerUp", button: 0 }],
      }],
    });
    await call("DELETE", `/session/${sid()}/actions`);
    console.log("dragged", args[0], dx, dy);
    break;
  }
  case "hold": {
    // hold '<css>' dx dy: como drag pero sin soltar (para sacar captura en medio); después "release".
    const el = await call("POST", `/session/${sid()}/element`, { using: "css selector", value: args[0] });
    const origin = { [ELEM]: el[ELEM] };
    const [dx, dy] = [Number(args[1]), Number(args[2])];
    const steps = [1, 2, 3, 4, 5, 6].map(() => ({ type: "pointerMove", duration: 60, origin: "pointer", x: Math.round(dx / 6), y: Math.round(dy / 6) }));
    await call("POST", `/session/${sid()}/actions`, {
      actions: [{
        type: "pointer", id: "mouse", parameters: { pointerType: "mouse" },
        actions: [{ type: "pointerMove", duration: 0, origin, x: 0, y: 0 }, { type: "pointerDown", button: 0 }, ...steps],
      }],
    });
    console.log("holding", args[0], dx, dy);
    break;
  }
  case "release": {
    // release [ctrl]: suelta el mouse de un "hold" (con Ctrl apretado si se pide).
    const keys = args[0] === "ctrl" ? [{ type: "key", id: "kbd", actions: [{ type: "keyDown", value: KEYS.ctrl }, { type: "pause", duration: 0 }, { type: "keyUp", value: KEYS.ctrl }] }] : [];
    await call("POST", `/session/${sid()}/actions`, {
      actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [{ type: "pointerUp", button: 0 }] }, ...keys],
    });
    await call("DELETE", `/session/${sid()}/actions`);
    console.log("released");
    break;
  }
  case "stop": {
    if (existsSync(SESSION)) await call("DELETE", `/session/${sid()}`).catch((e) => console.log(String(e)));
    console.log("stopped");
    break;
  }
  default:
    console.log("usage: start|shot|js|click|type|keys|drag|hold|release|size|stop");
}
