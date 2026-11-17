---
title: 'systemd timers instead of cron'
created: '2026-05-01T09:30:00.000Z'
modified: '2026-05-02T09:30:00.000Z'
tags: [Linux/systemd]
---

# systemd timers instead of cron

Logs in the journal, missed runs with `Persistent=true`, and `systemctl list-timers`.

```ini
[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true
```
