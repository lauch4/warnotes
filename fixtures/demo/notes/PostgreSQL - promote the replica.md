---
title: 'PostgreSQL: promote the replica'
created: '2026-04-11T10:00:00.000Z'
modified: '2026-09-03T11:12:00.000Z'
tags: [Runbooks/Database]
---

# PostgreSQL: promote the replica

Use only when the primary is confirmed down (not just slow).

```bash
sudo -u postgres psql -c "select pg_is_in_recovery();"   # must be 't' on the replica
sudo -u postgres pg_ctl promote -D /var/lib/pgsql/16/data
```

Then point `db.example.com` to `198.51.100.21` and restart the app pool.
