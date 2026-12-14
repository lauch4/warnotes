# Changelog

All notable changes to WarNotes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Interface text reads as plain sentences instead of pieces joined by `·`: the sort menu, tooltips,
  messages and Preferences. The selection panel lists one shortcut per line.

## [1.6.0] - 2026-12-14

### Added

- **Rename and delete folders** from their right-click menu. Renaming rewrites the folder on every
  note in it and in its subfolders; with `/` you can move it inside another folder. If a folder with
  that name already exists (ignoring capitals and accents), the two become one, under the existing
  name. Deleting only removes the folder: its notes stay in All Notes and in their other folders, and
  a folder with notes asks first. Dates don't change, the manual order follows the folder, and both
  can be undone with Ctrl+Z.
- **File → Open Containing Folder** shows the open note in your file manager (it was already in the
  note's right-click menu).
- **Copy button on code blocks.** The button at the top right of a code block copies it as it is,
  without the trailing newline, ready to paste in a terminal. Exported HTML and PDF don't carry it.
- **Delete permanently, in bulk, from the Trash.** Select notes there (Ctrl+A selects them all) and
  delete them at once, after one confirmation. Like a single note, they go to your system trash.

### Changed

- **New folders go to the top level unless you say otherwise.** In the new folder box (the button
  above the note list, File → New Folder… or the new **Ctrl+Shift+N**, which works from anywhere,
  the editor included), Enter creates it at the top level and Ctrl+Enter inside the folder you're
  standing on. Before, it always went inside the folder you were in, and the top level meant going
  to All Notes first.
- **Ctrl+Alt+S works from the preview too**: it opens the editor already in split view, one key
  instead of two. While editing it still turns the split on and off. Same for Edit → Split View.
- **New lettering.** The default, War, CIA, KGB and Sepia themes now use **Overpass**, based on the
  lettering of US road signs, with **Red Hat Mono** for code. Menus, buttons, folder names and the
  status bar are written normally instead of in spaced-out capitals. IBM Plex is gone; if you had
  picked it in Customize → Fonts, you get the theme's font.
- **Ctrl+Shift+B** puts exactly the selected text inside the ```` ```bash ```` block. Select a
  command in the middle of a sentence and the text before and after it stays on its own lines.
  Before, it wrapped the whole lines.

### Fixed

- Choosing a view in the sidebar (All Notes, a folder, Favorites…) shows the note list from the
  top, also when you click the view you're already in. Before, the list kept the scroll of the
  previous view and could open halfway down. The open note stays open.

## [1.5.0] - 2026-12-04

### Added

- **Ctrl+Shift+B** in the editor inserts a ```` ```bash ```` code block with the cursor inside. On a
  line with text it goes below; with lines selected, it wraps them. Listed in F1.

### Fixed

- On keyboards where ` is a dead key (Latin American, Spanish and others, on Linux), it now types
  at once, like any other key. Before, it stayed underlined waiting for the next key, so ```` ``` ````
  took extra presses and the key after it could be swallowed. The other dead keys still work
  (´ + a gives á); only composing à with ` no longer does.

## [1.4.0] - 2026-12-02

### Changed

- WarNotes opens much faster with many notes. Time until your notes are on screen, in our tests:
  2,000 notes 0.75 s (was 1.5 s), 10,000 notes 0.9 s (was 12 s). With a few dozen notes it was
  already under a second and stays there.
- The note list only draws the rows you can see, so scrolling, selecting and saving stay fast
  with thousands of notes.
- Notes are read in parallel when a workspace opens, and the search index is built in the
  background. A search typed right away waits for it instead of failing.

## [1.3.0] - 2026-11-30

### Added

- Right-click a note (in the list or in search results) → **Open Containing Folder**: shows the
  file in your file manager. Right-click a folder → **Open Notes Folder**.
- Right-click notes or a folder → **Move to workspace**: the files and the attachments they use
  move to the other workspace. Every copy is checked, nothing is overwritten, the originals go to
  the system Trash, and it can be undone.
- Search results can be dragged onto a folder.
- If a note can't be saved (full disk, changed elsewhere) when you leave it or close WarNotes, its
  text is kept in a recovery file and you're told where.
- `scripts/net-audit.sh`: traces every network call, to check what the README says.

### Changed

- A single Enter is a line break in the preview and in exports, as it looks while writing.
- In the editor, heading `#` marks and code fences are red in every theme.

### Fixed

- Dragging notes onto a folder in a long sidebar: the list no longer runs away from the pointer.
- Undo no longer survives switching workspaces (it could change same-named notes there), and what
  you were typing is saved, and its file renamed, before the switch.
- Marking a favorite, changing a folder or attaching a file while the note had changed on disk
  could make the next save overwrite the newer version.
- Text typed while a note was being reloaded could be lost.
- Notes titled like `0x80070005` or `.inf`, or with very long non-Latin titles, can be saved.
- Resizing or exporting images with parentheses in their name (`photo (2).png`).
- Saving keeps the file's permissions (a `chmod 600` note stays private).
- Shift+click selects the right range in search results.
- Switching themes repaints the whole window at once.

## [1.2.1] - 2026-11-27

### Fixed

- A linked web image (a badge like `[![build](…)](…)`) keeps its link.
- A video with a local attachment and a web fallback plays the attachment instead of becoming a
  link; a `<picture>` with a web source shows its local image.
- Web images on `ftp://` no longer promise a click that does nothing, and an empty `alt` falls
  back to the image title.
- Videos and audio in exported HTML play again (they were blocked by the export's security
  policy) and carry their real file type.

## [1.2.0] - 2026-11-27

### Added

- Three new themes: **CIA** (navy, parchment and gold), **KGB** (black and dark candy red) and
  **Sepia** (warm paper and brown ink, like an e-reader).

### Changed

- The **OG** theme is now called **Zune**. If you were using it, it stays selected.

## [1.1.1] - 2026-11-26

### Security

- WarNotes never loads anything from the internet to show a note: images, videos and audio
  linked from the web appear as a link that opens in your browser. A strict Content Security
  Policy blocks any other connection from the window, and exported HTML and PDF files load
  nothing from the web either.
- The window can't be navigated to a web page (a link dropped onto it, for example).

### Changed

- Preferences → General explains what the update check sends: only a request for the latest
  version number.

## [1.1.0] - 2026-11-26

### Added

- In-app updates: WarNotes tells you when a new version is out and installs it with one click,
  then restarts. Only signed packages from the release page are accepted. Help → Check for
  Updates looks right away; Preferences → General turns the automatic check off.
  Coming from 1.0.x, install 1.1.0 by hand once; after that it updates itself.

## [1.0.1] - 2026-11-26

### Fixed

- A bug in one action shows an error instead of freezing or closing the app; the details go
  to `crash.log` (`~/.local/share/app.warnotes/logs/`).
- Opening WarNotes again brings the open window to the front instead of starting a second copy
  that would write the same notes.
- The window appears already drawn (no white flash), and closing never hangs: it saves first,
  and closes anyway if the window stops answering.
- Packages are built on Ubuntu 22.04: they now install on Ubuntu 22.04+, Debian 12+ and
  Fedora (1.0.0 needed glibc 2.39 or newer).

## [1.0.0] - 2026-11-25

First version: everything below is new.

### Notes and folders

- Plain Markdown files with YAML front matter: readable and editable with any editor.
- Folders come from nested tags (`Linux/Storage` → Linux › Storage); a note can live in several.
- Several workspaces (Work, Personal…), each one a folder on disk.
- New note and new folder are created in the folder you're standing on.
- Multi-select, drag notes onto a folder to move them or add them there too, undo with Ctrl+Z.
- Favorites, pinned notes, manual order per folder, trash.

### Writing and reading

- Editor (CodeMirror 6) with autosave and split view; closing or quitting saves first.
- Paste or drop images, attach any file, resize images by double-clicking them.
- A note's index links (`[Setup](#setup)`) jump to their heading.
- Syntax highlighting for the languages of daily sysadmin and DevOps work.
- Export to PDF, HTML, Markdown and Word/Google Docs (.docx).

### Finding things

- Full-text search (Tantivy): accent- and case-insensitive, typo-tolerant, with `"phrases"`,
  `-exclude`, `folder:` and `title:`; each result shows its folders and date.
- Quick Open (Ctrl+P): jump to a note by its title.

### Interface

- Themes: Default, War, Dark, Light, Aero, Aero Dark, OG, and a custom theme built from a
  terminal-style palette.
- Bundled fonts for text and code, note text size and interface zoom.
- Classic menu bar, Preferences (Ctrl+,) and a keyboard shortcuts list (F1).
- Narrow windows: panes shrink, then hide.
- A five-step getting-started tour on first launch (Help → Getting Started shows it again).

[Unreleased]: https://github.com/lauch4/warnotes/compare/v1.6.0...HEAD
[1.6.0]: https://github.com/lauch4/warnotes/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/lauch4/warnotes/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/lauch4/warnotes/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/lauch4/warnotes/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/lauch4/warnotes/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/lauch4/warnotes/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/lauch4/warnotes/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/lauch4/warnotes/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/lauch4/warnotes/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/lauch4/warnotes/tree/v1.0.0
