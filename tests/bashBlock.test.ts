// Ctrl+Shift+B: lo seleccionado va dentro de un bloque ```bash, exacto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { bashBlock } from "../src/lib/bashBlock";

/** Aplica Ctrl+Shift+B con la selección marcada entre [ y ] (o el cursor en |). Devuelve el texto con | en el cursor. */
function run(marked: string): string {
  const cursor = marked.indexOf("|");
  const from = cursor >= 0 ? cursor : marked.indexOf("[");
  const doc = cursor >= 0 ? marked.replace("|", "") : marked.replace("[", "").replace("]", "");
  const to = cursor >= 0 ? cursor : marked.indexOf("]") - 1;
  const state = EditorState.create({ doc, selection: EditorSelection.single(from, to) });
  const tr = state.update(bashBlock(state));
  const text = tr.state.doc.toString();
  const at = tr.state.selection.main.head;
  return text.slice(0, at) + "|" + text.slice(at);
}

const F = "```";

test("cursor en línea vacía: bloque ahí", () => {
  assert.equal(run("a\n|\nb"), `a\n${F}bash\n|\n${F}\nb`);
});

test("cursor en línea con texto: bloque abajo", () => {
  assert.equal(run("ls -la|"), `ls -la\n${F}bash\n|\n${F}`);
});

test("palabras a mitad de línea: solo eso va al bloque, el resto queda en sus líneas", () => {
  assert.equal(run("Corré [sudo dnf upgrade] y reiniciá"), `Corré\n${F}bash\nsudo dnf upgrade|\n${F}\ny reiniciá`);
});

test("selección hasta el final de la línea", () => {
  assert.equal(run("Para listar: [ls -la /var/log]"), `Para listar:\n${F}bash\nls -la /var/log|\n${F}`);
});

test("selección desde el principio de la línea", () => {
  assert.equal(run("[systemctl status sshd] (ver logs)"), `${F}bash\nsystemctl status sshd|\n${F}\n(ver logs)`);
});

test("línea entera", () => {
  assert.equal(run("intro\n[df -h]\nfin"), `intro\n${F}bash\ndf -h|\n${F}\nfin`);
});

test("varias líneas enteras, la selección termina al principio de la siguiente", () => {
  assert.equal(run("[cd /etc\nls\n]fin"), `${F}bash\ncd /etc\nls|\n${F}\nfin`);
});

test("varias líneas, empieza y termina a mitad de línea", () => {
  assert.equal(run("Paso 1: [cd /etc\nls] y listo"), `Paso 1:\n${F}bash\ncd /etc\nls|\n${F}\ny listo`);
});

test("respeta la sangría de un ítem de lista", () => {
  assert.equal(run("- paso\n    [journalctl -xe]\n"), `- paso\n    ${F}bash\n    journalctl -xe|\n    ${F}\n`);
});

test("sangría + selección parcial: el comando queda alineado con la sangría", () => {
  assert.equal(run("    ver: [uptime]"), `    ver:\n    ${F}bash\n    uptime|\n    ${F}`);
});
