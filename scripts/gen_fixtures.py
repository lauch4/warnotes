#!/usr/bin/env python3
"""Genera notas SINTÉTICAS en formato Notable para desarrollo y tests.

Nunca apunta a notas reales: solo escribe dentro de warnotes/fixtures/.
Uso: python3 -I scripts/gen_fixtures.py [--dry-run]
"""

import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures"


YAML_SPECIAL = re.compile(r"[:#\[\]{},&*!|>'\"%@`]")


def ystr(s):
    """Escalar YAML: comillas simples solo si hace falta, como js-yaml."""
    needs = (
        YAML_SPECIAL.search(s)
        or s != s.strip()
        or s[:1] in "-?"
        or s.lower() in ("true", "false", "null", "yes", "no", "~", "")
    )
    return "'" + s.replace("'", "''") + "'" if needs else s


def fm(title, created, modified, tags=None, attachments=None, **flags):
    """Front matter con el mismo estilo que escribe Notable (js-yaml, flowLevel 1)."""
    lines = ["---", f"title: {ystr(title)}", f"created: '{created}'", f"modified: '{modified}'"]
    if tags:
        lines.append(f"tags: [{', '.join(ystr(t) for t in tags)}]")
    if attachments:
        lines.append(f"attachments: [{', '.join(ystr(a) for a in attachments)}]")
    for key in ("favorited", "pinned", "deleted"):
        if key in flags:
            lines.append(f"{key}: {'true' if flags[key] else 'false'}")
    lines.append("---")
    return "\n".join(lines) + "\n\n"


