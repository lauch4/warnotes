#!/usr/bin/env python3
"""Genera fixtures/demo: workspace de demostración en inglés (capturas del README).

Notas sintéticas de sysadmin. Hosts e IPs son de ejemplo (example.com,
192.0.2.0/24 y 198.51.100.0/24 son rangos reservados para documentación).
Uso: python3 -I scripts/gen_demo.py   (borra y regenera fixtures/demo)
"""

import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures" / "demo"


def note(title, created, modified, tags, body, attachments=(), **flags):
    lines = ["---", f"title: '{title}'", f"created: '{created}'", f"modified: '{modified}'"]
    lines.append("tags: [" + ", ".join(tags) + "]")
    if attachments:
        lines.append("attachments: [" + ", ".join(attachments) + "]")
    for k, v in flags.items():
        if v:
            lines.append(f"{k}: true")
    lines.append("---")
    text = "\n".join(lines) + "\n\n" + f"# {title}\n\n" + body.strip() + "\n"
    (OUT / "notes" / f"{title.replace(':', ' -').replace('/', '-')}.md").write_text(text, encoding="utf-8")


NOTES = [
    dict(
        title="Runbook: nginx 502 after deploy",
        created="2026-03-02T09:14:00.000Z", modified="2026-11-12T03:41:00.000Z",
        tags=["Runbooks/Web"], pinned=True, favorited=True, attachments=["web-tier.png"],
        body="""
> **Severity:** SEV-2 · **Owner:** on-call SRE · **Last tested:** 2026-11-12

Symptom: `app.example.com` answers **502 Bad Gateway** right after a release.
Usually the upstream pool is restarting or a socket path changed.

<img src="@attachment/web-tier.png" alt="Web tier" width="520">

## 1. Confirm the blast radius

```bash
curl -sk -o /dev/null -w '%{http_code}\\n' https://app.example.com/healthz
for h in web-01 web-02; do ssh -o ConnectTimeout=5 "$h" 'systemctl is-active app nginx'; done
```

## 2. Check the upstream

```bash
sudo journalctl -u nginx --since '15 min ago' | grep -E 'upstream|connect\\(\\)'
ss -ltnp | grep -E ':8080|:443'
```

## 3. Roll back if the pool doesn't recover in 5 minutes

- [x] Freeze the pipeline
- [x] `./deploy.sh --rollback --to previous`
- [ ] Post in the incident channel with the timeline
- [ ] Open a postmortem from the template

> Never restart both web nodes at the same time: drain one in the load balancer first.
""",
    ),
    dict(
        title="LVM: extend a logical volume online",
        created="2026-01-20T14:02:00.000Z", modified="2026-10-28T18:30:00.000Z",
        tags=["Linux/Storage"], favorited=True,
        body="""
Grow `/var` without downtime after attaching a new disk.

```bash
lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINT
sudo pvcreate /dev/sdb
sudo vgextend vg_data /dev/sdb
sudo lvextend -r -L +50G /dev/vg_data/lv_var   # -r grows the filesystem too
df -h /var
```

| Filesystem | Grow online | Shrink |
|---|---|---|
| XFS | yes | **no** |
| ext4 | yes | offline only |
""",
    ),
    dict(
        title="PostgreSQL: promote the replica",
        created="2026-04-11T10:00:00.000Z", modified="2026-09-03T11:12:00.000Z",
        tags=["Runbooks/Database"],
        body="""
Use only when the primary is confirmed down (not just slow).

```bash
sudo -u postgres psql -c "select pg_is_in_recovery();"   # must be 't' on the replica
sudo -u postgres pg_ctl promote -D /var/lib/pgsql/16/data
```

Then point `db.example.com` to `198.51.100.21` and restart the app pool.
""",
    ),
    dict(
        title="Postmortem: DNS outage",
        created="2026-06-18T22:40:00.000Z", modified="2026-06-20T16:05:00.000Z",
        tags=["Incidents/2026"],
        body="""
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
""",
    ),
    dict(
        title="Kubernetes: liveness vs readiness",
        created="2026-02-08T12:00:00.000Z", modified="2026-08-14T09:20:00.000Z",
        tags=["Kubernetes"],
        body="""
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
""",
    ),
    dict(
        title="Network triage cheat sheet",
        created="2026-01-05T08:00:00.000Z", modified="2026-11-02T10:10:00.000Z",
        tags=["Networking"],
        body="""
```bash
ip -br a                       # addresses at a glance
ss -tulpn                      # who listens where
dig +short app.example.com @192.0.2.53
mtr -rwc 50 192.0.2.1          # loss per hop
sudo tcpdump -ni any port 443 -c 20
```
""",
    ),
    dict(
        title="systemd timers instead of cron",
        created="2026-05-01T09:30:00.000Z", modified="2026-05-02T09:30:00.000Z",
        tags=["Linux/systemd"],
        body="""
Logs in the journal, missed runs with `Persistent=true`, and `systemctl list-timers`.

```ini
[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true
```
""",
    ),
    dict(
        title="Template: change request",
        created="2026-01-02T10:00:00.000Z", modified="2026-01-02T10:00:00.000Z",
        tags=["Templates"],
        body="""
- **What changes:**
- **Blast radius:**
- **Rollback (one line):**
- **Window:**
- **Tested on:**
""",
    ),
    dict(
        title="Homelab: backup plan",
        created="2026-07-12T19:00:00.000Z", modified="2026-11-15T21:30:00.000Z",
        tags=["Personal/Homelab"],
        body="""
3-2-1: three copies, two media, one off-site.

- [x] Nightly `restic` snapshots of the compose configs
- [x] Weekly copy to the external disk
- [ ] Test a full restore on a spare VM
""",
    ),
    dict(
        title="Rust ownership notes",
        created="2026-09-09T20:00:00.000Z", modified="2026-09-21T22:15:00.000Z",
        tags=["Personal/Learning"],
        body="""
- Every value has **one owner**; moving it invalidates the old binding.
- Borrow `&T` many times **or** `&mut T` once, never both.

```rust
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() > b.len() { a } else { b }
}
```
""",
    ),
]


