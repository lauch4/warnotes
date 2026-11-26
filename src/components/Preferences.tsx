import { useEffect, useRef, type ReactNode } from "react";
import { Keyboard, Palette, SlidersHorizontal, Type, X } from "lucide-react";
import { CODE_FONTS, TEXT_FONTS } from "../lib/fonts";
import type { CustomTheme } from "../lib/palettes";
import type { DropAction, Prefs, PrefsTab } from "../lib/prefs";
import { THEMES, type ThemeChoice, type ThemePreview } from "../lib/types";
import { CustomThemeEditor } from "./CustomThemeEditor";
import { FontCards } from "./FontCards";
import { ShortcutsList } from "./Shortcuts";
import { NOTE_FONT, SizeRow, UI_ZOOM, clampFont, clampZoom } from "./TextSize";

interface Props {
  tab: PrefsTab;
  onTab: (t: PrefsTab) => void;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  theme: ThemeChoice;
  onTheme: (t: ThemeChoice) => void;
  /** Elegir "Custom": arranca desde el tema actual. */
  onStartCustom: () => void;
  custom: CustomTheme;
  customLabel: string;
  onCustom: (c: CustomTheme) => void;
  noteFont: number;
  uiZoom: number;
  onNoteFont: (px: number) => void;
  onUiZoom: (z: number) => void;
  onClose: () => void;
  /** Cómo se instaló esta copia, si se actualiza sola (Startup.updates). */
  updates: string | null;
}

const TABS: { id: PrefsTab; label: string; icon: ReactNode }[] = [
  { id: "general", label: "General", icon: <SlidersHorizontal size={15} /> },
  { id: "appearance", label: "Appearance", icon: <Palette size={15} /> },
  { id: "fonts", label: "Fonts & size", icon: <Type size={15} /> },
  { id: "shortcuts", label: "Shortcuts", icon: <Keyboard size={15} /> },
];

const DROP: { value: DropAction; label: string; hint: string }[] = [
  { value: "ask", label: "Ask every time", hint: "A popup lets you choose Move or Add" },
  { value: "move", label: "Move them", hint: "They leave the folder you dragged them from" },
  { value: "add", label: "Add them", hint: "They stay where they are and also show up there" },
];

/** Miniatura de un tema: sidebar, barra y una nota con su color de acento. */
function Mini({ p }: { p: ThemePreview }) {
  return (
    <span className="theme-mini" aria-hidden>
      <span className="tm-side" style={{ background: p.sidebar }} />
      <span className="tm-body" style={{ background: p.main }}>
        <span className="tm-bar" style={{ background: p.toolbar }} />
        <span className="tm-line tm-title" style={{ background: p.text }} />
        <span className="tm-line" style={{ background: p.text }} />
        <span className="tm-line short" style={{ background: p.text }} />
        <span className="tm-accent" style={{ background: p.accent }} />
      </span>
    </span>
  );
}

function General({ prefs, onPrefs, updates }: Pick<Props, "prefs" | "onPrefs" | "updates">) {
  return (
    <>
      <h3>General</h3>
      <h5>When you drop notes on a folder</h5>
      <div className="pref-choices">
        {DROP.map((d) => (
          <label key={d.value} className={`pref-choice${prefs.dropAction === d.value ? " selected" : ""}`}>
            <input type="radio" name="dropAction" checked={prefs.dropAction === d.value} onChange={() => onPrefs({ ...prefs, dropAction: d.value })} />
            <span>
              <strong>{d.label}</strong>
              <small>{d.hint}</small>
            </span>
          </label>
        ))}
      </div>
      <p className="muted pref-note">Either way, Ctrl+Z or Undo in the notice takes it back. Dates never change.</p>
      <h5>Updates</h5>
      {updates ? (
        <>
          <label className={`pref-choice${prefs.checkUpdates ? " selected" : ""}`}>
            <input type="checkbox" checked={prefs.checkUpdates} onChange={(e) => onPrefs({ ...prefs, checkUpdates: e.target.checked })} />
            <span>
              <strong>Check for updates when WarNotes opens</strong>
              <small>
                It only asks GitHub for the latest version number; your notes never leave this computer. Nothing is
                installed until you choose Update.
              </small>
            </span>
          </label>
          <p className="muted pref-note">Help → Check for Updates looks right away.</p>
        </>
      ) : (
        <p className="muted pref-note">This copy wasn't installed from a release package, so it updates the way you installed it.</p>
      )}
    </>
  );
}

