import { describe, expect, it } from "vitest";

import { HostRefusedError } from "../../errors";
import type { CeniniHost } from "../../host";
import { handOffToAgent, tellAgentReopened } from "./hand-off";

type Sent = { asked: string[]; told: string[] };

function chatHost(sent: Sent, refusesMessages: boolean): CeniniHost {
  return {
    askAgent: async (text) => {
      if (refusesMessages) throw new HostRefusedError("send_message");
      sent.asked.push(text);
    },
    tellAgent: async (text) => {
      sent.told.push(text);
    },
    callCenini: async () => {
      throw new Error("the hand-off calls no tool");
    },
    openLink: async () => undefined,
    isFullscreen: false,
    canFullscreen: false,
    toggleFullscreen: async () => undefined,
    toolPrefix: "cenini___",
    teardownSignal: new AbortController().signal,
  };
}

describe("handOffToAgent", () => {
  it("posts the finished version to the chat", async () => {
    const sent: Sent = { asked: [], told: [] };

    const handOff = await handOffToAgent(chatHost(sent, false), 4);

    expect(handOff).toEqual({ version: 4, delivered: true });
    expect(sent).toEqual({ asked: ["Cutout finished. Use v4."], told: [] });
  });

  it("puts the finished version in the agent's context when the host refuses the message", async () => {
    const sent: Sent = { asked: [], told: [] };

    const handOff = await handOffToAgent(chatHost(sent, true), 4);

    expect(handOff).toEqual({ version: 4, delivered: false });
    expect(sent.told).toEqual(["Cutout finished. Use v4."]);
  });
});

const REOPENED = { session_id: "01JSESSION", revision: 7 };
const REOPENED_TEXT =
  'Cutout session 01JSESSION reopened. Call cenini___cutout_edit(action="wait", session_id="01JSESSION", since_revision=7).';

describe("tellAgentReopened", () => {
  it("asks the agent to wait on the reopened session from its new revision", async () => {
    const sent: Sent = { asked: [], told: [] };

    await tellAgentReopened(chatHost(sent, false), REOPENED);

    expect(sent).toEqual({ asked: [REOPENED_TEXT], told: [] });
  });

  it("puts the reopen in the agent's context when the host refuses the message", async () => {
    const sent: Sent = { asked: [], told: [] };

    await tellAgentReopened(chatHost(sent, true), REOPENED);

    expect(sent.told).toEqual([REOPENED_TEXT]);
  });
});
