---
title: Unidades de servicio
created: '2024-05-13T21:00:00.000Z'
modified: '2024-05-13T21:30:00.000Z'
tags: [Linux/systemd]
---

# Unidades de servicio

- `Restart=on-failure` reinicia solo si el proceso sale con error.
- `After=network-online.target` necesita además `Wants=network-online.target`.