function Appearance(p: Props) {
  // Al elegir Custom, bajar hasta sus opciones (quedan debajo de las tarjetas).
  const subRef = useRef<HTMLHeadingElement>(null);
  const wasCustom = useRef(p.theme === "custom");
  useEffect(() => {
    if (p.theme === "custom" && !wasCustom.current) subRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    wasCustom.current = p.theme === "custom";
  }, [p.theme]);
  return (
    <>
      <h3>Appearance</h3>
      <h5>Theme</h5>
      <div className="theme-grid">
        {THEMES.map((t) => (
          <button key={t.id} className={`theme-card${p.theme === t.id ? " selected" : ""}`} onClick={() => p.onTheme(t.id)}>
            <Mini p={t.preview} />
            <span className="pc-name">{t.label}</span>
            <span className="pc-hint">{t.hint}</span>
          </button>
        ))}
        <button className={`theme-card custom${p.theme === "custom" ? " selected" : ""}`} onClick={p.onStartCustom}>
          <Mini p={THEMES.find((t) => t.id === p.custom.base)?.preview ?? THEMES[0].preview} />
          <span className="pc-name">Custom</span>
          <span className="pc-hint">{p.theme === "custom" ? p.customLabel : "Your own colors, starting from the current theme"}</span>
        </button>
      </div>
      {p.theme === "custom" && (
        <>
          <h4 className="pref-sub" ref={subRef}>
            Custom theme
          </h4>
          <CustomThemeEditor value={p.custom} onChange={p.onCustom} />
        </>
      )}
    </>
  );
}

function Fonts(p: Props) {
  const { prefs, onPrefs, noteFont, uiZoom } = p;
  return (
    <>
      <h3>Fonts & size</h3>
      <p className="muted">Bundled with WarNotes: they look the same on any machine, offline. They apply to every theme.</p>
      <FontCards title="Text: notes and interface" fonts={TEXT_FONTS} value={prefs.fontText} onPick={(id) => onPrefs({ ...prefs, fontText: id })} />
      <FontCards
        title="Code: editor, code blocks and labels"
        fonts={CODE_FONTS}
        value={prefs.fontCode}
        onPick={(id) => onPrefs({ ...prefs, fontCode: id })}
      />
      <h5>Size</h5>
      <div className="ts-panel pref-sizes">
        <SizeRow
          label="Notes"
          value={`${noteFont} px`}
          onLess={() => p.onNoteFont(clampFont(noteFont - 1))}
          onMore={() => p.onNoteFont(clampFont(noteFont + 1))}
          onReset={() => p.onNoteFont(NOTE_FONT.default)}
          canLess={noteFont > NOTE_FONT.min}
          canMore={noteFont < NOTE_FONT.max}
          isDefault={noteFont === NOTE_FONT.default}
        />
        <SizeRow
          label="Interface"
          value={`${Math.round(uiZoom * 100)} %`}
          onLess={() => p.onUiZoom(clampZoom(uiZoom - UI_ZOOM.step))}
          onMore={() => p.onUiZoom(clampZoom(uiZoom + UI_ZOOM.step))}
          onReset={() => p.onUiZoom(UI_ZOOM.default)}
          canLess={uiZoom > UI_ZOOM.min + 0.001}
          canMore={uiZoom < UI_ZOOM.max - 0.001}
          isDefault={Math.abs(uiZoom - UI_ZOOM.default) < 0.001}
        />
      </div>
      <p className="muted pref-note">Interface size also with Ctrl+= / Ctrl+- / Ctrl+0.</p>
    </>
  );
}

/** File → Preferences (Ctrl+,): pestañas a la izquierda, cada sección con su lugar. */
export function Preferences(props: Props) {
  const { tab, onTab, onClose } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal prefs" role="dialog" aria-label="Preferences">
        <header className="modal-head">
          <strong>Preferences</strong>
          <span className="muted">Saved on this computer · changes apply right away</span>
          <button className="tb" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="prefs-body">
          <nav className="prefs-tabs" aria-label="Sections">
            {TABS.map((t) => (
              <button key={t.id} className={`prefs-tab${tab === t.id ? " active" : ""}`} onClick={() => onTab(t.id)}>
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </nav>
          <div className="prefs-content">
            {tab === "general" && <General prefs={props.prefs} onPrefs={props.onPrefs} updates={props.updates} />}
            {tab === "appearance" && <Appearance {...props} />}
            {tab === "fonts" && <Fonts {...props} />}
            {tab === "shortcuts" && (
              <>
                <h3>Keyboard shortcuts</h3>
                <ShortcutsList />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
