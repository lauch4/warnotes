import type { FontChoice } from "../lib/fonts";

const SAMPLE = "Il1 O0 rn m";

interface Props {
  title: string;
  fonts: FontChoice[];
  value: string | undefined;
  onPick: (id: string) => void;
}

/** Tarjetas de fuentes, cada una escrita en su propia fuente. "" = la del tema. */
export function FontCards({ title, fonts, value, onPick }: Props) {
  return (
    <>
      <h5>{title}</h5>
      <div className="palette-grid">
        <button className={`palette-card${!value ? " selected" : ""}`} onClick={() => onPick("")}>
          <span className="pc-name">Theme font</span>
          <span className="pc-hint">Whatever the theme uses</span>
        </button>
        {fonts.map((f) => (
          <button
            key={f.id}
            className={`palette-card${value === f.id ? " selected" : ""}`}
            onClick={() => onPick(f.id)}
            title={f.hint}
            style={{ fontFamily: f.family }}
          >
            <span className="pc-name">{f.label}</span>
            <span className="pc-sample">{SAMPLE}</span>
            <span className="pc-hint">{f.hint}</span>
          </button>
        ))}
      </div>
    </>
  );
}
