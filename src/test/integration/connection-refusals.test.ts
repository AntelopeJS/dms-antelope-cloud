import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import type { MockCloud } from "../mock-cloud";

const refusalSchema = z.object({ error: z.string(), message: z.string() });

interface Refusal {
  request: string;
  send(cloud: MockCloud): Promise<Response>;
  status: number;
  text: string;
}

const REFUSALS: Refusal[] = [
  {
    request: "a Connect while the cloud does not answer",
    send: async (cloud) => {
      await cloud.close();
      return postRoute("/connect");
    },
    status: 502,
    text: "AntelopeJS Cloud did not answer. Try again in a moment.",
  },
  {
    request: "a Connect while the workspace is signed in",
    send: async (cloud) => {
      await signIn(cloud);
      return postRoute("/connect");
    },
    status: 409,
    text: "This workspace is already signed in to AntelopeJS Cloud.",
  },
  {
    request: "a project choice without a project",
    send: () => postRoute("/project"),
    status: 400,
    text: "Choose a project.",
  },
  {
    request: "a project choice while the workspace is not signed in",
    send: () => postRoute("/project", { projectId: "prj-acme-shop" }),
    status: 409,
    text: "This workspace is not signed in to AntelopeJS Cloud.",
  },
  {
    request: "a project choice once the cloud revoked the sign-in",
    send: async (cloud) => {
      await signIn(cloud);
      cloud.revokeTokens();
      return postRoute("/project", { projectId: "prj-acme-shop" });
    },
    status: 409,
    text: "AntelopeJS Cloud refused the stored sign-in. Sign in again.",
  },
  {
    request: "a project the workspace does not have",
    send: async (cloud) => {
      await signIn(cloud);
      return postRoute("/project", { projectId: "prj-unknown" });
    },
    status: 422,
    text: "AntelopeJS Cloud has no such project in this workspace.",
  },
];

describe("Connection page refusals", () => {
  const cloud = withMockCloud();

  for (const refusal of REFUSALS) {
    it(`refuses ${refusal.request}, in words the dashboard shows`, async () => {
      const response = await refusal.send(cloud());
      const { message } = refusalSchema.parse(await response.json());

      assert.deepEqual(
        [response.status, englishText(message)],
        [refusal.status, refusal.text],
      );
    });
  }
});