NOTES = [
    # (archivo, título, creada, modificada, tags, adjuntos, flags, cuerpo)
    ("Joins en SQL.md", "Joins en SQL", "2024-03-01T12:00:00.000Z", "2024-03-05T09:30:00.000Z",
     ["Notebooks/Cursos/SQL", "SQL/joins"], ["diagrama-joins.png"], {"pinned": True},
     """# Joins en SQL

![Diagrama de joins](@attachment/diagrama-joins.png)

- **INNER JOIN**: solo las filas que matchean en ambas tablas.
- **LEFT JOIN**: todas las filas de la izquierda, aunque no matcheen.
- **FULL OUTER JOIN**: todo de ambos lados.

```sql
SELECT e.nombre, d.nombre
FROM empleados e
INNER JOIN departamentos d ON d.id = e.departamento_id;
```
"""),
    ("Group by y having.md", "GROUP BY y HAVING", "2024-03-02T10:00:00.000Z", "2024-03-02T10:40:00.000Z",
     ["Notebooks/Cursos/SQL", "SQL/agregación"], None, {},
     """# GROUP BY y HAVING

`HAVING` filtra **después** de agrupar; `WHERE` filtra antes.

| Cláusula | Cuándo se aplica |
| --- | --- |
| WHERE | antes del GROUP BY |
| HAVING | después del GROUP BY |

```sql
SELECT departamento_id, COUNT(*) AS total
FROM empleados
GROUP BY departamento_id
HAVING COUNT(*) > 5;
```
"""),
    ("Subconsultas.md", "Subconsultas", "2024-03-04T15:20:00.000Z", "2024-03-04T16:00:00.000Z",
     ["Notebooks/Cursos/SQL"], None, {},
     """# Subconsultas

Una subconsulta correlacionada se ejecuta una vez por fila de la consulta externa.

```sql
SELECT nombre FROM empleados e
WHERE salario > (SELECT AVG(salario) FROM empleados WHERE departamento_id = e.departamento_id);
```

Ver también [Joins en SQL](@note/Joins en SQL.md).
"""),
    ("Funciones de ventana.md", "Funciones de ventana", "2024-03-06T11:00:00.000Z", "2024-04-01T08:15:00.000Z",
     ["Notebooks/Cursos/SQL", "SQL/avanzado"], None, {"favorited": True},
     """# Funciones de ventana

La función `ROW_NUMBER()` numera filas dentro de una partición.

```sql
SELECT nombre, salario,
       RANK() OVER (PARTITION BY departamento_id ORDER BY salario DESC) AS ranking
FROM empleados;
```

Diferencia entre `RANK` y `DENSE_RANK`: la primera deja huecos tras un empate.
"""),
    ("Índices.md", "Índices", "2024-03-08T09:00:00.000Z", "2024-03-08T09:45:00.000Z",
     ["Notebooks/Cursos/SQL", "SQL/performance"], None, {},
     """# Índices

Un índice B-tree acelera búsquedas por igualdad y rango.
No conviene indexar columnas con muy poca cardinalidad.

> Regla: medir con `EXPLAIN PLAN` antes y después.
"""),
    ("Java object insertion.md", "Java object insertion", "2023-11-10T18:00:00.000Z", "2023-11-10T18:30:00.000Z",
     ["Programación/Java"], None, {},
     """# Java object insertion

Insertar objetos en una `ArrayList` vs `LinkedList`: costo amortizado O(1) vs O(1) real.

(Nota trampa para la búsqueda: el fuzzy viejo de Notable la traía al buscar la palabra j-o-i-n, por letras sueltas en el título.)
"""),
    ("systemd timers.md", "systemd timers", "2024-05-12T20:00:00.000Z", "2024-06-01T10:00:00.000Z",
     ["Linux/systemd"], None, {"favorited": True},
     """# systemd timers

Reemplazo de cron con logs en journald.

```ini
[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true
```

`systemctl list-timers` muestra el próximo disparo.
"""),
    ("Unidades de servicio.md", "Unidades de servicio", "2024-05-13T21:00:00.000Z", "2024-05-13T21:30:00.000Z",
     ["Linux/systemd"], None, {},
     """# Unidades de servicio

- `Restart=on-failure` reinicia solo si el proceso sale con error.
- `After=network-online.target` necesita además `Wants=network-online.target`.
"""),
    ("Redes - diagnóstico.md", "Redes: diagnóstico rápido", "2024-07-01T13:00:00.000Z", "2024-07-02T09:00:00.000Z",
     ["Linux/redes"], None, {},
     """# Redes: diagnóstico rápido

1. `ip -br a` — interfaces y direcciones.
2. `ss -ltnp` — puertos escuchando.
3. `dig +short ejemplo.test` — resolución DNS.
4. `mtr ejemplo.test` — ruta y pérdida de paquetes.
"""),
    ("Docker compose tips.md", "Docker compose: tips", "2024-08-15T17:00:00.000Z", "2024-09-01T12:00:00.000Z",
     ["Contenedores/Docker"], None, {},
     """# Docker compose: tips

- `docker compose config` valida y muestra el archivo final.
- `restart: unless-stopped` para servicios de casa.
- Variables en `.env`, nunca credenciales en el compose.
"""),
    ("Kubernetes - probes.md", "Kubernetes: probes", "2024-09-20T10:00:00.000Z", "2024-09-21T10:00:00.000Z",
     ["Contenedores/Kubernetes"], None, {},
     """# Kubernetes: probes

- **liveness**: si falla, reinicia el contenedor.
- **readiness**: si falla, saca el pod del Service.
- **startup**: protege apps lentas al arrancar.
"""),
    ("Runbook reinicio de servicio.md", "Runbook: reinicio de servicio", "2025-01-10T08:00:00.000Z", "2025-02-03T11:00:00.000Z",
     ["Notebooks/Trabajo", "Runbooks"], None, {"pinned": True},
     """# Runbook: reinicio de servicio

- [x] Avisar en el canal del equipo
- [x] Verificar que no haya jobs corriendo
- [ ] `systemctl restart app-ejemplo`
- [ ] Revisar logs: `journalctl -u app-ejemplo -n 100`
"""),
    ("Checklist de despliegue.md", "Checklist de despliegue", "2025-01-15T08:00:00.000Z", "2025-01-15T09:00:00.000Z",
     ["Notebooks/Trabajo", "Runbooks"], ["checklist-ejemplo.txt"], {},
     """# Checklist de despliegue

Adjunto: [checklist-ejemplo.txt](@attachment/checklist-ejemplo.txt)

1. Backup de configuración.
2. Canary en un nodo.
3. Rollback documentado antes de empezar.
"""),
    ("Empanadas de carne.md", "Empanadas de carne", "2023-06-20T19:00:00.000Z", "2023-06-21T12:00:00.000Z",
     ["Recetas"], None, {"favorited": True},
     """# Empanadas de carne

- 500 g de carne cortada a cuchillo
- 2 cebollas, 1 morrón, comino, pimentón
- Huevo duro y aceitunas

Horno fuerte, 20 minutos. El repulgue es opcional, la paciencia no.
"""),
    ("Pizza casera.md", "Pizza casera", "2023-07-02T20:00:00.000Z", "2023-07-02T20:30:00.000Z",
     ["Recetas"], None, {},
     """# Pizza casera

Masa: 500 g de harina, 300 ml de agua, 10 g de sal, 5 g de levadura.
Fermentación en heladera 24 h. Horno al máximo, piedra precalentada.
"""),
    ("Libros para leer.md", "Libros para leer", "2023-01-05T10:00:00.000Z", "2024-12-30T22:00:00.000Z",
     ["Personal"], None, {},
     """# Libros para leer

- [ ] The Phoenix Project
- [x] Site Reliability Engineering
- [ ] Designing Data-Intensive Applications
"""),
    ("Ideas para el viaje.md", "Ideas para el viaje", "2024-10-01T14:00:00.000Z", "2024-10-03T14:00:00.000Z",
     ["Personal/Viajes"], None, {},
     """# Ideas para el viaje

- Ruta 40 en otoño.
- Llevar adaptador universal y batería externa.
- Revisar pronóstico en la montaña: cambia rápido.
"""),
    ("Fórmulas y diagramas.md", "Fórmulas y diagramas", "2024-04-10T10:00:00.000Z", "2024-04-10T10:30:00.000Z",
     ["Pruebas/render"], None, {},
     """# Fórmulas y diagramas

Inline: $E = mc^2$

$$
\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}
$$

```mermaid
graph LR
  A[Nota] --> B[Índice]
  B --> C[Resultados]
```
"""),
    ("Plantilla de reunión.md", "Plantilla de reunión", "2023-02-01T09:00:00.000Z", "2023-02-01T09:00:00.000Z",
     ["Templates"], None, {},
     """# Reunión: {{tema}}

**Fecha:** {{fecha}}
**Asistentes:**

## Decisiones

## Pendientes
- [ ]
"""),
    ("Nota suelta.md", "Nota suelta", "2024-11-11T11:11:00.000Z", "2024-11-11T11:12:00.000Z",
     None, None, {},
     """# Nota suelta

Una nota sin tags: tiene que aparecer en "Sin etiquetas".
"""),
    ("Borrador viejo.md", "Borrador viejo", "2023-03-03T03:03:00.000Z", "2023-03-04T03:03:00.000Z",
     ["Personal"], None, {"deleted": True},
     """# Borrador viejo

Esta nota está en la papelera: no debe aparecer en "Todas las notas".
"""),
    ("Receta fallida.md", "Receta fallida", "2023-08-08T08:00:00.000Z", "2023-08-08T08:30:00.000Z",
     ["Recetas"], None, {"deleted": True},
     """# Receta fallida

Pan sin levadura. No repetir.
"""),
    ("Tags profundos.md", "Tags profundos", "2024-02-02T12:00:00.000Z", "2024-02-02T12:00:00.000Z",
     ["Pruebas/a/b/c/d"], None, {},
     """# Tags profundos

Un tag anidado cuatro niveles: `Pruebas/a/b/c/d`.
"""),
    ("Acentos y eñes.md", "Acentos y eñes", "2024-06-06T06:06:00.000Z", "2024-06-06T06:30:00.000Z",
     ["Pruebas/búsqueda"], None, {},
     """# Acentos y eñes

Configuración, función, administración, contraseña, año, pingüino.
Buscar `funcion` (sin acento) debería encontrar esta nota.
"""),
    ("Links internos.md", "Links internos", "2024-06-07T10:00:00.000Z", "2024-06-07T10:00:00.000Z",
     ["Pruebas/render"], None, {},
     """# Links internos

- Nota: [Subconsultas](@note/Subconsultas.md)
- Tag: [SQL](@tag/SQL)
- Adjunto: [checklist](@attachment/checklist-ejemplo.txt)
- Externo: <https://example.com>
"""),
    ("HTML en nota.md", "HTML en nota", "2024-06-08T10:00:00.000Z", "2024-06-08T10:00:00.000Z",
     ["Pruebas/render"], None, {},
     """# HTML en nota

<details><summary>Click para expandir</summary>

Contenido oculto.

</details>

<script>alert('esto NO debe ejecutarse')</script>
<img src="x" onerror="alert('esto tampoco')">
"""),
    # Índice hecho a mano: cada link tiene que llevar a su título (tildes, mayúsculas, repetidos).
    ("Índice con links.md", "Índice con links", "2024-06-09T10:00:00.000Z", "2024-06-09T10:00:00.000Z",
     ["Pruebas/render"], None, {},
     "# Índice con links\n\n## Índice\n\n"
     "1. [Instalación del contenedor](#instalación-del-contenedor)\n"
     "2. [Configuración: proxy y DNS](#configuración-proxy-y-dns)\n"
     "3. [Link sin tildes](#solucion-de-problemas)\n"
     "4. [Link con mayúsculas](#Comandos-Útiles)\n"
     "5. [Título repetido, el segundo](#notas-1)\n"
     "6. [Ancla HTML puesta a mano](#ancla-manual)\n"
     "7. [Título con código](#el-archivo-dockerfile)\n"
     "8. [Volver arriba](#índice)\n"
     + "".join(
         f"\n## {h}\n\n" + "\n\n".join(f"{h}, párrafo {i}: texto de relleno para que haya que scrollear." for i in range(1, 9)) + "\n"
         for h in ("Instalación del contenedor", "Configuración: proxy y DNS", "Solución de problemas",
                   "Comandos útiles", "Notas", "Notas")
     )
     + "\n<a id=\"ancla-manual\"></a>\n\n### Ancla puesta a mano\n\nAcá apunta el link 6.\n"
     + "\n## El archivo `Dockerfile`\n\n" + "\n\n".join(f"Dockerfile, párrafo {i}." for i in range(1, 9)) + "\n"),
    # Curso armado como carpetas (tags anidados): KodeKloud > curso > módulos.
    ("Bash 00 - Course overview.md", "00 - Course overview", "2025-03-01T10:00:00.000Z", "2025-03-01T10:00:00.000Z",
     ["KodeKloud/Bash Scripting Beginner"], None, {},
     "# 00 - Course overview\n\nNota suelta en la carpeta del curso, fuera de los módulos.\n"),
    ("Bash 01 - Shebang y permisos.md", "01 - Shebang y permisos", "2025-03-02T10:00:00.000Z", "2025-03-02T10:00:00.000Z",
     ["KodeKloud/Bash Scripting Beginner/Module 1 - Basics"], None, {},
     "# 01 - Shebang y permisos\n\n`#!/usr/bin/env bash` y `chmod +x script.sh`.\n"),
    ("Bash 02 - Variables.md", "02 - Variables", "2025-03-03T10:00:00.000Z", "2025-03-03T10:00:00.000Z",
     ["KodeKloud/Bash Scripting Beginner/Module 1 - Basics"], None, {},
     "# 02 - Variables\n\nSiempre entre comillas: `\"$var\"`.\n"),
    ("Bash 03 - if y test.md", "03 - if y test", "2025-03-05T10:00:00.000Z", "2025-03-05T10:00:00.000Z",
     ["KodeKloud/Bash Scripting Beginner/Module 2 - Conditionals"], None, {},
     "# 03 - if y test\n\n`[[ -f archivo ]]` para chequear que existe.\n"),
    ("Bash 04 - case.md", "04 - case", "2025-03-04T10:00:00.000Z", "2025-03-04T10:00:00.000Z",
     ["KodeKloud/Bash Scripting Beginner/Module 2 - Conditionals"], None, {},
     "# 04 - case\n\nCreada antes que la 03 a propósito: para probar el orden manual.\n"),
    ("Bash 10 - Proyecto final.md", "Proyecto final", "2025-03-20T10:00:00.000Z", "2025-03-20T10:00:00.000Z",
     ["KodeKloud/Bash Scripting Beginner/Module 10 - Final project"], None, {},
     "# Proyecto final\n\n\"Module 10\" tiene que quedar después de \"Module 2\".\n"),
    ("LVM basics.md", "LVM basics", "2025-04-01T10:00:00.000Z", "2025-04-01T10:00:00.000Z",
     ["KodeKloud/Linux Storage", "Linux"], None, {},
     "# LVM basics\n\nPV → VG → LV. Esta nota está en dos carpetas: KodeKloud/Linux Storage y Linux.\n"),
    ("Storage en casa.md", "Storage en casa", "2025-04-02T10:00:00.000Z", "2025-04-02T10:00:00.000Z",
     ["Storage"], None, {},
     "# Storage en casa\n\nTag `Storage` suelto: no se mezcla con KodeKloud/Linux Storage.\n"),
    # Nota de curso "pesada" para probar exportaciones: Bash con línea larga, listas anidadas, tabla, tareas.
    ("LVM ampliar un disco.md", "LVM: ampliar un disco", "2025-05-01T10:00:00.000Z", "2025-05-01T10:00:00.000Z",
     ["KodeKloud/Linux Storage"], None, {},
     """# LVM: ampliar un disco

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
"""),
]

