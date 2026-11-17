---
title: 'Network triage cheat sheet'
created: '2026-01-05T08:00:00.000Z'
modified: '2026-11-02T10:10:00.000Z'
tags: [Networking]
---

# Network triage cheat sheet

```bash
ip -br a                       # addresses at a glance
ss -tulpn                      # who listens where
dig +short app.example.com @192.0.2.53
mtr -rwc 50 192.0.2.1          # loss per hop
sudo tcpdump -ni any port 443 -c 20
```
