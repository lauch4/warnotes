import { useEffect, useState } from "react";

interface Props {
  workspace: string;
  notes: number;
  folders: number;
  editing: boolean;
  devBuild: boolean;
}

/** Barra de estado abajo: workspace, totales, edición y hora local (la de las 3 AM). */
export function StatusBar({ workspace, notes, folders, editing, devBuild }: Props) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const date = now.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });

  return (
    <footer className="statusbar">
      <span className="sb-item" title="Active workspace">
        <span className="sb-dot" />
        {workspace}
      </span>
      <span className="sb-item">{notes} notes</span>
      <span className="sb-item">{folders} folders</span>
      {editing && <span className="sb-item sb-edit">Editing</span>}
      <span className="sb-spacer" />
      {devBuild && <span className="sb-item sb-dev">Dev build</span>}
      <span className="sb-item">{date}</span>
      <span className="sb-item sb-clock">{time}</span>
    </footer>
  );
}