# Casos raros que no siguen el formato estándar
RAW = {
    "Sin front matter.md": "# Sin front matter\n\nEl título sale del nombre del archivo.\n",
    "YAML roto.md": "---\ntitle: YAML roto\ntags: [sin cerrar\n---\n\n# YAML roto\n\nLa app no debe romperse con front matter inválido.\n",
    "Fin de linea Windows.md": (
        "---\r\ntitle: Fin de línea Windows\r\ncreated: '2024-01-01T00:00:00.000Z'\r\n"
        "modified: '2024-01-01T00:00:00.000Z'\r\ntags: [Pruebas]\r\n---\r\n\r\n"
        "# Fin de línea Windows\r\n\r\nArchivo con CRLF.\r\n"
    ),
    "archivo/Nota en subcarpeta.md": fm(
        "Nota en subcarpeta", "2023-12-12T12:00:00.000Z", "2023-12-12T12:00:00.000Z", ["Pruebas"]
    ) + "# Nota en subcarpeta\n\nNotable busca notas recursivamente dentro de notes/.\n",
    "Nota de texto.txt": fm(
        "Nota de texto", "2023-12-13T12:00:00.000Z", "2023-12-13T12:00:00.000Z", ["Pruebas"]
    ) + "Extensión .txt: también es una nota válida.\n",
}


