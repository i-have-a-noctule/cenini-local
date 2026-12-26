import { useState } from "react";

import { failureText, useHost } from "../host";

export type CreateStyleRequest = {
  generationId: string;
  index: number;
  imageName: string;
  name: string;
  withImage: boolean;
  editedDescription: string | null;
};

export type CreateStyleOutcome = { ok: true; slug: string; isAgentTold: boolean } | { ok: false; errorText: string };

export function useCreateStyle(): { create: (request: CreateStyleRequest) => Promise<CreateStyleOutcome>; isBusy: boolean } {
  const host = useHost();
  const [isBusy, setIsBusy] = useState(false);

  async function create(request: CreateStyleRequest): Promise<CreateStyleOutcome> {
    setIsBusy(true);
    try {
      const receipt = await host.callCenini(
        "style_card",
        {
          action: "create_from_generation",
          name: request.name,
          generation_id: request.generationId,
          index: request.index,
          with_image: request.withImage,
          ...(request.editedDescription === null ? {} : { description: request.editedDescription }),
        },
        "receipt",
      );
      const isAgentTold = await host
        .tellAgent(
          `The user saved the description of image ${request.imageName} (generation ${request.generationId}) as style '${receipt.slug}'.`,
        )
        .then(() => true)
        .catch(() => false);
      return { ok: true, slug: receipt.slug, isAgentTold };
    } catch (error) {
      return { ok: false, errorText: failureText(error) };
    } finally {
      setIsBusy(false);
    }
  }

  return { create, isBusy };
}
