import { Selection, Tag } from "../../kit/marks";
import { Plate } from "../../kit/plate";
import type { CutoutVersion } from "../types";
import type { Room } from "./use-room";

type VersionsPanelProps = {
  room: Room;
  viewing: CutoutVersion | null;
  newVersion: number | null;
  onView: (version: number | null) => void;
};

export function VersionsPanel({ room, viewing, newVersion, onView }: VersionsPanelProps) {
  const { versions, version: latestVersion } = room.session;
  return (
    <>
      <ol className="cut-vers" aria-label="Versions">
        {versions.map((entry) => {
          const isLatest = entry.version === latestVersion;
          const isViewed = entry.version === viewing?.version;
          return (
            <li key={entry.version}>
              <button
                type="button"
                className="cut-v"
                aria-current={isLatest || undefined}
                aria-pressed={isViewed}
                aria-label={versionLabel(entry, isLatest)}
                onClick={() => onView(isViewed ? null : entry.version)}
              >
                <span className="cut-vthumb">
                  <span className="pic contain alpha">
                    {entry.thumb_url ? (
                      <img src={entry.thumb_url} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <span className="cut-vnone hatch" />
                    )}
                  </span>
                  {isLatest && <Selection />}
                  {isViewed && <Selection dashed />}
                  {entry.version === newVersion && (
                    <span className="cut-vnew">
                      <Tag>new</Tag>
                    </span>
                  )}
                </span>
                <span className="m">v{entry.version}</span>
                <span className="cut-vby">
                  {isLatest && "Current · "}
                  {authorText(entry)}
                </span>
                <span className="cut-vby">{noteText(entry)}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {viewing && <ViewingActions room={room} viewing={viewing} onView={onView} />}
    </>
  );
}

type ViewingActionsProps = { room: Room; viewing: CutoutVersion; onView: (version: number | null) => void };

function ViewingActions({ room, viewing, onView }: ViewingActionsProps) {
  const isLatest = viewing.version === room.session.version;
  const backTarget = room.dirty ? "my edits" : `v${room.loadedVersion ?? room.session.version}`;

  async function makeCurrent(): Promise<void> {
    const isDone = isLatest ? await room.switchToLatest() : await room.restore(viewing.version);
    if (isDone) onView(null);
  }

  return (
    <div className="cut-vactions">
      <p>
        {room.dirty
          ? `${isLatest ? "Switching to" : "Restoring"} v${viewing.version} moves your unsaved edits to Undo, so you can still get them back.`
          : `Restore makes v${viewing.version} the current version again. Nothing is deleted.`}
      </p>
      <Plate
        size="sm"
        busy={room.busy === "restore" || room.busy === "switch"}
        disabled={!room.canEdit}
        onClick={() => void makeCurrent()}
      >
        {isLatest ? "Switch to" : "Restore"} v{viewing.version}
      </Plate>
      <Plate variant="quiet" onClick={() => onView(null)}>
        Back to {backTarget}
      </Plate>
    </div>
  );
}

function authorText(entry: CutoutVersion): string {
  return entry.author === "agent" ? "Your agent" : "You";
}

function noteText(entry: CutoutVersion): string {
  if (entry.restored_from !== null) return `Restored from v${entry.restored_from}`;
  return entry.method === "edited_mask" ? "Edited by hand" : "Cut";
}

function versionLabel(entry: CutoutVersion, isLatest: boolean): string {
  const author = entry.author === "agent" ? "your agent" : "you";
  return `v${entry.version} by ${author}, ${noteText(entry).toLowerCase()}${isLatest ? ", current" : ""}`;
}
