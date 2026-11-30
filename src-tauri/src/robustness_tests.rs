//! Robustez: texto aleatorio (acentos, emojis, URLs larguísimas, YAML roto, CRLF, BOM) contra
//! todo lo que lee, reescribe o exporta notas, y contra la búsqueda. Ninguna entrada puede hacer
//! entrar en pánico a la app: el crash del 25/11 fue un slice de bytes en los fragmentos de búsqueda.
//!
//! Determinístico: un fallo se reproduce con la misma semilla. Corrida larga:
//!   WARNOTES_FUZZ_ITERS=20 WARNOTES_FUZZ_SEED=7 cargo test --release robustness
use crate::edit::{self, Defaults, Field};
use crate::search::{Scope, SearchIndex};
use crate::vault::{self, Vault};
use crate::{export, folders, note};
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::PathBuf;

/// xorshift64*: sin dependencias y reproducible.
struct Rng(u64);

impl Rng {
    fn new(salt: u64) -> Self {
        let seed: u64 = std::env::var("WARNOTES_FUZZ_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(1);
        Rng((seed ^ salt.wrapping_mul(0x9E37_79B9_7F4A_7C15)) | 1)
    }
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn pick<'a>(&mut self, xs: &[&'a str]) -> &'a str {
        xs[self.below(xs.len())]
    }
    fn flip(&mut self) -> bool {
        self.next() & 1 == 1
    }
}

/// Multiplicador de iteraciones (por defecto 1: la suite normal sigue siendo rápida).
fn scale() -> usize {
    std::env::var("WARNOTES_FUZZ_ITERS").ok().and_then(|s| s.parse().ok()).unwrap_or(1)
}

const PIECES: &[&str] = &[
    "a", "gateway", "nginx", "rollback", " ", " ", " ", "\n", "\n", "\r\n", "\t", "---", "\n---\n", "# ", "## Título ",
    "- ", "* ", "1. ", "> ", "`", "```", "```bash\n", "**", "_", "~~", "[", "]", "(", ")", "[Setup](#setup)",
    "![img](@attachment/x.png)", "[file](@attachment/a b.pdf)", "@attachment/", "|", "| a | b |\n|---|---|\n", "<", ">",
    "<b>", "<script>", "&amp;", "&", "\\", "\"", "'", ":", ": ", "tags: [", "tags: [Linux/Storage, Web]", "tags:\n  - a/b",
    "title: ", "created: '2020-01-01T00:00:00.000Z'", "modified: x", "favorited: true", "pinned: 1", "deleted: yes",
    "attachments:\n  - a.png", "{", "}", "[[", "]]", "á", "é", "ñ", "Ü", "ß", "e\u{301}", "中文", "日本語", "🚀", "👩‍💻",
    "\u{feff}", "\u{200b}", "\u{0}", "\u{7f}", "ǅ", "İ", "ﬃ", "/", "//", "..", "../", "https://example.com/a/b?q=1&x=%20",
    "-", "\"", "\"exact phrase\"", "-exclude", "folder:", "folder:Linux", "title:", "title:", "*", "?", "~", "^", "+", "!",
];

/// Para "palabras" sin espacios de cientos o miles de caracteres (URLs, base64, hashes).
const WORD: &[&str] = &["a", "z", "Q", "0", "á", "ñ", "中", "🚀", "e\u{301}", "/", "-", "_", "%", "=", ".", "İ"];

fn text(rng: &mut Rng, max_pieces: usize) -> String {
    let mut s = String::new();
    for _ in 0..rng.below(max_pieces + 1) {
        if rng.below(25) == 0 {
            for _ in 0..(20 + rng.below(1500)) {
                s.push_str(rng.pick(WORD));
            }
        } else {
            s.push_str(rng.pick(PIECES));
        }
    }
    s
}

/// Un archivo de nota: a veces con front matter (bien o mal cerrado), siempre con cuerpo.
fn note_text(rng: &mut Rng) -> String {
    let mut s = String::new();
    if rng.below(5) > 0 {
        s.push_str(if rng.flip() { "---\n" } else { "---\r\n" });
        s.push_str(&text(rng, 10));
        if rng.below(6) > 0 {
            s.push_str("\n---\n");
        }
    }
    s.push_str(&text(rng, 80));
    s
}

