---
title: GROUP BY y HAVING
created: '2024-03-02T10:00:00.000Z'
modified: '2024-03-02T10:40:00.000Z'
tags: [Notebooks/Cursos/SQL, SQL/agregación]
---

# GROUP BY y HAVING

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
