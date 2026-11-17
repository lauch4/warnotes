---
title: Funciones de ventana
created: '2024-03-06T11:00:00.000Z'
modified: '2024-04-01T08:15:00.000Z'
tags: [Notebooks/Cursos/SQL, SQL/avanzado]
favorited: true
---

# Funciones de ventana

La función `ROW_NUMBER()` numera filas dentro de una partición.

```sql
SELECT nombre, salario,
       RANK() OVER (PARTITION BY departamento_id ORDER BY salario DESC) AS ranking
FROM empleados;
```

Diferencia entre `RANK` y `DENSE_RANK`: la primera deja huecos tras un empate.
