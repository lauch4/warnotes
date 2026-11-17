import { useEffect } from "react";
import { X } from "lucide-react";
import type { DropAction, Prefs } from "../lib/prefs";
import { THEMES, type ThemeChoice } from "../lib/types";
import { NOTE_FONT, SizeRow, UI_ZOOM, clampFont, clampZoom } from "./TextSize";

interface Props {
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  theme: ThemeChoice;
  customLabel: string;
  onTheme: (t: ThemeChoice) => void;
  onCustomize: () => void;
  noteFont: number;
  uiZoom: number;
  onNoteFont: (px: number) => void;
  onUiZoom: (z: number) => void;
  onClose: () => void;
}

const DROP: { value: DropAction; label: string; hint: string }[] = [
  { value: "ask", label: "Ask every time", hint: "A popup lets you choose Move or Add" },
  { value: "move", label: "Move them", hint: "They leave the folder you dragged them from" },
  { value: "add", label: "Add them", hint: "They stay where they are and also show up there" },
];

/** File → Preferences (Ctrl+,): comportamientos por defecto y apariencia. */
export function Preferences(props: Props) {
  const { prefs, onPrefs, noteFont, uiZoom, onClose } = props;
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
          <span className="muted">Saved on this computer</span>
          <button className="tb" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <section>
          <h4>Organizing</h4>
          <p className="muted">When you drop notes on a folder:</p>
          <div className="pref-choices">
            {DROP.map((d) => (
              <label key={d.value} className={`pref-choice${prefs.dropAction === d.value ? " selected" : ""}`}>
                <input
                  type="radio"
                  name="dropAction"
                  checked={prefs.dropAction === d.value}
                  onChange={() => onPrefs({ ...prefs, dropAction: d.value })}
                />
                <span>
                  <strong>{d.label}</strong>
                  <small>{d.hint}</small>
                </span>
              </label>
            ))}
          </div>
          <p className="muted pref-note">Either way, Ctrl+Z or Undo in the notice takes it back. Dates never change.</p>
        </section>

        <section>
          <h4>Appearance</h4>
          <div className="pref-row">
            <span>Theme</span>
            <select value={props.theme} onChange={(e) => props.onTheme(e.target.value as ThemeChoice)}>
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
              <option value="custom">Custom — {props.customLabel}</option>
            </select>
            <button className="tb labeled" onClick={props.onCustomize} title="Base look, color palette and fonts">
              <span className="btn-label keep">Customize…</span>
            </button>
          </div>
          <div className="ts-panel pref-sizes">
            <SizeRow
              label="Notes"
              value={`${noteFont} px`}
              onLess={() => props.onNoteFont(clampFont(noteFont - 1))}
              onMore={() => props.onNoteFont(clampFont(noteFont + 1))}
              onReset={() => props.onNoteFont(NOTE_FONT.default)}
              canLess={noteFont > NOTE_FONT.min}
              canMore={noteFont < NOTE_FONT.max}
              isDefault={noteFont === NOTE_FONT.default}
            />
            <SizeRow
              label="Interface"
              value={`${Math.round(uiZoom * 100)} %`}
              onLess={() => props.onUiZoom(clampZoom(uiZoom - UI_ZOOM.step))}
              onMore={() => props.onUiZoom(clampZoom(uiZoom + UI_ZOOM.step))}
              onReset={() => props.onUiZoom(UI_ZOOM.default)}
              canLess={uiZoom > UI_ZOOM.min + 0.001}
              canMore={uiZoom < UI_ZOOM.max - 0.001}
              isDefault={Math.abs(uiZoom - UI_ZOOM.default) < 0.001}
            />
          </div>
        </section>

        <footer className="modal-foot">
          <span className="muted">Keyboard shortcuts: F1</span>
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
