---
title: 'LVM: ampliar un disco'
created: '2025-05-01T10:00:00.000Z'
modified: '2025-05-01T10:00:00.000Z'
tags: [KodeKloud/Linux Storage]
---

# LVM: ampliar un disco

Pasos para **extender** un volumen lógico sin reiniciar. Ver también [Subconsultas](@note/Subconsultas.md).

## 1. Revisar el estado

```bash
# Discos, particiones y LVM
lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINT
sudo pvs && sudo vgs && sudo lvs
for d in /dev/sd{a..c}; do echo "$d: $(sudo blkid -s TYPE -o value "$d" 2>/dev/null || echo sin-fs)"; done  # línea larga: tiene que bajar de renglón en PDF/Docs
```

## 2. Extender

1. Agregar el disco nuevo a la VM
2. Crear el PV:
   - `sudo pvcreate /dev/sdc`
   - verificar con `pvs`
3. Extender el VG y el LV:

```bash
sudo vgextend vg_data /dev/sdc
sudo lvextend -r -L +20G /dev/vg_data/lv_app
```

| Comando | Para qué |
|---|---|
| `pvs` | volúmenes físicos |
| `lvs` | volúmenes lógicos |

- [x] Backup antes de tocar
- [ ] Avisar al equipo

> Ojo: `-r` redimensiona el filesystem en el mismo paso.
