---
title: Índices
created: '2024-03-08T09:00:00.000Z'
modified: '2024-03-08T09:45:00.000Z'
tags: [Notebooks/Cursos/SQL, SQL/performance]
---

# Índices

Un índice B-tree acelera búsquedas por igualdad y rango.
No conviene indexar columnas con muy poca cardinalidad.

> Regla: medir con `EXPLAIN PLAN` antes y después.
