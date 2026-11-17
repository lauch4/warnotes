---
title: Subconsultas
created: '2024-03-04T15:20:00.000Z'
modified: '2024-03-04T16:00:00.000Z'
tags: [Notebooks/Cursos/SQL]
---

# Subconsultas

Una subconsulta correlacionada se ejecuta una vez por fila de la consulta externa.

```sql
SELECT nombre FROM empleados e
WHERE salario > (SELECT AVG(salario) FROM empleados WHERE departamento_id = e.departamento_id);
```

Ver también [Joins en SQL](@note/Joins en SQL.md).
