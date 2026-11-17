Abrir la app (modo desarrollo): menú de GNOME → WarNotes, o:
  scripts/dev-launch.sh                 # si ya está abierta, no hace nada; log en ~/.local/state/warnotes/dev.log

Fixtures (notas sintéticas; nunca notas reales):
  npm run fixtures                      # regenera fixtures/work, personal y test

Pruebas end-to-end sobre la app real (WebDriver):
  cargo install tauri-driver --locked   # una vez
  npm run dev & ~/.cargo/bin/tauri-driver --port 4444 &
  node scripts/wd.mjs start             # abre la app (binario de src-tauri/target/debug)
  node scripts/wd.mjs shot nombre       # PNG en /tmp/warnotes-wd/shots
  node scripts/wd.mjs stop

Capturas del README (con npm run dev corriendo):
  scripts/screenshots.sh                # docs/screenshots, sobre fixtures/demo

Ojo: la app de prueba comparte localStorage (tema, anchos) con la de desarrollo.
En GNOME Wayland, xdotool/import no ven la ventana: usar WebDriver.