fn fields(rng: &mut Rng) -> Vec<Field> {
    let mut out = Vec::new();
    for _ in 0..rng.below(4) {
        out.push(match rng.below(4) {
            0 => Field::Tags((0..rng.below(4)).map(|_| text(rng, 4)).collect()),
            1 => Field::Attachments((0..rng.below(3)).map(|_| text(rng, 3)).collect()),
            2 => Field::Flag(["favorited", "pinned", "deleted"][rng.below(3)], rng.flip()),
            _ => Field::Title(text(rng, 6)),
        });
    }
    out
}

/// Corre `f`; si entra en pánico, el test falla mostrando la entrada que lo provocó.
fn check(what: &str, input: &dyn std::fmt::Debug, f: impl FnOnce()) {
    if catch_unwind(AssertUnwindSafe(f)).is_err() {
        panic!("{what} entró en pánico con esta entrada:\n{input:?}");
    }
}

fn tmp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("warnotes-robust-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("notes")).unwrap();
    fs::create_dir_all(dir.join("attachments")).unwrap();
    dir
}

#[test]
fn parsing_and_editing_never_panic() {
    let mut rng = Rng::new(1);
    let defaults = Defaults { title: "Untitled", created: "2026-01-01T00:00:00.000Z" };
    for _ in 0..4000 * scale() {
        let t = note_text(&mut rng);
        check("leer una nota", &t, || {
            let _ = note::split_front_matter(&t);
            let _ = note::body(&t);
            let _ = edit::infer_title(&t);
        });
        let s = text(&mut rng, 8);
        check("nombres y carpetas", &s, || {
            let _ = edit::yaml_scalar(&s);
            let _ = vault::sanitize_filename(&s);
            let _ = folders::normalize(&s);
        });
        let f = fields(&mut rng);
        let body = rng.flip().then(|| text(&mut rng, 40));
        check("reescribir una nota", &(&t, &f, &body), || {
            // Lo que se escribe tiene que poder volver a leerse y reescribirse.
            if let Ok(out) = edit::apply(&t, &f, body.as_deref(), "2026-01-02T00:00:00.000Z", &defaults) {
                let _ = note::body(&out);
                let _ = edit::apply(&out, &f, None, "2026-01-03T00:00:00.000Z", &defaults);
            }
        });
    }
}

#[test]
fn notes_on_disk_and_search_never_panic() {
    let mut rng = Rng::new(2);
    let dir = tmp_dir("search");
    for i in 0..60 {
        fs::write(dir.join(format!("notes/n{i}.md")), note_text(&mut rng)).unwrap();
    }
    let vault = Vault::open(&dir).unwrap();
    let mut index = SearchIndex::new().unwrap();
    for round in 0..3 {
        let notes = vault.scan();
        assert_eq!(notes.len(), 60, "una nota rota no puede desaparecer de la lista");
        index.sync(&vault, &notes).unwrap();
        for _ in 0..700 * scale() {
            let q = text(&mut rng, 6);
            let scope = match rng.below(5) {
                0 => Scope::All,
                1 => Scope::Favorites,
                2 => Scope::Untagged,
                3 => Scope::Trash,
                _ => Scope::Tag { path: text(&mut rng, 2) },
            };
            check("buscar", &(&q, round), || {
                let _ = index.search(&q, &scope);
            });
        }
        // Lo del crash: mover notas a otra carpeta y volver a buscar sobre lo reescrito.
        for n in notes.iter().take(20) {
            let target: Vec<String> = (0..rng.below(3)).map(|_| text(&mut rng, 3)).collect();
            check("mover de carpeta", &(&n.id, &target), || {
                let _ = vault.set_note_folders(&n.id, &target);
                let _ = vault.read_body(&n.id);
            });
        }
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn export_never_panics() {
    let mut rng = Rng::new(3);
    let dir = tmp_dir("export");
    fs::write(dir.join("attachments/x.png"), b"\x89PNG\r\n\x1a\nnot really").unwrap();
    let out = dir.join("out.md");
    for _ in 0..150 * scale() {
        let md = text(&mut rng, 60);
        let title = text(&mut rng, 4);
        check("exportar", &md, || {
            let _ = export::markdown_to_docx(&md, &dir.join("attachments"));
            let _ = export::standalone_html(&title, &md, &dir.join("attachments"));
            let _ = export::export_markdown(&md, &dir.join("attachments"), &out);
        });
    }
    let _ = fs::remove_dir_all(&dir);
}
