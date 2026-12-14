// Renombrar y borrar carpetas (tags): planes de cambio, lista de folders.json y orden manual.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyLocally,
  cleanPath,
  deleteOrder,
  folderListWithout,
  foldPath,
  planDeleteFolder,
  planRenameFolder,
  renamedFolderList,
  renameOrder,
} from "../src/lib/bulk";
import type { NoteMeta } from "../src/lib/types";

const note = (id: string, tags: string[], extra: Partial<NoteMeta> = {}): NoteMeta => ({
  id,
  title: id.replace(/\.md$/, ""),
  created: "2026-01-01T00:00:00Z",
  modified: "2026-01-02T00:00:00Z",
  tags,
  attachments: [],
  favorited: false,
  pinned: false,
  deleted: false,
  metadataError: false,
  mtime: 0,
  ...extra,
});

test("cleanPath y foldPath", () => {
  assert.equal(cleanPath(" Linux / SSH/ "), "Linux/SSH");
  assert.equal(cleanPath(" / "), "");
  assert.equal(foldPath("Configuración/OpenSSH"), foldPath("configuracion/openssh"));
});

test("renombrar: la carpeta y sus subcarpetas, sin tocar las demás ni las parecidas", () => {
  const all = [
    note("a.md", ["SSSH", "Linux"]),
    note("b.md", ["SSSH/Keys"]),
    note("c.md", ["SSSHD"]), // otra carpeta que empieza igual: no cambia
    note("d.md", ["Linux"]),
  ];
  const plan = planRenameFolder(all, "SSSH", "OpenSSH");
  assert.deepEqual(plan.apply, [
    { id: "a.md", folders: ["OpenSSH", "Linux"] },
    { id: "b.md", folders: ["OpenSSH/Keys"] },
  ]);
  assert.deepEqual(plan.undo, [
    { id: "a.md", folders: ["SSSH", "Linux"] },
    { id: "b.md", folders: ["SSSH/Keys"] },
  ]);
  // Deshacer deja todo como estaba.
  const back = applyLocally(applyLocally(all, plan.apply), plan.undo);
  assert.deepEqual(back.map((n) => n.tags), all.map((n) => n.tags));
});

test("unir con una carpeta que ya existe: sin repetidas", () => {
  const all = [note("a.md", ["SSSH", "openssh"]), note("b.md", ["openssh"])];
  const plan = planRenameFolder(all, "SSSH", "openssh");
  assert.deepEqual(plan.apply, [{ id: "a.md", folders: ["openssh"] }]);
});

test("las fechas no son parte del plan (el backend no toca modified:)", () => {
  const plan = planRenameFolder([note("a.md", ["X"])], "X", "Y");
  assert.deepEqual(Object.keys(plan.apply[0]).sort(), ["folders", "id"]);
});

test("notas con front matter roto se saltean y se avisan", () => {
  const plan = planRenameFolder([note("a.md", ["X"], { metadataError: true }), note("b.md", ["X"])], "X", "Y");
  assert.deepEqual(plan.apply, [{ id: "b.md", folders: ["Y"] }]);
  assert.deepEqual(plan.skipped, ["a"]);
});

test("las de la papelera también se renombran (si vuelven, vuelven a la carpeta nueva)", () => {
  const plan = planRenameFolder([note("a.md", ["X"], { deleted: true })], "X", "Y");
  assert.deepEqual(plan.apply, [{ id: "a.md", folders: ["Y"] }]);
});

test("borrar: las notas solo pierden esa carpeta y sus subcarpetas", () => {
  const all = [note("a.md", ["Old", "Linux"]), note("b.md", ["Old/Sub"]), note("c.md", ["Older"])];
  const plan = planDeleteFolder(all, "Old");
  assert.deepEqual(plan.apply, [
    { id: "a.md", folders: ["Linux"] },
    { id: "b.md", folders: [] },
  ]);
  assert.equal(plan.apply.some((c) => c.deleted !== undefined), false, "nunca manda notas a la papelera");
  const back = applyLocally(applyLocally(all, plan.apply), plan.undo);
  assert.deepEqual(back.map((n) => n.tags), all.map((n) => n.tags));
});

test("folders.json: renombrar y borrar", () => {
  assert.deepEqual(renamedFolderList(["SSSH", "SSSH/Keys", "Linux"], "SSSH", "OpenSSH"), ["Linux", "OpenSSH", "OpenSSH/Keys"]);
  assert.deepEqual(renamedFolderList(["SSSH", "openssh"], "SSSH", "openssh"), ["openssh"]);
  assert.deepEqual(folderListWithout(["SSSH", "SSSH/Keys", "SSSHD"], "SSSH"), ["SSSHD"]);
});

test("orden manual: acompaña al renombrado y Undo lo deja igual", () => {
  const lists = {
    "tag:SSSH": { active: true, ids: ["b.md", "a.md"] },
    "tag:SSSH/**": { active: false, ids: ["a.md"] },
    "tag:SSSHD": { active: true, ids: ["z.md"] },
    all: { active: true, ids: ["a.md"] },
  };
  const { apply, undo } = renameOrder(lists, "SSSH", "OpenSSH");
  assert.deepEqual(apply, [
    { key: "tag:SSSH", value: null },
    { key: "tag:SSSH/**", value: null },
    { key: "tag:OpenSSH", value: { active: true, ids: ["b.md", "a.md"] } },
    { key: "tag:OpenSSH/**", value: { active: false, ids: ["a.md"] } },
  ]);
  assert.deepEqual(undo, [
    { key: "tag:SSSH", value: lists["tag:SSSH"] },
    { key: "tag:SSSH/**", value: lists["tag:SSSH/**"] },
    { key: "tag:OpenSSH", value: null },
    { key: "tag:OpenSSH/**", value: null },
  ]);
});

test("orden manual al unir: queda el de destino y se suman al final las otras", () => {
  const lists = {
    "tag:SSSH": { active: true, ids: ["b.md", "x.md"] },
    "tag:openssh": { active: false, ids: ["x.md", "y.md"] },
  };
  const { apply, undo } = renameOrder(lists, "SSSH", "openssh");
  assert.deepEqual(apply[1], { key: "tag:openssh", value: { active: true, ids: ["x.md", "y.md", "b.md"] } });
  assert.deepEqual(undo[1], { key: "tag:openssh", value: lists["tag:openssh"] });
});

test("orden manual al borrar", () => {
  const lists = { "tag:Old": { active: true, ids: ["a.md"] }, "tag:Older": { active: true, ids: ["b.md"] } };
  assert.deepEqual(deleteOrder(lists, "Old"), {
    apply: [{ key: "tag:Old", value: null }],
    undo: [{ key: "tag:Old", value: lists["tag:Old"] }],
  });
});
