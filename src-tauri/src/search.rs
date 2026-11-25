//! Búsqueda: índice Tantivy EN MEMORIA (nunca se escribe nada en la carpeta de notas).
//!
//! Por qué es mejor que la de Notable (ver docs.md):
//! - palabra completa, no substring ("in" no matchea "join");
//! - ranking BM25: título ×3, carpeta ×1.5, cuerpo ×1;
//! - sin acentos ni mayúsculas ("funcion" encuentra "función");
//! - última palabra como prefijo (resultados mientras tipeás);
//! - typos: 1 letra de tolerancia desde 4 letras, 2 desde 8 (pesan poco);
//! - operadores: "frase exacta", -excluir, folder:x, title:x;
//! - snippet con las palabras resaltadas.

use crate::note::NoteMeta;
use crate::vault::Vault;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tantivy::collector::TopDocs;
use tantivy::query::{BooleanQuery, BoostQuery, FuzzyTermQuery, Occur, PhraseQuery, Query, TermQuery};
use tantivy::schema::{Field, IndexRecordOption, Schema, TextFieldIndexing, TextOptions, Value, INDEXED, STORED, STRING};
use tantivy::tokenizer::{AsciiFoldingFilter, LowerCaser, RemoveLongFilter, SimpleTokenizer, TextAnalyzer};
use tantivy::{Index, IndexReader, IndexWriter, ReloadPolicy, TantivyDocument, Term};

const TOKENIZER: &str = "fold";
const MAX_HITS: usize = 200;
const SNIPPET_CHARS: usize = 170;

fn analyzer() -> TextAnalyzer {
    TextAnalyzer::builder(SimpleTokenizer::default())
        .filter(RemoveLongFilter::limit(60))
        .filter(LowerCaser)
        .filter(AsciiFoldingFilter)
        .build()
}

