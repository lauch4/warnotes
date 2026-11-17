---
title: 'Postmortem: DNS outage'
created: '2026-06-18T22:40:00.000Z'
modified: '2026-06-20T16:05:00.000Z'
tags: [Incidents/2026]
---

# Postmortem: DNS outage

**Impact:** 41 minutes without name resolution on the office LAN.

| Time | Event |
|---|---|
| 22:03 | Resolver container restarted by an image update |
| 22:05 | Clients start failing lookups |
| 22:31 | Rolled back to the pinned image tag |
| 22:44 | Resolution restored, caches warm |

**Action items**

- [x] Pin the resolver image by digest
- [ ] Second resolver on another host (`192.0.2.53`)
