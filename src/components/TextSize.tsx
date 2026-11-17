import { useState } from "react";
import { ALargeSmall, Minus, Plus, RotateCcw } from "lucide-react";
import { Popover } from "./Popover";

export const NOTE_FONT = { min: 12, max: 28, default: 16 };
export const UI_ZOOM = { min: 0.7, max: 1.6, step: 0.1, default: 1 };

export const clampFont = (px: number) => Math.min(NOTE_FONT.max, Math.max(NOTE_FONT.min, Math.round(px)));
export const clampZoom = (z: number) => Math.min(UI_ZOOM.max, Math.max(UI_ZOOM.min, Math.round(z * 10) / 10));

interface Props {
  noteFont: number;
  uiZoom: number;
  onNoteFont: (px: number) => void;
  onUiZoom: (zoom: number) => void;
}

export interface RowProps {
  label: string;
  value: string;
  onLess: () => void;
  onMore: () => void;
  onReset: () => void;
  canLess: boolean;
  canMore: boolean;
  isDefault: boolean;
}

export function SizeRow({ label, value, onLess, onMore, onReset, canLess, canMore, isDefault }: RowProps) {
  return (
    <div className="ts-row">
      <span className="ts-label">{label}</span>
      <button className="tb" onClick={onLess} disabled={!canLess} title={`Smaller ${label.toLowerCase()}`}>
        <Minus size={14} />
      </button>
      <span className="ts-value">{value}</span>
      <button className="tb" onClick={onMore} disabled={!canMore} title={`Larger ${label.toLowerCase()}`}>
        <Plus size={14} />
      </button>
      <button className="tb" onClick={onReset} disabled={isDefault} title="Back to the default size">
        <RotateCcw size={13} />
      </button>
    </div>
  );
}

/** Botón "Aa" de la barra de la nota: tamaño del texto de las notas y zoom de toda la interfaz. */
export function TextSize({ noteFont, uiZoom, onNoteFont, onUiZoom }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="right"
      trigger={<ALargeSmall size={17} />}
      title="Text size: notes and interface (Ctrl+= / Ctrl+- zoom the interface)"
    >
      <div className="ts-panel">
        <div className="menu-header">Text size</div>
        <SizeRow
          label="Notes"
          value={`${noteFont} px`}
          onLess={() => onNoteFont(clampFont(noteFont - 1))}
          onMore={() => onNoteFont(clampFont(noteFont + 1))}
          onReset={() => onNoteFont(NOTE_FONT.default)}
          canLess={noteFont > NOTE_FONT.min}
          canMore={noteFont < NOTE_FONT.max}
          isDefault={noteFont === NOTE_FONT.default}
        />
        <SizeRow
          label="Interface"
          value={`${Math.round(uiZoom * 100)} %`}
          onLess={() => onUiZoom(clampZoom(uiZoom - UI_ZOOM.step))}
          onMore={() => onUiZoom(clampZoom(uiZoom + UI_ZOOM.step))}
          onReset={() => onUiZoom(UI_ZOOM.default)}
          canLess={uiZoom > UI_ZOOM.min + 0.001}
          canMore={uiZoom < UI_ZOOM.max - 0.001}
          isDefault={Math.abs(uiZoom - UI_ZOOM.default) < 0.001}
        />
        <p className="ts-hint">Notes: preview and editor. Interface: everything (Ctrl+= / Ctrl+- / Ctrl+0).</p>
      </div>
    </Popover>
  );
}
