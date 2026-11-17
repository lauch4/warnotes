---
title: 'Rust ownership notes'
created: '2026-09-09T20:00:00.000Z'
modified: '2026-09-21T22:15:00.000Z'
tags: [Personal/Learning]
---

# Rust ownership notes

- Every value has **one owner**; moving it invalidates the old binding.
- Borrow `&T` many times **or** `&mut T` once, never both.

```rust
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() > b.len() { a } else { b }
}
```
