<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="128" alt="WarNotes icon: a riveted steel plate with a forged W">
</p>

<h1 align="center">WarNotes</h1>

<p align="center">
  <b>Field notes for the people who keep systems running.</b><br>
  A Markdown notebook built by a sysadmin, for sysadmins and everyone who works in IT.
</p>

<p align="center">
  <img src="docs/screenshots/hero.png" alt="WarNotes: a runbook open in the default theme">
</p>

## Contents

- [No over-engineering](#no-over-engineering) · [Your notes stay yours](#your-notes-stay-yours)
- [What it does](#what-it-does): [Search](#search-that-finds-what-you-meant) ·
  [Folders](#folders-not-tag-soup) · [Images](#images-the-way-a-word-processor-does-it) ·
  [Export](#export-the-way-your-team-works) · [Your files](#your-files-handled-with-care)
- [The details](#the-details): [Typography](#typography-overpass-and-red-hat-mono) · [Themes](#themes) · [Small things](#small-things)
- [Status](#status) · [Install](#install) · [Build from source](#build-from-source) · [Tech](#tech) · [License](#license)

---

## No over-engineering

That's the whole idea, and what sets WarNotes apart. It does what a sysadmin needs from their notes (write, find,
group, attach, export) and nothing else: no plugins, no account, no AI, no dashboards, nothing to learn before you can
write a note. It isn't designed to look modern or clever; it's designed to be **robust and practical**. And it's
**yours to shape**: pick a theme, a terminal palette and your fonts, and override any color in **Customize**.

It's the runbook you open at 3 AM in the middle of an incident. It's the procedure your team follows step by step,
and the command you only need twice a year and can't afford to get wrong. It looks like a piece of equipment, not a
lifestyle app: graphite, amber, lettering from road signs and nothing that gets in the way of reading.

Use it for:

- **Procedures**: runbooks, postmortems, change requests, checklists.
- **Day-to-day work notes**: the commands, the gotchas, the "how did we fix this last time".
- **Your own notes**: tech, study, homelab or anything else, in a separate workspace with its own folder.

Everything is stored as plain Markdown files in a folder you choose, so your notes outlive any app, including this one.

## Your notes stay yours

Runbooks hold hostnames, internal procedures and, sometimes, credentials. Nobody but you should be reading them.

- **Offline by design.** WarNotes works with no internet connection at all. No account, no cloud, no telemetry,
  no analytics. If it crashes, the report goes to a log file on your disk, not to a server.
- **Your notes never leave your computer.** They're plain files in the folder you pick. Where that folder lives is
  your call: local only, or inside Dropbox, Syncthing or a git repo if you want them on other machines.
- **Nothing loads from the web.** An image or video linked from the internet shows up as a link you open in your
  browser, not as something WarNotes downloads. The window itself is locked down (a strict Content Security Policy)
  so it can't connect anywhere, not even by mistake, and exported HTML and PDF files don't either.

> **The one exception: updates.** Installed from a release package, WarNotes asks GitHub whether there's a newer
> version when it opens (and every 12 hours if it stays open). It's a plain download of a small file (`latest.json`)
> that carries nothing about you or your notes. Updates are bug fixes, stability work and new features; each one is
> signed, nothing is installed until you click **Update and restart**, and you can turn the check off in
> **Preferences → General**. With it off, WarNotes opens no network connections at all. Check it yourself:
> [`scripts/net-audit.sh`](scripts/net-audit.sh) traces every network call the app and its web view make.

## What it does

### Search that finds what you meant

<img src="docs/screenshots/search.png" alt="Search results with highlighted matches, folder and date">

- **Ranked results** (BM25, powered by Tantivy) instead of "every note that contains the letters".
- **Forgiving**: accent-insensitive and typo tolerant. `rolback` finds *rollback*.
- **Operators**: `"exact phrase"`, `-exclude`, `folder:linux`, `title:lvm`, and the last word matches as you type.
- **Context on every result**: which folder the note lives in and its date. The "storage" note from a course and the
  "storage" note from work never get mixed up.

### Folders, not tag soup

<img src="docs/screenshots/folders.png" alt="Folder picker: a checklist of nested folders">

Nested tags become a real folder tree: `Linux/Storage` shows up as **Linux › Storage**. A note can live in several
folders at once, folders can be empty, and notes can be dragged into a manual order.

Reorganizing hundreds of notes is a drag, not a chore: select with Ctrl/Shift+click, drop them on a folder and choose
**Move here** or **Add here too**. Right-click a folder to rename or delete it: renaming takes its notes and subfolders
along, deleting never deletes notes. Every bulk action can be undone, and moving a note never changes its modified date.

### Images, the way a word processor does it

<img src="docs/screenshots/demo.gif" alt="Dragging a graph onto a note, pasting a terminal screenshot with Ctrl+V and resizing an image by dragging its corner">

<sub>Recorded from the real app. The pointer and the dragged file are drawn on top.</sub>

- In Edit mode, **drag a file** from your desktop onto the note or **paste a screenshot** with `Ctrl+V`. WarNotes copies
  it next to your notes (never overwriting another file) and writes the Markdown for you. Outside Edit mode nothing
  is added: your text only changes when you're editing it.
- **Resize with the mouse**: hover an image and press **Resize** (or double-click it), drag a corner, then **Apply**.
  Nothing changes until you apply, and in Edit mode `Ctrl+Z` undoes it. No HTML by hand: the result is a plain
  `<img width="361">` in the Markdown, so nothing proprietary ends up in your notes.
- **Videos** play inline, and the 📎 button lists every attachment of the note.

### Export the way your team works

- **Word / Google Docs (.docx)**: headings, lists, tables and code blocks survive the upload to Drive. Bash stays in
  a shaded monospace block.
- **PDF**, **single-file HTML** with the images inside, and **Markdown** with its attachments in a folder next to it.

### Your files, handled with care

- **Atomic, self-verifying writes**: temp file, fsync, rename. Before writing, WarNotes parses the result back and
  checks that only what you changed actually changed. If it didn't, nothing is written.
- **No silent overwrites**: if a note changed on disk while you were editing it (another device, another editor),
  WarNotes refuses to save over it and tells you.
- **Deleting is recoverable**: notes go to the app's Trash, and permanent deletion (one note or a whole selection)
  goes to your system trash.
- **Workspaces**: Work and Personal, each its own folder, switched from the sidebar.
- **Sync is up to you**: Dropbox, Syncthing, git or nothing. WarNotes just reads and writes files.

## The details

The small things are the point.

### Typography: Overpass and Red Hat Mono

WarNotes ships **Overpass** for reading and for the interface, and **Red Hat Mono** for code. Both are bundled inside
the app, so nothing is downloaded from the internet.

- Overpass is based on **Highway Gothic**, the typeface of US road signs, which the Federal Highway Administration
  drew to be read at long distances and at road speeds
  ([Wikipedia](https://en.wikipedia.org/wiki/Highway_Gothic)).
- It was designed by Delve Withrington with Dave Bailey, Thomas Jockin, Alan Dague-Greene and Aaron Bell between 2011
  and 2021, for screens and user interfaces ([Wikipedia](https://en.wikipedia.org/wiki/Overpass_(typeface))).
  Red Hat and Google Fonts sponsored it ([RedHatOfficial/Overpass](https://github.com/RedHatOfficial/Overpass)).
- Red Hat Mono belongs to the typeface Jeremy Mickel (MCKL) drew for Red Hat's identity, also inspired by Highway
  Gothic. The monospaced family was added in 2021 ([RedHatOfficial/RedHatFont](https://github.com/RedHatOfficial/RedHatFont)).
- Both are open source under the SIL Open Font License.

Road signs are made to be read at a glance, at speed. So is a runbook at 3 AM.

Prefer something else? **Customize → Fonts** lets you pick the text and the code font separately, each card written
in its own face. Also bundled: **B612** and **B612 Mono**, commissioned by Airbus for cockpit displays
([polarsys/b612](https://github.com/polarsys/b612)), **Inter**, **Atkinson Hyperlegible** (sans and mono),
**JetBrains Mono**, or your system font.

### Themes

<img src="docs/screenshots/themes.png" alt="The themes side by side">

| Theme | Character |
|---|---|
| **Default** | Graphite and amber, like an equipment panel |
| **War** | Desert camo: sand and khaki pages, olive drab, code blocks in dark green. A nod to the name |
| **CIA** | Navy, parchment and gold, like a classified dossier |
| **KGB** | Black and dark candy red, like a cold war file |
| **Dark** / **Light** | Neutral, for long reading sessions |
| **Sepia** | Warm paper and brown ink, like an e-reader. Easy on the eyes for long reads |
| **Aero** / **Aero Dark** | Glossy blue, straight out of the late-2000s desktop |
| **Zune** | Glossy black and orange, like the Zune desktop theme for Windows XP |
| **Custom** | Pick a base, a terminal palette and fonts, and override any color |

The custom profile starts from real terminal palettes: **xterm, Tango, Linux console, Solarized, Pastel, Dracula,
Gruvbox and Nord**. From there you can override each color role, with a live preview.

### Small things

- **The icon**: a riveted steel plate with a forged W that breaks out of its frame.
- **Quiet by design**: a few buttons for what you do every day; everything else lives in a classic menu bar. The
  status bar shows only when the note was created and last modified.
- **Keyboard first**: `Ctrl+N` new note, `Ctrl+Shift+N` new folder, `Ctrl+F` search, `Ctrl+P` jump to a note by title, `Ctrl+E` edit, `Ctrl+S` save and close, `Ctrl+Shift+T`
  folders, `Ctrl+Alt+S` edit with the preview beside it. `F1` lists them all; a classic menu bar (`Alt+F`, `Alt+E`…) has the rest.
- **Code blocks copy in one click**: the button at the top right of each block, ready to paste in a terminal.
- **Closing never loses a keystroke**: quitting or closing the window saves the note you're typing first.
- **Focus**: hide the sidebar or the list, resize the columns, and the layout is remembered.

## Status

**1.0.** It runs daily on Linux (Fedora, GNOME). Next up:

- [x] Bulk actions: select many notes, drag them to a folder, undo
- [x] Menu bar, preferences, keyboard shortcuts list
- [x] Quick open
- [x] Release packages (rpm, deb, AppImage)
- [ ] Rename and merge folders
- [ ] iPhone build

## Install

Download the file for your Linux from the [latest release](https://github.com/lauch4/warnotes/releases/latest):

| Your system | File | Install |
|---|---|---|
| Fedora | `WarNotes-<version>-1.x86_64.rpm` | `sudo dnf install ./WarNotes-*.x86_64.rpm` |
| Ubuntu 22.04+, Debian 12+ and derivatives (Linux Mint, Pop!_OS) | `WarNotes_<version>_amd64.deb` | `sudo apt install ./WarNotes_*_amd64.deb` |
| Any other distro from 2022 on (glibc 2.35+) | `WarNotes_<version>_amd64.AppImage` | `chmod +x WarNotes_*.AppImage`, then run it |

The rpm and the deb add WarNotes to your app menu and install what it needs (WebKitGTK). To check a
download: `sha256sum -c SHA256SUMS --ignore-missing`. To uninstall: `sudo dnf remove war-notes` or
`sudo apt remove war-notes`; your notes stay where they are.

**Updates** (from 1.1.0): when a new version is out, WarNotes shows a notice; **Update and restart**
downloads it, checks its signature and installs it (the rpm and the deb ask for your password, like any
system update). Help → Check for Updates looks right away, and Preferences → General turns the automatic
check off. WarNotes only asks GitHub for the latest version; it sends nothing about you or your notes.

### From source, for your user

No root needed:

```bash
scripts/install.sh              # build the release and install it as a new version
scripts/install.sh --rollback   # back to the previous version
scripts/install.sh --list       # installed versions, * = active
```

Each version lives in `~/.local/opt/warnotes/releases/` and `current` points to the active one, so switching is
atomic and the last three versions are kept. Your notes and settings are never touched. WarNotes shows up in the
GNOME app menu with its icon.

## Build from source

You need the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (Rust, Node.js and the
WebKitGTK development packages on Linux).

```bash
npm install
npm run app:dev          # development build ("WarNotes Dev", its own settings): opens fixtures/work
cd src-tauri && cargo test
```

## Tech

[Tauri 2](https://tauri.app) (Rust) · React 19 + TypeScript · [CodeMirror 6](https://codemirror.net) ·
[Tantivy](https://github.com/quickwit-oss/tantivy) · markdown-it + DOMPurify · highlight.js · docx-rs

## License

[GNU General Public License v3.0 or later](LICENSE). You can use, study, change and share WarNotes;
any modified version you distribute must stay under the same license, so it can never be closed.

Bundled fonts (Overpass, Red Hat Mono, B612, Inter, Atkinson Hyperlegible, JetBrains Mono) are under the SIL Open Font License 1.1.