def diagram(path: Path):
    """Diagrama simple del tier web (PNG, sin metadatos)."""
    font = subprocess.run(["fc-match", "-f", "%{file}", "monospace:bold"], capture_output=True, text=True).stdout
    draw = []

    def box(x, y, w, h, label):
        draw.extend(["-fill", "#1b1f24", "-stroke", "#d29922", "-strokewidth", "2",
                     "-draw", f"rectangle {x},{y} {x + w},{y + h}",
                     "-stroke", "none", "-fill", "#e6e6e6",
                     "-draw", f"text {x + 14},{y + h // 2 + 6} '{label}'"])

    def line(x1, y1, x2, y2):
        draw.extend(["-stroke", "#8b949e", "-strokewidth", "2", "-draw", f"line {x1},{y1} {x2},{y2}"])

    line(320, 70, 170, 140); line(320, 70, 470, 140)
    line(170, 190, 320, 260); line(470, 190, 320, 260)
    box(220, 20, 200, 50, "lb  :443")
    box(70, 140, 200, 50, "web-01  nginx")
    box(370, 140, 200, 50, "web-02  nginx")
    box(220, 260, 200, 50, "db-primary")
    subprocess.run(["magick", "-size", "640x340", "xc:#0d1014", "-font", font, "-pointsize", "16",
                    *draw, "-strip", str(path)], check=True)


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "notes").mkdir(parents=True)
    (OUT / "attachments").mkdir()
    for n in NOTES:
        note(**n)
    diagram(OUT / "attachments" / "web-tier.png")
    print(f"{len(NOTES)} notes -> {OUT}")


if __name__ == "__main__":
    main()
