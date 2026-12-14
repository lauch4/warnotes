Versión de uso diario:  scripts/install.sh      (--rollback, --list, --uninstall)
Desarrollo:             scripts/install.sh --dev-entry   (una vez; menú GNOME → WarNotes Dev)
                        scripts/dev-launch.sh            (si ya está abierta, no hace nada)

Fixtures (notas sintéticas; nunca notas reales):
  npm run fixtures ; python3 -I scripts/gen_demo.py

Tests de la lógica del frontend (tests/*.test.ts):  npm run test:lib
Tests del backend:                                  cd src-tauri && cargo test

Pruebas end-to-end (WebDriver), con npm run dev corriendo:
  ~/.cargo/bin/tauri-driver --port 4444 &
  node scripts/wd.mjs start | shot nombre | stop
  scripts/screenshots.sh                # capturas y GIF del README (docs/screenshots)

Tiempos del arranque (stderr): WARNOTES_TRACE=1 <binario>   (lectura, índice, UI, ventana, "painted")

Ojo: la app de prueba usa el identifier de dev: comparte localStorage con WarNotes Dev
(screenshots.sh lo restaura). En GNOME Wayland, xdotool/import no ven la ventana.
