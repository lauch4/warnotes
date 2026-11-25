import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import icon from "../../src-tauri/icons/128x128.png";

const REPO = "https://github.com/lauch4/warnotes";

/** Help → About WarNotes: versión, licencia y repo. */
export function About({ devBuild, onClose }: { devBuild: boolean; onClose: () => void }) {
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion).catch(() => setVersion("?"));
  }, []);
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
      <div className="modal about" role="dialog" aria-label="About WarNotes">
        <header className="modal-head">
          <strong>About WarNotes</strong>
          <button className="tb" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="about-body">
          <img src={icon} alt="" width={72} height={72} />
          <div>
            <h3>
              WarNotes {version}
              {devBuild && <span className="badge-dev">DEV</span>}
            </h3>
            <p>Markdown notes for critical procedures. Plain files, your folder, no lock-in.</p>
            <p className="muted">
              Copyright © 2026 lauch4. Free software under the GNU General Public License v3.0 or later: you can
              share and change it under its terms. It comes with ABSOLUTELY NO WARRANTY.
            </p>
            <p className="about-links">
              <button className="link-button" onClick={() => void openUrl(REPO)}>
                {REPO.replace("https://", "")}
              </button>
              <button className="link-button" onClick={() => void openUrl(`${REPO}/blob/main/LICENSE`)}>
                License
              </button>
              <button className="link-button" onClick={() => void openUrl(`${REPO}/blob/main/THIRD-PARTY-NOTICES.txt`)}>
                Third-party licenses
              </button>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
