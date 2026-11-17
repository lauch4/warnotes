---
title: 'Redes: diagnóstico rápido'
created: '2024-07-01T13:00:00.000Z'
modified: '2024-07-02T09:00:00.000Z'
tags: [Linux/redes]
---

# Redes: diagnóstico rápido

1. `ip -br a` — interfaces y direcciones.
2. `ss -ltnp` — puertos escuchando.
3. `dig +short ejemplo.test` — resolución DNS.
4. `mtr ejemplo.test` — ruta y pérdida de paquetes.
