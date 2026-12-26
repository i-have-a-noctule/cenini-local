import type { CeniniHost } from "../../host";
import { Meter } from "../../kit/marks";
import { Icon, Plate } from "../../kit/plate";
import type { CutoutRating, CutoutSession } from "../types";
import { SESSION_MINUTES, type Room } from "./use-room";

export type HandOff = { version: number; delivered: boolean };

function finishText(version: number): string {
  return `Cutout finished. Use v${version}.`;
}

/** Done must not fail on a host that refuses the chat message: the session is already finished. */
export async function handOffToAgent(host: CeniniHost, version: number): Promise<HandOff> {
  try {
    await host.askAgent(finishText(version));
    return { version, delivered: true };
  } catch {
    await host.tellAgent(finishText(version)).catch(() => undefined);
    return { version, delivered: false };
  }
}

type ReopenedSession = Pick<CutoutSession, "session_id" | "revision">;

function reopenText(session: ReopenedSession, toolPrefix: string): string {
  return (
    `Cutout session ${session.session_id} reopened. ` +
    `Call ${toolPrefix}cutout_edit(action="wait", session_id="${session.session_id}", since_revision=${session.revision}).`
  );
}

/** Like Done, a refused chat message falls back to the agent's context: the session is open either way. */
export async function tellAgentReopened(host: CeniniHost, session: ReopenedSession): Promise<void> {
  const text = reopenText(session, host.toolPrefix);
  try {
    await host.askAgent(text);
  } catch {
    await host.tellAgent(text).catch(() => undefined);
  }
}

/** Rates the version on screen: the one previewed in Versions, else the loaded one. */
export function RatingButtons({ room, viewedVersion }: { room: Room; viewedVersion: number | null }) {
  const ratedVersion = viewedVersion ?? room.loadedVersion ?? room.session.version;
  const rating = room.session.versions.find((entry) => entry.version === ratedVersion)?.rating ?? null;
  const canRate = room.isOpen && room.agentWork === null && room.busy === null;

  function rate(pressed: CutoutRating): void {
    void room.rate(ratedVersion, rating === pressed ? null : pressed);
  }

  return (
    <div className="cut-rate" role="group" aria-label="Rate this background removal">
      <span className="m">{rating ? "Thanks, noted" : "Is the cut good?"}</span>
      <button
        type="button"
        className="cut-ibtn"
        aria-pressed={rating === "good"}
        aria-label="Good cutout"
        data-tip="Good cutout. The background removal worked well."
        disabled={!canRate}
        onClick={() => rate("good")}
      >
        <Icon name="thumb-up" />
      </button>
      <button
        type="button"
        className="cut-ibtn"
        aria-pressed={rating === "bad"}
        aria-label="Bad cutout"
        data-tip="Bad cutout. The background removal missed or cut too much."
        disabled={!canRate}
        onClick={() => rate("bad")}
      >
        <Icon name="thumb-down" />
      </button>
    </div>
  );
}

export function DoneFooter({ room, onDone }: { room: Room; onDone: () => void }) {
  const sentVersion = room.dirty ? room.session.version + 1 : (room.loadedVersion ?? room.session.version);
  const isWaiting = room.agentWork !== null || room.loading || (room.busy !== null && room.busy !== "finish");
  return (
    <footer className="cut-foot">
      <div className="cut-next">
        <p>
          <b>When it looks right, press Done.</b>{" "}
          <span className="mut">Your agent gets v{sentVersion} as a transparent PNG and continues in the chat.</span>
        </p>
        <span className="cut-clock m">
          <span className="cut-meter" aria-hidden="true">
            <Meter used={SESSION_MINUTES - room.minutesLeft} max={SESSION_MINUTES} />
          </span>
          {room.minutesLeft} min left in this session
        </span>
      </div>
      <Plate icon="send" busy={room.busy === "finish"} disabled={isWaiting} onClick={onDone}>
        {room.dirty ? `Save v${sentVersion} and send` : `Done, send v${sentVersion}`}
      </Plate>
    </footer>
  );
}

export function ClosedRoom({ room, handOff, onReopen }: { room: Room; handOff: HandOff | null; onReopen: () => void }) {
  const { session } = room;
  const latest = session.versions.find((entry) => entry.version === session.version);
  const isFinished = session.state === "done";
  return (
    <article className="cut cut-closed" aria-label="Cutout session">
      <span className="cut-closed-pic pic contain alpha">
        {latest?.thumb_url ? (
          <img src={latest.thumb_url} alt={`The final cutout, version ${session.version}`} decoding="async" />
        ) : (
          <span className="hatch" />
        )}
      </span>
      <div className="cut-closed-text">
        <span className="kick">{isFinished ? "Cutout sent to your agent" : "Session ended"}</span>
        <p className="ttl-sm">v{session.version} is the final cutout</p>
        {room.canReopen ? (
          <>
            <p className="mut">Reopen it to keep editing, or ask your agent.</p>
            <Plate icon="restore" busy={room.busy === "reopen"} disabled={room.busy !== null} onClick={onReopen}>
              Reopen session
            </Plate>
          </>
        ) : (
          <p className="mut">
            The session is closed. Ask in the chat if you want more changes and your agent opens it again.
          </p>
        )}
        {room.error && (
          <p className="err" role="alert">
            {room.error}
          </p>
        )}
        {handOff && !handOff.delivered && (
          <p className="err" role="alert">
            Tell your agent you finished. It has v{handOff.version}.
          </p>
        )}
      </div>
    </article>
  );
}
