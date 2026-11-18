import { Minus, Plus, RotateCcw } from "lucide-react";

export const NOTE_FONT = { min: 12, max: 28, default: 16 };
export const UI_ZOOM = { min: 0.7, max: 1.6, step: 0.1, default: 1 };

export const clampFont = (px: number) => Math.min(NOTE_FONT.max, Math.max(NOTE_FONT.min, Math.round(px)));
export const clampZoom = (z: number) => Math.min(UI_ZOOM.max, Math.max(UI_ZOOM.min, Math.round(z * 10) / 10));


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

