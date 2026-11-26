import { openUrl } from "@tauri-apps/plugin-opener";
import type { UpdateInfo, UpdateProgress } from "../lib/types";

const RELEASES = "https://github.com/lauch4/warnotes/releases";

export type UpdateStep = { kind: "available" } | { kind: "working"; progress: UpdateProgress | null };

/** Aviso de versión nueva (abajo a la derecha, como Undo). Nada se instala sin el clic. */
export function UpdateToast({
  info,
  step,
  channel,
  onInstall,
  onLater,
}: {
  info: UpdateInfo;
  step: UpdateStep;
  channel: string;
  onInstall: () => void;
  onLater: () => void;
}) {
  if (step.kind === "working") {
    const p = step.progress;
    const pct = p?.total ? Math.min(100, Math.round((p.downloaded / p.total) * 100)) : null;
    const text = p?.installing
      ? `Installing WarNotes ${info.version}…${channel === "appimage" ? "" : " Enter your password if asked."}`
      : `Downloading WarNotes ${info.version}…${pct === null ? "" : ` ${pct}%`}`;
    return (
      <div className="toast ok update-toast" role="status">
        <span>{text}</span>
      </div>
    );
  }
  return (
    <div className="toast ok update-toast" role="status">
      <span>
        <strong>WarNotes {info.version}</strong> is available (you have {info.current}).
      </span>
      <button className="link-button" onClick={() => void openUrl(`${RELEASES}/tag/v${info.version}`)}>
        What's new
      </button>
      <button className="link-button strong" onClick={onInstall} title="Saves your notes, installs the update and restarts WarNotes">
        Update and restart
      </button>
      <button className="tb" onClick={onLater} title="Later (asks again next time WarNotes opens)">
        ×
      </button>
    </div>
  );
}
