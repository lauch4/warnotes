---
title: systemd timers
created: '2024-05-12T20:00:00.000Z'
modified: '2024-06-01T10:00:00.000Z'
tags: [Linux/systemd]
favorited: true
---

# systemd timers

Reemplazo de cron con logs en journald.

```ini
[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true
```

`systemctl list-timers` muestra el próximo disparo.
