// Corre los tests de la lógica pura del frontend (tests/*.test.ts) con node:test.
// Vite los empaqueta a un directorio temporal (resuelve imports .ts y dependencias); sin runner extra.
// Uso: npm run test:lib
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { build } from "vite";

const root = resolve(import.meta.dirname, "..");
const tests = readdirSync(join(root, "tests")).filter((f) => f.endsWith(".test.ts"));
if (tests.length === 0) {
  console.error("no tests in tests/");
  process.exit(1);
}
const out = mkdtempSync(join(tmpdir(), "warnotes-test-"));
try {
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    build: {
      outDir: out,
      emptyOutDir: true,
      ssr: true,
      target: "node22",
      minify: false,
      rollupOptions: {
        input: Object.fromEntries(tests.map((f) => [f.replace(/\.ts$/, ""), join(root, "tests", f)])),
        output: { format: "es", entryFileNames: "[name].mjs" },
      },
    },
    ssr: { noExternal: true },
  });
  const files = readdirSync(out).filter((f) => f.endsWith(".test.mjs")).map((f) => join(out, f));
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...files], { stdio: "inherit" });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(out, { recursive: true, force: true });
}
