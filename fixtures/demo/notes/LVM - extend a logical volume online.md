---
title: 'LVM: extend a logical volume online'
created: '2026-01-20T14:02:00.000Z'
modified: '2026-10-28T18:30:00.000Z'
tags: [Linux/Storage]
favorited: true
---

# LVM: extend a logical volume online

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
