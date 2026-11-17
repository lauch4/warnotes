---
title: Joins en SQL
created: '2024-03-01T12:00:00.000Z'
modified: '2024-03-05T09:30:00.000Z'
tags: [Notebooks/Cursos/SQL, SQL/joins]
attachments: [diagrama-joins.png]
pinned: true
---

# Joins en SQL

![Diagrama de joins](@attachment/diagrama-joins.png)

- **INNER JOIN**: solo las filas que matchean en ambas tablas.
- **LEFT JOIN**: todas las filas de la izquierda, aunque no matcheen.
- **FULL OUTER JOIN**: todo de ambos lados.

```sql
SELECT e.nombre, d.nombre
FROM empleados e
INNER JOIN departamentos d ON d.id = e.departamento_id;
```
