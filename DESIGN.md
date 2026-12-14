---
version: alpha
name: WarNotes
description: "A desktop notes app for operations work: runbooks, procedures and commands read at 3 AM during an incident. It should look like equipment, not a lifestyle app. Graphite surfaces, amber for what is active, road-sign lettering (Overpass) for everything you read, Red Hat Mono only for code. Values below are the Default theme (data-theme=\"warnotes\"); the other themes change colors, never the type rules."

colors:
  sidebar: "#0d0f10"
  list: "#101214"
  canvas: "#131517"
  surface: "#171a1c"
  input: "#090a0b"
  hover: "#1a1e21"
  selected: "#1f2529"
  border: "#22272b"
  button: "#171a1d"
  button-border: "#2a3035"
  toolbar: "#111315"
  code-bg: "#0a0b0c"
  text: "#c4cacf"
  text-muted: "#727b83"
  heading: "#e7eaec"
  accent: "#d9a21b"
  link: "#8fb3cf"
  folder: "#8d9967"
  pin: "#c8473a"
  warn: "#d0503f"
  ok: "#79a35f"

typography:
  ui:
    fontFamily: Overpass
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: 0
  menubar:
    fontFamily: Overpass
    fontSize: 12.5px
    fontWeight: 400
    letterSpacing: 0
  button-label:
    fontFamily: Overpass
    fontSize: 12px
    fontWeight: 400
    letterSpacing: 0
  menu-header:
    fontFamily: Overpass
    fontSize: 11px
    fontWeight: 600
    letterSpacing: 0
  meta:
    fontFamily: Overpass
    fontSize: 11.5px
    fontWeight: 400
    letterSpacing: 0
  note-body:
    fontFamily: Overpass
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.65
  note-h1:
    fontFamily: Overpass
    fontSize: 1.85em
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: -0.01em
  note-h2:
    fontFamily: Overpass
    fontSize: 1.4em
    fontWeight: 700
    lineHeight: 1.25
  code:
    fontFamily: Red Hat Mono
    fontSize: 0.88em
    fontWeight: 400
  editor:
    fontFamily: Red Hat Mono
    fontSize: 14px
    fontWeight: 400
  key-hint:
    fontFamily: Red Hat Mono
    fontSize: 11px
    fontWeight: 400

rounded:
  default: 2px

spacing:
  toolbar-button-height: 28px
  toolbar-button-padding: 0 8px
  statusbar-height: 22px
  code-block-padding: 12px 14px

components:
  toolbar-button:
    backgroundColor: "{colors.button}"
    textColor: "{colors.text}"
    typography: "{typography.button-label}"
    rounded: "{rounded.default}"
    height: 28px
  toolbar-button-active:
    textColor: "{colors.accent}"
    note: "2px amber underline inside the button"
  menubar-trigger:
    textColor: "{colors.text}"
    typography: "{typography.menubar}"
  list-row-selected:
    backgroundColor: "{colors.selected}"
    note: "3px amber bar on the left edge"
  status-bar:
    backgroundColor: "{colors.toolbar}"
    textColor: "{colors.text-muted}"
    typography: "{typography.meta}"
    height: 22px
  code-block:
    backgroundColor: "{colors.code-bg}"
    typography: "{typography.code}"
    rounded: "{rounded.default}"
    note: "3px amber rule on the left; copy button at the top right (28px, border, check in accent once copied)"
  menu:
    backgroundColor: "#15181a"
    header: "{typography.menu-header}"
    keys: "{typography.key-hint}"
---

## Overview

WarNotes is where an operations person keeps runbooks, procedures and the commands they need twice a year. The
reference world is the equipment room and the road, not the startup landing page: graphite panels, an amber warning
light for whatever is active, and signage lettering made to be read at a glance, at speed.

The look comes from three decisions:

1. **One family for everything you read.** Overpass (based on Highway Gothic, the US road-sign lettering) sets the
   menus, buttons, folder names, note list, status bar and the notes themselves.
2. **Mono only where text is code.** Red Hat Mono is for code blocks, inline code, the markdown editor and shortcut
   hints. Never for labels, dates or headings.
3. **Labels are written normally.** "File", "Edit", "Created 2 Mar 2026". No forced capitals, no letter-spacing.

The structure follows the principle the getDesign reading of Linear states plainly: mono lives in code, chrome speaks
in the text face at 11–13 px, and the surface ladder (sidebar → list → canvas → surface) carries hierarchy without
shadows.

## Colors

- **Amber** (`accent`): what is active or selected. The left bar of the selected row, the pressed toolbar toggle,
  the rule on code blocks, favorites. Never a background fill for large areas.
- **Steel blue** (`link`): links in notes.
- **Olive** (`folder`): folder icons.
- **Signal red** (`pin`, `warn`): pins and destructive actions.
- Graphite ladder from `sidebar` (darkest) to `selected`. Not pure black: the floor is `#0d0f10`.

## Typography

- **Overpass** 400 / 600 / 700, plus 400 italic. 600 for small headers in menus and panels; 700 for headings and
  bold in notes.
- **Red Hat Mono** 400 / 700, plus 400 italic.
- Both bundled with @fontsource (OFL-1.1), so the app looks the same offline on any machine.
- Overpass marks nine spacing signs (`` ` `` ¨ ¯ ´ · ¸ ˆ ˚ ˜) as combining marks, and the text engine gives them zero
  width. `src/overpass-fix.css` takes those nine from Atkinson Hyperlegible Next. Keep it imported right after the
  Overpass faces.
- Numbers that change in place (counts, sizes, zoom) use `font-variant-numeric: tabular-nums`.

## Themes

Default, War, CIA, KGB and Sepia share these type rules (Overpass + Red Hat Mono). Dark, Light, Aero, Aero Dark and
Zune keep their own faces on purpose (the desktop's font with JetBrains Mono, Segoe UI, Tahoma). A user's pick in Customize → Fonts overrides `--font-ui` and
`--font-mono` in any theme.

## Do's and Don'ts

### Do

- Write every label in sentence case, as the user will read it.
- Keep amber for one job: what is active.
- Use the surface ladder and 1px borders for hierarchy.
- Keep shortcut hints in mono (`Ctrl+N`): they are things you type.
- Check new UI in at least Default and one light theme (Sepia).

### Don't

- Don't set labels, dates or status in monospaced capitals with letter-spacing (tried until 1.5, read as generated).
- Don't use IBM Plex, Inter, Space Grotesk, Geist or Roboto as a theme default.
- Don't use Overpass Mono: its hyphen reads like a dash, so `-sk` and `--since` look wrong.
- Don't add drop shadows to panels or rounded corners above 2px in the console themes.
- Don't add fade-ins or motion to panels; feedback on what the user does is enough.
- Don't mention the app this one replaces anywhere in the interface.

## Known gaps

- UI copy still uses middle dots as separators in a few places (tooltips, sort menu, bulk panel).
- Screenshots in `docs/screenshots` must be regenerated after visual changes (`scripts/screenshots.sh`, in Xvfb).