/// Dónde buscar: la vista actual (mismo formato que `Selection` del frontend).
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Scope {
    All,
    Favorites,
    Untagged,
    Trash,
    Tag { path: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub id: String,
    pub score: f32,
    /// Título con `<mark>`; todo el resto del texto viene escapado.
    pub title_html: String,
    /// Fragmento del cuerpo donde matcheó, con `<mark>`.
    pub snippet_html: String,
}

struct Fields {
    id: Field,
    title: Field,
    body: Field,
    /// Nombres de las carpetas como texto ("Linux Storage"), para que cuenten en la búsqueda.
    folders: Field,
    /// Rutas exactas + ancestros ("linux", "linux/storage"): filtro de la vista actual.
    folder_scope: Field,
    /// Cualquier tramo de la ruta ("storage", "linux/storage"…): operador folder:.
    folder_any: Field,
    deleted: Field,
    favorited: Field,
}

pub struct SearchIndex {
    _index: Index,
    reader: IndexReader,
    writer: IndexWriter,
    f: Fields,
    analyzer: TextAnalyzer,
    /// id -> mtime de lo indexado: solo se re-indexa lo que cambió.
    indexed: HashMap<String, i64>,
}

#[derive(Debug, PartialEq)]
enum Clause {
    Word { text: String, neg: bool, title_only: bool, last: bool },
    Phrase { text: String, neg: bool },
    Folder { path: String, neg: bool },
}

/// Divide la consulta respetando comillas y operadores (`-x`, `"..."`, `folder:`, `title:`).
fn parse_query(q: &str) -> Vec<Clause> {
    let chars: Vec<char> = q.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    let read_quoted = |i: &mut usize| -> String {
        *i += 1; // comilla de apertura
        let start = *i;
        while *i < chars.len() && chars[*i] != '"' {
            *i += 1;
        }
        let s: String = chars[start..*i].iter().collect();
        *i += 1; // comilla de cierre (si hay)
        s
    };
    while i < chars.len() {
        if chars[i].is_whitespace() {
            i += 1;
            continue;
        }
        let neg = chars[i] == '-' && chars.get(i + 1).is_some_and(|c| !c.is_whitespace());
        if neg {
            i += 1;
        }
        if chars[i] == '"' {
            let text = read_quoted(&mut i);
            out.push(Clause::Phrase { text, neg });
            continue;
        }
        let start = i;
        while i < chars.len() && !chars[i].is_whitespace() && chars[i] != ':' {
            i += 1;
        }
        let word: String = chars[start..i].iter().collect();
        let key = word.to_lowercase();
        if i < chars.len() && chars[i] == ':' && ["folder", "tag", "in", "title"].contains(&key.as_str()) {
            i += 1;
            let value = if chars.get(i) == Some(&'"') {
                read_quoted(&mut i)
            } else {
                let vs = i;
                while i < chars.len() && !chars[i].is_whitespace() {
                    i += 1;
                }
                chars[vs..i].iter().collect()
            };
            if key == "title" {
                out.push(Clause::Word { text: value, neg, title_only: true, last: false });
            } else {
                out.push(Clause::Folder { path: value, neg });
            }
            continue;
        }
        // "a:b" que no es un operador: es una palabra con dos puntos.
        while i < chars.len() && !chars[i].is_whitespace() {
            i += 1;
        }
        let word: String = chars[start..i].iter().collect();
        out.push(Clause::Word { text: word, neg, title_only: false, last: false });
    }
    // La última palabra se busca también como prefijo, salvo que ya se haya escrito un espacio.
    if !q.ends_with(char::is_whitespace) {
        if let Some(Clause::Word { last, neg: false, .. }) = out.last_mut() {
            *last = true;
        }
    }
    out
}

fn levenshtein_within(a: &str, b: &str, max: usize) -> bool {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.len().abs_diff(b.len()) > max {
        return false;
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            cur[j + 1] = (prev[j] + usize::from(ca != cb)).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        if cur.iter().min().copied().unwrap_or(0) > max {
            return false;
        }
        prev = cur;
    }
    prev[b.len()] <= max
}

fn typo_distance(token: &str) -> u8 {
    match token.chars().count() {
        0..=3 => 0,
        4..=7 => 1,
        _ => 2,
    }
}

/// Markdown -> texto legible para indexar y mostrar en el fragmento: sin destinos de
/// links/imágenes, tags HTML, cercos de código ni marcas (#, >, -, **, `, [ ]).
fn plain_text(md: &str) -> String {
    let mut out = String::with_capacity(md.len());
    for line in md.lines() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            out.push('\n');
            continue;
        }
        // Marcas de bloque al principio de la línea.
        let mut l = t;
        loop {
            let before = l;
            l = l.trim_start_matches(['#', '>']).trim_start();
            for marker in ["- [ ] ", "- [x] ", "- [X] ", "- ", "* ", "+ "] {
                l = l.strip_prefix(marker).unwrap_or(l);
            }
            let digits = l.chars().take_while(char::is_ascii_digit).count();
            if digits > 0 && l[digits..].starts_with(". ") {
                l = &l[digits + 2..];
            }
            if l == before {
                break;
            }
        }
        // Links/imágenes y tags HTML.
        let mut i = 0;
        while i < l.len() {
            let rest = &l[i..];
            if rest.starts_with("](") {
                if let Some(end) = rest.find(')') {
                    i += end + 1;
                    continue;
                }
            }
            if rest.starts_with('<') && rest[1..].starts_with(|c: char| c.is_ascii_alphabetic() || c == '/' || c == '!') {
                if let Some(end) = rest.find('>') {
                    out.push(' ');
                    i += end + 1;
                    continue;
                }
            }
            let ch = rest.chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
        }
        out.push('\n');
    }
    for mark in ["**", "__", "~~", "`", "![", "[", "]", "|"] {
        out = out.replace(mark, if mark == "|" { " " } else { "" });
    }
    out
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn floor_boundary(s: &str, mut i: usize) -> usize {
    i = i.min(s.len());
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

impl SearchIndex {
    pub fn new() -> tantivy::Result<Self> {
        let mut sb = Schema::builder();
        let text = TextOptions::default().set_indexing_options(
            TextFieldIndexing::default()
                .set_tokenizer(TOKENIZER)
                .set_index_option(IndexRecordOption::WithFreqsAndPositions),
        );
        let f = Fields {
            id: sb.add_text_field("id", STRING | STORED),
            title: sb.add_text_field("title", text.clone() | STORED),
            body: sb.add_text_field("body", text.clone() | STORED),
            folders: sb.add_text_field("folders", text),
            folder_scope: sb.add_text_field("folder_scope", STRING),
            folder_any: sb.add_text_field("folder_any", STRING),
            deleted: sb.add_u64_field("deleted", INDEXED),
            favorited: sb.add_u64_field("favorited", INDEXED),
        };
        let index = Index::create_in_ram(sb.build());
        index.tokenizers().register(TOKENIZER, analyzer());
        let writer = index.writer_with_num_threads(1, 15_000_000)?;
        let reader = index.reader_builder().reload_policy(ReloadPolicy::Manual).try_into()?;
        Ok(Self { _index: index, reader, writer, f, analyzer: analyzer(), indexed: HashMap::new() })
    }

    fn tokens(&mut self, text: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut stream = self.analyzer.token_stream(text);
        while stream.advance() {
            out.push(stream.token().text.clone());
        }
        out
    }

    /// Ruta normalizada como en el índice: "Linux/Bash Scripting" -> "linux/bash scripting".
    fn fold_path(&mut self, path: &str) -> String {
        path.split('/')
            .map(|seg| self.tokens(seg).join(" "))
            .filter(|seg| !seg.is_empty())
            .collect::<Vec<_>>()
            .join("/")
    }

    /// Re-indexa solo lo que cambió (por mtime) y borra lo que ya no existe.
    pub fn sync(&mut self, vault: &Vault, notes: &[NoteMeta]) -> tantivy::Result<()> {
        let current: HashMap<&str, &NoteMeta> = notes.iter().map(|n| (n.id.as_str(), n)).collect();
        let removed: Vec<String> = self.indexed.keys().filter(|id| !current.contains_key(String::as_str(id))).cloned().collect();
        let mut changed = !removed.is_empty();
        for id in removed {
            self.writer.delete_term(Term::from_field_text(self.f.id, &id));
            self.indexed.remove(&id);
        }
        for n in notes {
            if self.indexed.get(&n.id) == Some(&n.mtime) {
                continue;
            }
            let body = plain_text(&vault.read_body(&n.id).unwrap_or_default());
            let mut doc = TantivyDocument::default();
            doc.add_text(self.f.id, &n.id);
            doc.add_text(self.f.title, &n.title);
            doc.add_text(self.f.body, &body);
            for tag in &n.tags {
                doc.add_text(self.f.folders, tag.replace('/', " "));
                let segs: Vec<String> = self.fold_path(tag).split('/').map(str::to_string).collect();
                for end in 1..=segs.len() {
                    doc.add_text(self.f.folder_scope, segs[..end].join("/"));
                    for start in 0..end {
                        doc.add_text(self.f.folder_any, segs[start..end].join("/"));
                    }
                }
            }
            doc.add_u64(self.f.deleted, u64::from(n.deleted));
            doc.add_u64(self.f.favorited, u64::from(n.favorited));
            self.writer.delete_term(Term::from_field_text(self.f.id, &n.id));
            self.writer.add_document(doc)?;
            self.indexed.insert(n.id.clone(), n.mtime);
            changed = true;
        }
        if changed {
            self.writer.commit()?;
            self.reader.reload()?;
        }
        Ok(())
    }

    fn boost(q: Box<dyn Query>, w: f32) -> Box<dyn Query> {
        Box::new(BoostQuery::new(q, w))
    }

    /// Una palabra: exacta (BM25) + typo (poco peso) + prefijo si es la última, en título/carpeta/cuerpo.
    fn word_query(&self, tok: &str, prefix: bool, title_only: bool) -> Box<dyn Query> {
        let fields: Vec<(Field, f32)> = if title_only {
            vec![(self.f.title, 1.0)]
        } else {
            vec![(self.f.title, 3.0), (self.f.folders, 1.5), (self.f.body, 1.0)]
        };
        let d = typo_distance(tok);
        let mut should: Vec<(Occur, Box<dyn Query>)> = Vec::new();
        for (field, w) in fields {
            let term = Term::from_field_text(field, tok);
            should.push((Occur::Should, Self::boost(Box::new(TermQuery::new(term.clone(), IndexRecordOption::WithFreqs)), w)));
            if d > 0 {
                should.push((Occur::Should, Self::boost(Box::new(FuzzyTermQuery::new(term.clone(), d, true)), w * 0.3)));
            }
            if prefix && tok.chars().count() >= 2 {
                should.push((Occur::Should, Self::boost(Box::new(FuzzyTermQuery::new_prefix(term, 0, true)), w * 0.6)));
            }
        }
        Box::new(BooleanQuery::new(should))
    }

    /// Palabra o frase exacta en título o cuerpo (para frases y exclusiones).
    fn exact_query(&self, toks: &[String]) -> Box<dyn Query> {
        let mut should: Vec<(Occur, Box<dyn Query>)> = Vec::new();
        for (field, w) in [(self.f.title, 3.0), (self.f.body, 1.0)] {
            let q: Box<dyn Query> = if toks.len() == 1 {
                Box::new(TermQuery::new(Term::from_field_text(field, &toks[0]), IndexRecordOption::WithFreqs))
            } else {
                Box::new(PhraseQuery::new(toks.iter().map(|t| Term::from_field_text(field, t)).collect()))
            };
            should.push((Occur::Should, Self::boost(q, w)));
        }
        Box::new(BooleanQuery::new(should))
    }

    pub fn search(&mut self, query: &str, scope: &Scope) -> tantivy::Result<Vec<Hit>> {
        let mut clauses: Vec<(Occur, Box<dyn Query>)> = Vec::new();
        let mut marks: Vec<(String, bool)> = Vec::new();
        let mut positive = false;

        for clause in parse_query(query) {
            match clause {
                Clause::Word { text, neg, title_only, last } => {
                    let toks = self.tokens(&text);
                    let n = toks.len();
                    for (j, tok) in toks.into_iter().enumerate() {
                        if neg {
                            clauses.push((Occur::MustNot, self.exact_query(std::slice::from_ref(&tok))));
                        } else {
                            let prefix = last && j + 1 == n;
                            clauses.push((Occur::Must, self.word_query(&tok, prefix, title_only)));
                            marks.push((tok, prefix));
                            positive = true;
                        }
                    }
                }
                Clause::Phrase { text, neg } => {
                    let toks = self.tokens(&text);
                    if toks.is_empty() {
                        continue;
                    }
                    let q = self.exact_query(&toks);
                    if neg {
                        clauses.push((Occur::MustNot, q));
                    } else {
                        marks.extend(toks.into_iter().map(|t| (t, false)));
                        clauses.push((Occur::Must, q));
                        positive = true;
                    }
                }
                Clause::Folder { path, neg } => {
                    let folded = self.fold_path(&path);
                    if folded.is_empty() {
                        continue;
                    }
                    let q = Box::new(TermQuery::new(Term::from_field_text(self.f.folder_any, &folded), IndexRecordOption::Basic));
                    clauses.push((if neg { Occur::MustNot } else { Occur::Must }, q));
                    positive |= !neg;
                }
            }
        }
        if !positive {
            return Ok(Vec::new());
        }

        // La vista actual: papelera o no, favoritos, carpeta (incluye subcarpetas).
        let flag = |field: Field, v: u64| -> Box<dyn Query> {
            Box::new(TermQuery::new(Term::from_field_u64(field, v), IndexRecordOption::Basic))
        };
        clauses.push((Occur::Must, flag(self.f.deleted, u64::from(matches!(scope, Scope::Trash)))));
        match scope {
            Scope::Favorites => clauses.push((Occur::Must, flag(self.f.favorited, 1))),
            Scope::Tag { path } => {
                let folded = self.fold_path(path);
                clauses.push((
                    Occur::Must,
                    Box::new(TermQuery::new(Term::from_field_text(self.f.folder_scope, &folded), IndexRecordOption::Basic)),
                ));
            }
            _ => {}
        }

        let searcher = self.reader.searcher();
        let top = searcher.search(&BooleanQuery::new(clauses), &TopDocs::with_limit(MAX_HITS).order_by_score())?;
        let mut hits = Vec::with_capacity(top.len());
        for (score, addr) in top {
            let doc: TantivyDocument = searcher.doc(addr)?;
            let get = |f: Field| doc.get_first(f).and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
            let (id, title, body) = (get(self.f.id), get(self.f.title), get(self.f.body));
            hits.push(Hit {
                id,
                score,
                title_html: self.highlight(&title, &marks, 0, title.len()),
                snippet_html: self.snippet(&body, &marks),
            });
        }
        Ok(hits)
    }

    /// Rangos (bytes) de las palabras del texto que coinciden con la consulta.
    fn matches(&mut self, text: &str, marks: &[(String, bool)]) -> Vec<(usize, usize)> {
        let mut out = Vec::new();
        let mut stream = self.analyzer.token_stream(text);
        while stream.advance() {
            let t = stream.token();
            let hit = marks.iter().any(|(m, prefix)| {
                t.text == *m
                    || (*prefix && t.text.starts_with(m.as_str()))
                    || (typo_distance(m) > 0 && levenshtein_within(&t.text, m, typo_distance(m) as usize))
            });
            if hit {
                out.push((t.offset_from, t.offset_to));
            }
        }
        out
    }

    fn highlight(&mut self, text: &str, marks: &[(String, bool)], from: usize, to: usize) -> String {
        // Nunca un rango al revés: un slice inválido tira la app entera.
        let to = floor_boundary(text, to);
        let from = floor_boundary(text, from.min(to));
        let ranges = self.matches(text, marks);
        let mut html = String::new();
        let mut pos = from;
        for (a, b) in ranges.into_iter().filter(|(a, b)| *a >= from && *b <= to) {
            if a < pos {
                continue;
            }
            html.push_str(&escape_html(&text[pos..a]));
            html.push_str("<mark>");
            html.push_str(&escape_html(&text[a..b]));
            html.push_str("</mark>");
            pos = b;
        }
        html.push_str(&escape_html(&text[pos..to]));
        html
    }

    /// Ventana de ~170 caracteres con más coincidencias (o el comienzo si no hay).
    fn snippet(&mut self, body: &str, marks: &[(String, bool)]) -> String {
        let flat = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
        let body = flat(body);
        let ranges = self.matches(&body, marks);
        let (start, end) = match ranges
            .iter()
            .map(|(a, _)| {
                let from = floor_boundary(&body, a.saturating_sub(40));
                let to = floor_boundary(&body, from + SNIPPET_CHARS);
                let count = ranges.iter().filter(|(x, y)| *x >= from && *y <= to).count();
                (count, from, to)
            })
            .max_by(|x, y| x.0.cmp(&y.0).then(y.1.cmp(&x.1)))
        {
            Some((_, from, to)) => (from, to),
            None => (0, floor_boundary(&body, SNIPPET_CHARS)),
        };
        // No cortar palabras a la mitad, buscando el espacio solo dentro de la ventana: una URL
        // más larga que la ventana dejaba el comienzo después del final (crash del 25/11).
        let start = if start > 0 { body[start..end].find(' ').map(|i| start + i + 1).unwrap_or(start) } else { 0 };
        let end = if end < body.len() { body[start..end].rfind(' ').map(|i| start + i).filter(|&i| i > start).unwrap_or(end) } else { end };
        let mut html = String::new();
        if start > 0 {
            html.push('…');
        }
        html.push_str(&self.highlight(&body, marks, start, end));
        if end < body.len() {
            html.push('…');
        }
        html
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn index() -> SearchIndex {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/test");
        let vault = Vault::open(&dir).unwrap();
        let mut idx = SearchIndex::new().unwrap();
        idx.sync(&vault, &vault.scan()).unwrap();
        idx
    }

    fn ids(idx: &mut SearchIndex, q: &str, scope: Scope) -> Vec<String> {
        idx.search(q, &scope).unwrap().into_iter().map(|h| h.id).collect()
    }

    #[test]
    fn parses_operators() {
        assert_eq!(
            parse_query(r#"-java "inner join" folder:"Bash Scripting" title:sql subcon"#),
            vec![
                Clause::Word { text: "java".into(), neg: true, title_only: false, last: false },
                Clause::Phrase { text: "inner join".into(), neg: false },
                Clause::Folder { path: "Bash Scripting".into(), neg: false },
                Clause::Word { text: "sql".into(), neg: false, title_only: true, last: false },
                Clause::Word { text: "subcon".into(), neg: false, title_only: false, last: true },
            ]
        );
        assert!(matches!(parse_query("join ").last(), Some(Clause::Word { last: false, .. })));
    }

    #[test]
    fn whole_words_and_ranking() {
        let mut idx = index();
        let r = ids(&mut idx, "join ", Scope::All);
        assert_eq!(r.first().map(String::as_str), Some("Joins en SQL.md"));
        // El fuzzy viejo de Notable traía esta nota (J-o-i-n por letras sueltas).
        assert!(!r.contains(&"Java object insertion.md".to_string()), "{r:?}");
    }

    #[test]
    fn accents_typos_and_prefix() {
        let mut idx = index();
        assert!(ids(&mut idx, "funcion ", Scope::All).contains(&"Acentos y eñes.md".to_string()));
        assert_eq!(ids(&mut idx, "kubernets ", Scope::All).first().map(String::as_str), Some("Kubernetes - probes.md"));
        assert_eq!(ids(&mut idx, "subcon", Scope::All).first().map(String::as_str), Some("Subconsultas.md"));
    }

    #[test]
    fn phrases_exclusions_and_folders() {
        let mut idx = index();
        assert_eq!(ids(&mut idx, r#""inner join""#, Scope::All), vec!["Joins en SQL.md"]);
        assert!(!ids(&mut idx, "sql -join ", Scope::All).contains(&"Joins en SQL.md".to_string()));
        let kk = ids(&mut idx, "folder:kodekloud", Scope::All);
        assert_eq!(kk.len(), 8, "{kk:?}");
        // folder: también matchea un tramo intermedio de la ruta.
        assert_eq!(ids(&mut idx, "folder:\"module 2 - conditionals\"", Scope::All).len(), 2);
    }

    #[test]
    fn scope_trash_and_folder() {
        let mut idx = index();
        assert!(ids(&mut idx, "borrador ", Scope::All).is_empty());
        assert_eq!(ids(&mut idx, "borrador ", Scope::Trash), vec!["Borrador viejo.md"]);
        let scoped = ids(&mut idx, "select ", Scope::Tag { path: "Notebooks/Cursos/SQL".into() });
        assert!(!scoped.is_empty());
        assert!(scoped.iter().all(|id| ["Joins en SQL.md", "Group by y having.md", "Subconsultas.md", "Funciones de ventana.md", "Índices.md"].contains(&id.as_str())), "{scoped:?}");
    }

    #[test]
    fn snippet_marks_and_escapes() {
        let mut idx = index();
        let hits = idx.search("having ", &Scope::All).unwrap();
        let h = hits.iter().find(|h| h.id == "Group by y having.md").unwrap();
        assert!(h.snippet_html.contains("<mark>HAVING</mark>"), "{}", h.snippet_html);
        assert!(h.title_html.contains("<mark>HAVING</mark>"));
        let hits = idx.search("script ", &Scope::All).unwrap();
        assert!(hits.iter().all(|h| !h.snippet_html.contains("<script")));
    }

    /// Crash del 25/11: una "palabra" sin espacios más larga que la ventana del fragmento
    /// (una URL, un hash) hacía que el comienzo quedara después del final y el slice entraba en pánico.
    #[test]
    fn snippet_survives_long_words() {
        let mut idx = SearchIndex::new().unwrap();
        let marks = vec![("zabbix".to_string(), false)];
        let url = format!("https://host.example/{}/zabbix/{}", "a".repeat(100), "b".repeat(300));
        for body in [
            format!("{}{url} fin", "palabra ".repeat(20)),
            format!("{}{url}", "palabra ".repeat(20)),
            format!("{url} fin"),
            "x".repeat(500),
            format!("{} zabbix {}", "ñ".repeat(150), "é".repeat(150)),
        ] {
            let html = idx.snippet(&body, &marks);
            assert!(!html.is_empty());
        }
        let html = idx.snippet(&format!("{}{url} fin", "palabra ".repeat(20)), &marks);
        assert!(html.contains("<mark>zabbix</mark>"), "{html}");
    }

    #[test]
    fn incremental_sync_removes_and_updates() {
        let mut idx = index();
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/test");
        let vault = Vault::open(&dir).unwrap();
        let notes: Vec<NoteMeta> = vault.scan().into_iter().filter(|n| n.id != "Subconsultas.md").collect();
        idx.sync(&vault, &notes).unwrap();
        assert!(!ids(&mut idx, "subconsultas ", Scope::All).contains(&"Subconsultas.md".to_string()));
    }

    #[test]
    fn plain_text_drops_link_targets_and_tags() {
        assert_eq!(
            plain_text("# Título\n- ver [docs](https://x.y/z) y <b>esto</b> ![img](@attachment/a.png)\n```sql\nSELECT *\n```\n> **nota** `x`"),
            "Título\nver docs y  esto  img\n\nSELECT *\n\nnota x\n"
        );
    }
}
