import { Plate } from "../../kit/plate";
import type { AgentWork } from "../types";
import type { Room } from "./use-room";

const AGENT_WORK_TEXT: Record<AgentWork["action"], string> = {
  adjust: "Re-cutting the whole image.",
  select: "Fixing one area of the image.",
};
const PAUSED_TEXT = "Editing is paused, your edits are kept.";

export function AgentBar({ room }: { room: Room }) {
  const { agentWork, session } = room;
  const isPersonRecut = room.busy === "recut";
  if (!agentWork && !isPersonRecut) return null;
  return (
    <div className="cut-agentbar" role="status">
      <span className="live" />
      <span className="cut-agenttext">
        {agentWork ? (
          <>
            <span className="livetext">Your agent is making v{session.version + 1}.</span>{" "}
            <span className="cut-sub">
              {AGENT_WORK_TEXT[agentWork.action]} {PAUSED_TEXT}
            </span>
          </>
        ) : (
          <>
            <span>Re-cutting the image with your settings.</span> <span className="cut-sub">Takes a few seconds.</span>
          </>
        )}
      </span>
      <span className="cut-indet" aria-hidden="true" />
    </div>
  );
}

type EditsBannerProps = { room: Room; onLook: (version: number) => void };

export function EditsBanner({ room, onLook }: EditsBannerProps) {
  const { agentVersion, session } = room;
  const nextVersion = session.version + 1;
  const isWriting = room.busy === "save" || room.busy === "switch" || room.agentWork !== null;
  if (agentVersion !== null) {
    return (
      <div className="cut-banner conflict">
        <p className="cut-banner-text" role="status">
          <b>Your agent made v{agentVersion} while you were editing.</b> Your edits are still here. Save them, or look
          at v{agentVersion} first.
        </p>
        <Plate size="sm" busy={room.busy === "save"} disabled={isWriting} onClick={() => void room.saveMine()}>
          Save mine as v{nextVersion}
        </Plate>
        <Plate size="sm" variant="outline" disabled={isWriting} onClick={() => onLook(agentVersion)}>
          Look at v{agentVersion}
        </Plate>
        <Plate variant="quiet" busy={room.busy === "switch"} disabled={isWriting} onClick={() => void room.switchToLatest()}>
          Switch to v{agentVersion}
        </Plate>
      </div>
    );
  }
  if (!room.dirty || room.agentWork) return null;
  return (
    <div className="cut-banner">
      <p className="cut-banner-text mut" role="status">
        Unsaved edits on v{room.loadedVersion ?? session.version}.
      </p>
      <Plate
        size="sm"
        busy={room.busy === "save"}
        disabled={room.loading || (room.busy !== null && room.busy !== "save")}
        onClick={() => void room.saveMask()}
      >
        Save as v{nextVersion}
      </Plate>
      <Plate size="sm" variant="outline" disabled={room.busy !== null} onClick={room.discard}>
        Discard
      </Plate>
    </div>
  );
}