# Notas que van al workspace "personal"; el resto va a "work".
PERSONAL = {
    "Empanadas de carne.md", "Pizza casera.md", "Receta fallida.md",
    "Libros para leer.md", "Ideas para el viaje.md",
}


def clear(d):
    """Vacía la carpeta sin borrarla: si la app está abierta, su watcher sigue vigilándola."""
    d.mkdir(parents=True, exist_ok=True)
    for child in d.iterdir():
        shutil.rmtree(child) if child.is_dir() else child.unlink()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dry-run", action="store_true", help="listar sin escribir")
    args = ap.parse_args()

    files = {name: fm(t, c, m, tags, att, **flags) + body
             for name, t, c, m, tags, att, flags, body in NOTES}
    files.update(RAW)
    workspaces = {"work": OUT / "work", "personal": OUT / "personal"}

    def target(name):
        return workspaces["personal" if name in PERSONAL else "work"] / "notes" / name

    if args.dry_run:
        for name in sorted(files):
            print(f"[dry-run] {target(name)}")
        return 0

    # Regenerar desde cero: solo borra dentro de fixtures/ (sintético, de este repo).
    # .warnotes/ (orden manual de pruebas) se conserva.
    assert OUT.parent == ROOT and OUT.name == "fixtures"
    for ws in workspaces.values():
        clear(ws / "notes")
        clear(ws / "attachments")

    for name, text in files.items():
        p = target(name)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))

    att_dir = workspaces["work"] / "attachments"
    (att_dir / "checklist-ejemplo.txt").write_text("1. backup\n2. canary\n3. rollback\n", encoding="utf-8")
    subprocess.run(
        ["magick", "-size", "480x160", "gradient:#2b3a55-#5b7db1", "-fill", "white",
         "-pointsize", "28", "-gravity", "center", "-annotate", "0", "INNER JOIN",
         "-strip", str(att_dir / "diagrama-joins.png")],
        check=True,
    )
    # Copia intacta para los tests de Rust: la app nunca la abre (work/ cambia al probar a mano).
    test_dir = OUT / "test"
    if test_dir.exists():
        shutil.rmtree(test_dir)
    shutil.copytree(workspaces["work"], test_dir, ignore=shutil.ignore_patterns(".warnotes"))

    n_personal = sum(1 for n in files if n in PERSONAL)
    print(f"work: {len(files) - n_personal} notas + 2 adjuntos · personal: {n_personal} notas · test = copia de work · en {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
