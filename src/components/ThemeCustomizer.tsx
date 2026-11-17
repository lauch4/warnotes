import { useEffect, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { PALETTES, ROLES, swatches, type CustomTheme, type RoleId } from "../lib/palettes";
import { THEMES } from "../lib/types";

interface Props {
  value: CustomTheme;
  onChange: (c: CustomTheme) => void;
  onClose: () => void;
}

/** Color actual de una variable CSS (para el selector de color, que exige #rrggbb). */
function currentColor(css: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(css).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : /^#[0-9a-f]{3}$/i.test(v) ? `#${[...v.slice(1)].map((c) => c + c).join("")}` : "#888888";
}

/** Perfil Custom: base (estructura y degradados) + paleta de terminal + ajustes finos. Se ve en vivo. */
export function ThemeCustomizer({ value, onChange, onClose }: Props) {
  // Re-render después de aplicar variables, para que los selectores muestren el color real.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setTimeout(() => setTick((n) => n + 1), 0);
    return () => window.clearTimeout(t);
  }, [value]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const setOverride = (role: RoleId, color: string | null) => {
    const overrides = { ...value.overrides };
    if (color) overrides[role] = color;
    else delete overrides[role];
    onChange({ ...value, overrides });
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal customizer" role="dialog" aria-label="Custom theme">
        <header className="modal-head">
          <strong>Custom theme</strong>
          <span className="muted">Changes apply live</span>
          <button className="tb" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <section>
          <h4>Base look</h4>
          <p className="muted">Surfaces, gradients and fonts.</p>
          <div className="seg">
            {THEMES.map((t) => (
              <button
                key={t.id}
                className={`tb${value.base === t.id ? " active" : ""}`}
                onClick={() => onChange({ ...value, base: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h4>Color palette</h4>
          <p className="muted">Like a terminal profile: bright colors on dark bases, normal ones on light bases.</p>
          <div className="palette-grid">
            <button
              className={`palette-card${value.palette === "" ? " selected" : ""}`}
              onClick={() => onChange({ ...value, palette: "" })}
            >
              <span className="pc-name">Base colors</span>
              <span className="pc-hint">The base theme's own palette</span>
            </button>
            {PALETTES.map((p) => (
              <button
                key={p.id}
                className={`palette-card${value.palette === p.id ? " selected" : ""}`}
                onClick={() => onChange({ ...value, palette: p.id })}
                title={p.hint}
              >
                <span className="pc-name">{p.label}</span>
                <span className="pc-swatches">
                  {Object.entries(swatches(p, value.base)).map(([name, color]) => (
                    <span key={name} style={{ background: color }} title={name} />
                  ))}
                </span>
                <span className="pc-hint">{p.hint}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h4>Fine-tune</h4>
          <div className="role-list">
            {ROLES.map((r) => (
              <label key={r.id} className="role-row">
                <span>{r.label}</span>
                <input
                  type="color"
                  value={value.overrides[r.id] ?? currentColor(r.css)}
                  onChange={(e) => setOverride(r.id, e.target.value)}
                />
                {value.overrides[r.id] ? (
                  <button className="link-button" onClick={(e) => (e.preventDefault(), setOverride(r.id, null))}>
                    reset
                  </button>
                ) : (
                  <span className="muted">palette</span>
                )}
              </label>
            ))}
          </div>
        </section>

        <footer className="modal-foot">
          <button className="tb labeled" onClick={() => onChange({ base: value.base, palette: "", overrides: {} })}>
            <RotateCcw size={15} />
            <span className="btn-label keep">Reset colors</span>
          </button>
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
