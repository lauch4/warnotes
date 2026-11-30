//! Exportar una nota: Markdown (+ carpeta de adjuntos), HTML autocontenido y
//! Word/Google Docs (.docx). El PDF se imprime desde el HTML (ver lib.rs).
//! Nunca escribe dentro del data dir: la exportación va a donde elija el usuario.

use base64::Engine;
use docx_rs::{
    AbstractNumbering, AlignmentType, BreakType, Docx, Hyperlink, HyperlinkType, IndentLevel, Level, LevelJc,
    LevelOverride, LevelText, NumberFormat, Numbering, NumberingId, Paragraph, Pic, Run, RunFonts, Shading,
    SpecialIndentType, Start, Style, StyleType, Table, TableCell, TableRow, WidthType,
};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use std::fs;
use std::path::{Component, Path, PathBuf};

const ATT: &str = "@attachment/";
/// Fuente de código: Google Docs la tiene; Word la reemplaza por una monoespaciada.
const MONO: &str = "Roboto Mono";
const CODE_FILL: &str = "F1F3F4";
/// Ancho útil de una hoja A4 con márgenes de 2 cm, en twips.
const BODY_WIDTH_DXA: usize = 9638;
const MAX_IMAGE_PX: u32 = 620;

/// "a%20b.png" -> "a b.png" (los links de markdown-it vienen codificados).
pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
            if let Some(v) = hex {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Ruta de un adjunto validada (sin `..` ni absolutas). None si no existe.
fn attachment_file(attachments: &Path, name: &str) -> Option<PathBuf> {
    let name = percent_decode(name);
    let rel = Path::new(&name);
    if name.is_empty() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    let p = attachments.join(rel);
    p.is_file().then_some(p)
}

fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(str::to_lowercase).as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        // Video y audio también se incrustan (el HTML exportado es un solo archivo).
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("ogv") => "video/ogg",
        Some("mov") => "video/quicktime",
        Some("mp3") => "audio/mpeg",
        Some("ogg" | "oga") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("m4a") => "audio/mp4",
        _ => "application/octet-stream",
    }
}

/// Dónde termina el destino de un link: en el ")" que lo cierra ("foto (2).png" tiene los suyos),
/// o en uno de `stops`.
pub fn link_end(s: &str, stops: &[char]) -> usize {
    let mut depth = 0;
    s.char_indices()
        .find(|&(_, c)| match c {
            '(' => {
                depth += 1;
                false
            }
            ')' if depth > 0 => {
                depth -= 1;
                false
            }
            ')' => true,
            c => stops.contains(&c),
        })
        .map_or(s.len(), |(i, _)| i)
}

/// Fin del nombre de un adjunto dentro de un link/atributo.
fn name_end(s: &str) -> usize {
    link_end(s, &['"', '\'', '\n', '>', ' ', '\t'])
}

// ---------------------------------------------------------------- Markdown

