---
title: 'Runbook: nginx 502 after deploy'
created: '2026-03-02T09:14:00.000Z'
modified: '2026-11-12T03:41:00.000Z'
tags: [Runbooks/Web]
attachments: [web-tier.png]
pinned: true
favorited: true
---

# Runbook: nginx 502 after deploy

> **Severity:** SEV-2 · **Owner:** on-call SRE · **Last tested:** 2026-11-12

Symptom: `app.example.com` answers **502 Bad Gateway** right after a release.
Usually the upstream pool is restarting or a socket path changed.

<img src="@attachment/web-tier.png" alt="Web tier" width="520">

## 1. Confirm the blast radius

```bash
curl -sk -o /dev/null -w '%{http_code}\n' https://app.example.com/healthz
for h in web-01 web-02; do ssh -o ConnectTimeout=5 "$h" 'systemctl is-active app nginx'; done
```

## 2. Check the upstream

```bash
sudo journalctl -u nginx --since '15 min ago' | grep -E 'upstream|connect\(\)'
ss -ltnp | grep -E ':8080|:443'
```

## 3. Roll back if the pool doesn't recover in 5 minutes

- [x] Freeze the pipeline
- [x] `./deploy.sh --rollback --to previous`
- [ ] Post in the incident channel with the timeline
- [ ] Open a postmortem from the template

> Never restart both web nodes at the same time: drain one in the load balancer first.
