---
title: 'Kubernetes: liveness vs readiness'
created: '2026-02-08T12:00:00.000Z'
modified: '2026-08-14T09:20:00.000Z'
tags: [Kubernetes]
---

# Kubernetes: liveness vs readiness

- **readiness** fails → the pod leaves the Service, nothing restarts.
- **liveness** fails → the kubelet restarts the container.

```yaml
readinessProbe:
  httpGet: { path: /ready, port: 8080 }
  periodSeconds: 5
livenessProbe:
  httpGet: { path: /healthz, port: 8080 }
  initialDelaySeconds: 30
```