/// `[texto](@note/x)` y `[texto](@tag/x)` -> `texto`: fuera de la app no apuntan a nada.
fn unlink_internal(md: &str) -> String {
    let mut out = String::with_capacity(md.len());
    let mut i = 0;
    while i < md.len() {
        let rest = &md[i..];
        if rest.starts_with('[') && !md[..i].ends_with('!') {
            if let Some(close) = rest.find("](") {
                let text = &rest[1..close];
                let after = &rest[close + 2..];
                if !text.contains('\n') && (after.starts_with("@note/") || after.starts_with("@tag/")) {
                    let end = link_end(after, &['\n']);
                    if after[end..].starts_with(')') {
                        out.push_str(text);
                        i += close + 2 + end + 1;
                        continue;
                    }
                }
            }
        }
        let ch = rest.chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Exporta el markdown y copia los adjuntos que usa a `<nombre> files/`, al lado.
pub fn export_markdown(body: &str, attachments: &Path, out: &Path) -> Result<(), String> {
    let stem = out.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "note".into());
    let files_dir_name = format!("{stem} files");
    let files_dir = out.with_file_name(&files_dir_name);
    let md = unlink_internal(body);
    let mut result = String::with_capacity(md.len());
    let mut rest = md.as_str();
    while let Some(pos) = rest.find(ATT) {
        result.push_str(&rest[..pos]);
        let after = &rest[pos + ATT.len()..];
        let end = name_end(after);
        let raw = &after[..end];
        match attachment_file(attachments, raw) {
            Some(src) => {
                fs::create_dir_all(&files_dir).map_err(|e| format!("{}: {e}", files_dir.display()))?;
                let name = src.file_name().unwrap_or_default().to_string_lossy().into_owned();
                fs::copy(&src, files_dir.join(&name)).map_err(|e| format!("{name}: {e}"))?;
                result.push_str(&format!("{}/{}", files_dir_name, name).replace(' ', "%20"));
            }
            None => {
                result.push_str(ATT);
                result.push_str(raw);
            }
        }
        rest = &after[end..];
    }
    result.push_str(rest);
    fs::write(out, result).map_err(|e| format!("{}: {e}", out.display()))
}

// ---------------------------------------------------------------- HTML

const EXPORT_CSS: &str = r#"
@page { size: A4; }
html { background: #fff; }
body { margin: 0 auto; max-width: 860px; padding: 32px 28px 48px; color: #1f2328;
  font: 15px/1.6 -apple-system, "Segoe UI", "Noto Sans", Roboto, Helvetica, Arial, sans-serif; }
h1, h2, h3, h4 { line-height: 1.25; margin: 1.3em 0 0.5em; }
h1 { font-size: 1.9em; margin-top: 0; padding-bottom: .3em; border-bottom: 1px solid #d1d9e0; }
h2 { font-size: 1.45em; padding-bottom: .25em; border-bottom: 1px solid #e5e9ee; }
a { color: #0969da; text-decoration: none; }
img { max-width: 100%; }
code { font-family: "JetBrains Mono", "Fira Code", Consolas, "Roboto Mono", monospace; font-size: .88em;
  background: #f2f4f6; padding: .12em .35em; border-radius: 3px; }
pre { background: #f6f8fa; border: 1px solid #d8dee4; border-radius: 4px; padding: 12px 14px;
  white-space: pre-wrap; word-break: break-word; page-break-inside: avoid; }
pre code { background: none; padding: 0; font-size: .86em; }
blockquote { margin: 0; padding: 0 14px; border-left: 3px solid #d1d9e0; color: #59636e; }
table { border-collapse: collapse; margin: 10px 0; }
th, td { border: 1px solid #d1d9e0; padding: 5px 10px; }
th { background: #f6f8fa; }
li.task { list-style: none; margin-left: -1.3em; }
.hljs-keyword, .hljs-selector-tag, .hljs-built_in { color: #cf222e; }
.hljs-string, .hljs-regexp, .hljs-attr { color: #0a3069; }
.hljs-number, .hljs-literal { color: #0550ae; }
.hljs-title, .hljs-title.function_ { color: #8250df; }
.hljs-comment, .hljs-quote { color: #6e7781; font-style: italic; }
.hljs-variable, .hljs-template-variable, .hljs-params { color: #953800; }
.hljs-meta { color: #6e7781; }
"#;

/// `src="@attachment/x.png"` -> imagen incrustada (data URI): el HTML es un solo archivo.
fn embed_images(html: &str, attachments: &Path) -> String {
    let needle = "src=\"@attachment/";
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(pos) = rest.find(needle) {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + needle.len()..];
        let end = after.find('"').unwrap_or(after.len());
        let raw = &after[..end];
        match attachment_file(attachments, raw).and_then(|p| fs::read(&p).ok().map(|b| (p, b))) {
            Some((path, bytes)) => {
                let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                out.push_str(&format!("src=\"data:{};base64,{b64}", mime_of(&path)));
            }
            None => out.push_str(&format!("src=\"{ATT}{raw}")),
        }
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Lo que puede cargar el HTML exportado: sus propios estilos y las imágenes incrustadas. Nada
/// de internet: ni al generar el PDF (WarNotes lo arma en una ventana oculta) ni en el navegador
/// de quien lo abra. Los links se siguen pudiendo abrir.
const EXPORT_CSP: &str = "default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'";

/// HTML de una sola página, claro e imprimible (también es la base del PDF).
pub fn standalone_html(title: &str, body_html: &str, attachments: &Path) -> String {
    format!(
        "<!doctype html>\n<html lang=\"es\">\n<head>\n<meta charset=\"utf-8\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"{EXPORT_CSP}\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>{}</title>\n<style>{EXPORT_CSS}</style>\n</head>\n<body>\n<article class=\"markdown\">\n{}\n</article>\n</body>\n</html>\n",
        escape_html(title),
        embed_images(body_html, attachments)
    )
}

// ---------------------------------------------------------------- DOCX (Word / Google Docs)

#[derive(Default)]
struct TableState {
    rows: Vec<(bool, Vec<Vec<Paragraph>>)>,
    row: Vec<Vec<Paragraph>>,
    cell: Vec<Paragraph>,
    in_head: bool,
}

enum Block {
    Para(Paragraph),
    Table(Table),
}

enum LinkKind {
    External(String, Vec<Run>),
    /// @note/, @tag/, @attachment/: se exporta solo el texto.
    Internal,
}

struct DocxBuilder<'a> {
    attachments: &'a Path,
    blocks: Vec<Block>,
    para: Option<Paragraph>,
    heading: Option<usize>,
    bold: u32,
    italic: u32,
    strike: u32,
    quote: u32,
    link: Option<LinkKind>,
    /// (numeración de esta lista)
    lists: Vec<usize>,
    item_needs_bullet: bool,
    code: Option<String>,
    image: Option<(String, String)>,
    table: Option<TableState>,
    numberings: Vec<(usize, usize, u64)>,
}

fn code_run(text: &str) -> Run {
    Run::new()
        .add_text(text)
        .fonts(RunFonts::new().ascii(MONO).hi_ansi(MONO).cs(MONO))
        .size(18)
}

/// Quita tags HTML (para bloques HTML dentro del markdown).
fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out
}

impl<'a> DocxBuilder<'a> {
    fn new(attachments: &'a Path) -> Self {
        Self {
            attachments,
            blocks: Vec::new(),
            para: None,
            heading: None,
            bold: 0,
            italic: 0,
            strike: 0,
            quote: 0,
            link: None,
            lists: Vec::new(),
            item_needs_bullet: false,
            code: None,
            image: None,
            table: None,
            numberings: Vec::new(),
        }
    }

    fn emit(&mut self, block: Block) {
        match (&mut self.table, block) {
            (Some(t), Block::Para(p)) => t.cell.push(p),
            (_, b) => self.blocks.push(b),
        }
    }

    fn ensure_para(&mut self) {
        if self.para.is_some() {
            return;
        }
        let mut p = Paragraph::new();
        if let Some(h) = self.heading {
            p = p.style(&format!("Heading{}", h.min(3)));
        } else if let Some(&num) = self.lists.last() {
            let depth = self.lists.len();
            if self.item_needs_bullet {
                p = p.numbering(NumberingId::new(num), IndentLevel::new(depth - 1));
                self.item_needs_bullet = false;
            } else {
                p = p.indent(Some(720 * depth as i32), None, None, None);
            }
        } else if self.quote > 0 {
            p = p.indent(Some(567 * self.quote as i32), None, None, None);
        }
        self.para = Some(p);
    }

    fn flush_para(&mut self) {
        if let Some(p) = self.para.take() {
            self.emit(Block::Para(p));
        }
    }

    fn styled(&self, mut run: Run) -> Run {
        if self.bold > 0 {
            run = run.bold();
        }
        if self.italic > 0 || self.quote > 0 {
            run = run.italic();
        }
        if self.strike > 0 {
            run = run.strike();
        }
        if self.quote > 0 {
            run = run.color("59636E");
        }
        run
    }

    fn push_run(&mut self, run: Run) {
        if let Some(LinkKind::External(_, runs)) = &mut self.link {
            runs.push(run);
            return;
        }
        self.ensure_para();
        let p = self.para.take().unwrap_or_else(Paragraph::new);
        self.para = Some(p.add_run(run));
    }

    fn text(&mut self, t: &str) {
        if let Some(code) = &mut self.code {
            code.push_str(t);
            return;
        }
        if let Some((_, alt)) = &mut self.image {
            alt.push_str(t);
            return;
        }
        let run = self.styled(Run::new().add_text(t));
        self.push_run(run);
    }

    fn new_numbering(&mut self, ordered: bool, start: u64) -> usize {
        let id = self.numberings.len() + 1;
        self.numberings.push((id, if ordered { 2 } else { 1 }, start));
        id
    }

    fn code_block(&mut self, code: &str) {
        let code = code.strip_suffix('\n').unwrap_or(code);
        let mut cell = TableCell::new()
            .shading(Shading::new().fill(CODE_FILL))
            .width(BODY_WIDTH_DXA, WidthType::Dxa);
        for line in code.split('\n') {
            cell = cell.add_paragraph(Paragraph::new().add_run(code_run(line)));
        }
        let table = Table::new(vec![TableRow::new(vec![cell])])
            .set_grid(vec![BODY_WIDTH_DXA])
            .width(BODY_WIDTH_DXA, WidthType::Dxa);
        self.flush_para();
        self.emit(Block::Table(table));
        // Separación después del recuadro.
        self.emit(Block::Para(Paragraph::new()));
    }

    fn image(&mut self, dest: &str, alt: &str) {
        let pic = dest
            .strip_prefix(ATT)
            .and_then(|name| attachment_file(self.attachments, name))
            .and_then(|path| fs::read(path).ok())
            .and_then(|bytes| {
                let size = imagesize::blob_size(&bytes).ok()?;
                // Pic::new decodifica la imagen; si el formato no le gusta, no se rompe la exportación.
                let pic = std::panic::catch_unwind(|| Pic::new(&bytes)).ok()?;
                let (w, h) = (size.width as u32, size.height as u32);
                let (w, h) = if w > MAX_IMAGE_PX { (MAX_IMAGE_PX, h * MAX_IMAGE_PX / w.max(1)) } else { (w, h) };
                Some(pic.size(w * 9525, h * 9525))
            });
        match pic {
            Some(pic) => self.push_run(Run::new().add_image(pic)),
            None => {
                let run = self.styled(Run::new().add_text(format!("[{}]", if alt.is_empty() { dest } else { alt })));
                self.push_run(run);
            }
        }
    }

    fn event(&mut self, ev: Event) {
        match ev {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(t) => self.text(&t),
            Event::Code(t) => {
                let run = code_run(&t).shading(Shading::new().fill(CODE_FILL));
                self.push_run(run);
            }
            Event::Html(t) | Event::InlineHtml(t) => {
                let plain = strip_tags(&t);
                if !plain.trim().is_empty() {
                    self.text(plain.trim_end_matches('\n'));
                }
            }
            // Un Enter es un salto de línea, igual que en la vista previa (breaks: true en markdown.ts).
            Event::SoftBreak | Event::HardBreak => self.push_run(Run::new().add_break(BreakType::TextWrapping)),
            Event::Rule => {
                self.flush_para();
                let p = Paragraph::new()
                    .align(AlignmentType::Center)
                    .add_run(Run::new().add_text("———").color("8C959F"));
                self.emit(Block::Para(p));
            }
            Event::TaskListMarker(done) => self.text(if done { "☑ " } else { "☐ " }),
            _ => {}
        }
    }

    fn start(&mut self, tag: Tag) {
        match tag {
            Tag::Paragraph => {}
            Tag::Heading { level, .. } => {
                self.flush_para();
                self.heading = Some(level as usize);
            }
            Tag::BlockQuote(_) => {
                self.flush_para();
                self.quote += 1;
            }
            Tag::CodeBlock(_) => {
                self.flush_para();
                self.code = Some(String::new());
            }
            Tag::List(start) => {
                self.flush_para();
                let id = self.new_numbering(start.is_some(), start.unwrap_or(1));
                self.lists.push(id);
            }
            Tag::Item => {
                self.flush_para();
                self.item_needs_bullet = true;
            }
            Tag::Emphasis => self.italic += 1,
            Tag::Strong => self.bold += 1,
            Tag::Strikethrough => self.strike += 1,
            Tag::Link { dest_url, .. } => {
                let url = dest_url.to_string();
                self.link = Some(if url.starts_with('@') {
                    LinkKind::Internal
                } else {
                    LinkKind::External(url, Vec::new())
                });
            }
            Tag::Image { dest_url, .. } => self.image = Some((dest_url.to_string(), String::new())),
            Tag::Table(_) => {
                self.flush_para();
                self.table = Some(TableState::default());
            }
            Tag::TableHead => {
                if let Some(t) = &mut self.table {
                    t.in_head = true;
                }
            }
            Tag::TableRow | Tag::TableCell => {}
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Paragraph => self.flush_para(),
            TagEnd::Heading(_) => {
                self.flush_para();
                self.heading = None;
            }
            TagEnd::BlockQuote(_) => {
                self.flush_para();
                self.quote = self.quote.saturating_sub(1);
            }
            TagEnd::CodeBlock => {
                if let Some(code) = self.code.take() {
                    self.code_block(&code);
                }
            }
            TagEnd::List(_) => {
                self.flush_para();
                self.lists.pop();
            }
            TagEnd::Item => self.flush_para(),
            TagEnd::Emphasis => self.italic = self.italic.saturating_sub(1),
            TagEnd::Strong => self.bold = self.bold.saturating_sub(1),
            TagEnd::Strikethrough => self.strike = self.strike.saturating_sub(1),
            TagEnd::Link => {
                if let Some(LinkKind::External(url, runs)) = self.link.take() {
                    let mut link = Hyperlink::new(url, HyperlinkType::External);
                    for r in runs {
                        link = link.add_run(r.color("1155CC").underline("single"));
                    }
                    self.ensure_para();
                    let p = self.para.take().unwrap_or_else(Paragraph::new);
                    self.para = Some(p.add_hyperlink(link));
                }
            }
            TagEnd::Image => {
                if let Some((dest, alt)) = self.image.take() {
                    self.image(&dest, &alt);
                }
            }
            TagEnd::TableCell => {
                self.flush_para();
                if let Some(t) = &mut self.table {
                    let cell = std::mem::take(&mut t.cell);
                    t.row.push(cell);
                }
            }
            TagEnd::TableHead | TagEnd::TableRow => {
                if let Some(t) = &mut self.table {
                    let row = std::mem::take(&mut t.row);
                    let head = t.in_head;
                    t.rows.push((head, row));
                    t.in_head = false;
                }
            }
            TagEnd::Table => {
                if let Some(t) = self.table.take() {
                    let cols = t.rows.iter().map(|(_, r)| r.len()).max().unwrap_or(1).max(1);
                    let w = BODY_WIDTH_DXA / cols;
                    let rows = t
                        .rows
                        .into_iter()
                        .map(|(head, cells)| {
                            TableRow::new(
                                cells
                                    .into_iter()
                                    .map(|paras| {
                                        let mut c = TableCell::new().width(w, WidthType::Dxa);
                                        if head {
                                            c = c.shading(Shading::new().fill(CODE_FILL));
                                        }
                                        for p in paras {
                                            c = c.add_paragraph(p);
                                        }
                                        c
                                    })
                                    .collect(),
                            )
                        })
                        .collect();
                    self.emit(Block::Table(Table::new(rows).set_grid(vec![w; cols])));
                    self.emit(Block::Para(Paragraph::new()));
                }
            }
            _ => {}
        }
    }

    fn finish(mut self) -> Docx {
        self.flush_para();
        let fonts = RunFonts::new().ascii("Arial").hi_ansi("Arial").cs("Arial");
        let mut docx = Docx::new()
            .page_size(11906, 16838)
            .page_margin(docx_rs::PageMargin::new().top(1134).bottom(1134).left(1134).right(1134))
            .default_fonts(fonts)
            .default_size(22)
            // Google Docs reconoce estos estilos como Título 1/2/3.
            .add_style(Style::new("Heading1", StyleType::Paragraph).name("heading 1").size(40).bold().outline_lvl(0))
            .add_style(Style::new("Heading2", StyleType::Paragraph).name("heading 2").size(32).bold().outline_lvl(1))
            .add_style(Style::new("Heading3", StyleType::Paragraph).name("heading 3").size(26).bold().outline_lvl(2));
        // Viñetas (1) y numeración (2), seis niveles.
        let bullets = ["•", "◦", "▪", "•", "◦", "▪"];
        let mut abs_bullet = AbstractNumbering::new(1);
        let mut abs_decimal = AbstractNumbering::new(2);
        for lvl in 0..6usize {
            let indent = Some(720 * (lvl as i32 + 1));
            abs_bullet = abs_bullet.add_level(
                Level::new(lvl, Start::new(1), NumberFormat::new("bullet"), LevelText::new(bullets[lvl]), LevelJc::new("left"))
                    .indent(indent, Some(SpecialIndentType::Hanging(360)), None, None),
            );
            abs_decimal = abs_decimal.add_level(
                Level::new(lvl, Start::new(1), NumberFormat::new("decimal"), LevelText::new(format!("%{}.", lvl + 1)), LevelJc::new("left"))
                    .indent(indent, Some(SpecialIndentType::Hanging(360)), None, None),
            );
        }
        docx = docx.add_abstract_numbering(abs_bullet).add_abstract_numbering(abs_decimal);
        for (id, abs, start) in &self.numberings {
            let mut n = Numbering::new(*id, *abs);
            if *abs == 2 {
                n = n.add_override(LevelOverride::new(0).start(*start as usize));
            }
            docx = docx.add_numbering(n);
        }
        for b in self.blocks {
            docx = match b {
                Block::Para(p) => docx.add_paragraph(p),
                Block::Table(t) => docx.add_table(t),
            };
        }
        docx
    }
}

/// Markdown -> .docx (bytes). Pensado para subir a Google Drive y abrir como Google Doc.
pub fn markdown_to_docx(md: &str, attachments: &Path) -> Result<Vec<u8>, String> {
    let mut b = DocxBuilder::new(attachments);
    let opts = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    for ev in Parser::new_ext(md, opts) {
        b.event(ev);
    }
    let mut buf = std::io::Cursor::new(Vec::new());
    b.finish().build().pack(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixtures() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/test")
    }

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("warnotes-export-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    /// Texto de word/document.xml dentro del .docx (es un zip).
    fn document_xml(docx: &[u8]) -> String {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(docx)).unwrap();
        let mut f = zip.by_name("word/document.xml").unwrap();
        let mut s = String::new();
        std::io::Read::read_to_string(&mut f, &mut s).unwrap();
        s
    }

    #[test]
    fn markdown_copies_attachments_and_unlinks_internal() {
        let out_dir = tmp("md");
        let body = "# T\n\n![d](@attachment/diagrama-joins.png)\n\nVer [Subconsultas](@note/Subconsultas.md) y [web](https://x.y).\n";
        export_markdown(body, &fixtures().join("attachments"), &out_dir.join("Mi nota.md")).unwrap();
        let md = fs::read_to_string(out_dir.join("Mi nota.md")).unwrap();
        assert!(md.contains("![d](Mi%20nota%20files/diagrama-joins.png)"), "{md}");
        assert!(md.contains("Ver Subconsultas y [web](https://x.y)."), "{md}");
        assert_eq!(unlink_internal("[a](@note/Nota (2).md) y [b](@tag/x)."), "a y b.");
        assert_eq!(name_end("foto%20(2).png) sigue"), "foto%20(2).png".len());
        assert_eq!(name_end("foto.png)"), "foto.png".len());
        assert_eq!(name_end("foto (2).png"), "foto".len(), "un espacio sin codificar corta, como en Markdown");
        assert!(out_dir.join("Mi nota files/diagrama-joins.png").is_file());
        fs::remove_dir_all(&out_dir).unwrap();
    }

    #[test]
    fn html_embeds_images_and_escapes_title() {
        let html = standalone_html("A <b> & B", "<p><img src=\"@attachment/diagrama-joins.png\" alt=\"x\"></p>", &fixtures().join("attachments"));
        assert!(html.contains("<title>A &lt;b&gt; &amp; B</title>"));
        assert!(html.contains("src=\"data:image/png;base64,"));
        assert!(!html.contains("@attachment/"));
        assert!(html.contains("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; media-src data:;"));
        // Un adjunto que no existe queda como estaba (no rompe).
        let html = standalone_html("t", "<img src=\"@attachment/no-existe.png\">", &fixtures().join("attachments"));
        assert!(html.contains("@attachment/no-existe.png"));
    }

    #[test]
    fn docx_has_headings_code_box_lists_links_and_images() {
        let md = "# Título\n\nTexto **negrita** y `inline`.\n\n```bash\nsudo lvextend -L +10G /dev/vg/lv\n  echo \"indentado\"\n```\n\n- uno\n- dos\n  1. a\n\n[link](https://example.com) y [nota](@note/X.md)\n\n![img](@attachment/diagrama-joins.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
        let bytes = markdown_to_docx(md, &fixtures().join("attachments")).unwrap();
        let xml = document_xml(&bytes);
        assert!(xml.contains("Heading1"));
        assert!(xml.contains("sudo lvextend -L +10G /dev/vg/lv"));
        assert!(xml.contains("  echo &quot;indentado&quot;") || xml.contains("  echo \"indentado\""), "espacios del código");
        assert!(xml.contains(CODE_FILL));
        assert!(xml.contains(MONO));
        assert!(xml.contains("w:numId"));
        assert!(xml.contains("w:hyperlink"));
        assert!(xml.contains(">nota<"), "link interno como texto");
        assert!(xml.contains("w:drawing"), "imagen incrustada");
        assert!(xml.matches("<w:tbl>").count() >= 2, "recuadro de código + tabla");
    }

    #[test]
    fn decodes_percent_and_rejects_traversal() {
        assert_eq!(percent_decode("a%20b%C3%B1.png"), "a bñ.png");
        assert!(attachment_file(&fixtures().join("attachments"), "../notes/Joins en SQL.md").is_none());
    }
}
