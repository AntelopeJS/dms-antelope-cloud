import assert from "node:assert/strict";
import { createServer } from "node:http";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { deployed, environment } from "../helpers/environments";
import { englishText } from "../helpers/locale";
import { postTo } from "../helpers/pages";
import type { MockCloud, MockEnvironmentInput } from "../mock-cloud";
import { MOCK_CLOUD_PORT } from "../stack";

const PROJECT = "prj-acme-shop";
const STAGING_COMMIT = "5e1f0c2d3b4a59687766554433221100ffeeddcc";

function stagingThenProduction(
  repository: string | null,
  productionServices: string[],
): MockEnvironmentInput[] {
  return [
    {
      id: "env-staging",
      name: "staging",
      serving: { number: 5, commit: STAGING_COMMIT },
      services: ["web"],
      repository,
    },
    {
      id: "env-production",
      name: "production",
      isProtected: true,
      services: productionServices,
      repository,
    },
  ];
}

const refusalSchema = z.object({ error: z.string(), message: z.string() });

async function linked(cloud: MockCloud): Promise<void> {
  await signIn(cloud);
  await postRoute("/project", { projectId: PROJECT });
}

interface Refusal {
  request: string;
  send(cloud: MockCloud): Promise<Response>;
  status: number;
  text: string;
}

const REFUSALS: Refusal[] = [
  {
    request: "a promotion of Production, the last stage",
    send: async (cloud) => {
      await linked(cloud);
      return postTo("environments", "/promote?environment=env-production");
    },
    status: 409,
    text: "This environment is the last stage of the pipeline: nothing comes after it.",
  },
  {
    request: "a promotion of an environment that serves nothing yet",
    send: async (cloud) => {
      await linked(cloud);
      cloud.setEnvironments(PROJECT, [
        { id: "env-preview", name: "preview" },
        { id: "env-production", name: "production", isProtected: true },
      ]);
      return postTo("environments", "/promote?environment=env-preview");
    },
    status: 409,
    text: "This environment serves no version built from a commit, so there is nothing to promote.",
  },
  {
    request:
      "a promotion of an environment serving a CLI upload, which has no commit",
    send: async (cloud) => {
      await linked(cloud);
      cloud.setEnvironments(PROJECT, [
        {
          id: "env-preview",
          name: "preview",
          serving: { number: 4, commit: null },
        },
        { id: "env-production", name: "production", isProtected: true },
      ]);
      return postTo("environments", "/promote?environment=env-preview");
    },
    status: 409,
    text: "This environment serves no version built from a commit, so there is nothing to promote.",
  },
  {
    request: "a promotion in a project that builds from no repository",
    send: async (cloud) => {
      await linked(cloud);
      cloud.setEnvironments(PROJECT, stagingThenProduction(null, ["web"]));
      return postTo("environments", "/promote?environment=env-staging");
    },
    status: 409,
    text: "This project builds from no repository, so AntelopeJS Cloud has nothing to build the commit from. Apply the first-run setup to link it.",
  },
  {
    request:
      "a promotion to an environment with no service building from the repository",
    send: async (cloud) => {
      await linked(cloud);
      cloud.setEnvironments(
        PROJECT,
        stagingThenProduction("acme/acme-shop", []),
      );
      return postTo("environments", "/promote?environment=env-staging");
    },
    status: 409,
    text: "No service of the next environment builds from the project's repository, so the promotion has nothing to deploy.",
  },
  {
    request: "a promotion naming no environment",
    send: async (cloud) => {
      await linked(cloud);
      return postTo("environments", "/promote");
    },
    status: 400,
    text: "Choose an environment.",
  },
  {
    request: "a new environment past the plan's allowance",
    send: async (cloud) => {
      await linked(cloud);
      cloud.setEnvironmentAllowance(2);
      return postTo("environments", "/create", { name: "Staging" });
    },
    status: 409,
    text: "Your plan includes no more environments. Free runs Production only; Hobby adds Staging.",
  },
  {
    request: "a new environment named like one the project has",
    send: async (cloud) => {
      await linked(cloud);
      return postTo("environments", "/create", { name: "Preview" });
    },
    status: 409,
    text: "This project already has an environment with that name.",
  },
  {
    request: "a new environment without a name",
    send: async (cloud) => {
      await linked(cloud);
      return postTo("environments", "/create", { name: " " });
    },
    status: 400,
    text: "Name the environment.",
  },
  {
    request: "the deletion of a protected environment",
    send: async (cloud) => {
      await linked(cloud);
      return postTo("environments", "/delete?environment=env-production");
    },
    status: 409,
    text: "This environment is protected: AntelopeJS Cloud refuses to delete it.",
  },
  {
    request: "a promotion once the cloud revoked the sign-in",
    send: async (cloud) => {
      await linked(cloud);
      cloud.revokeTokens();
      return postTo("environments", "/promote?environment=env-preview");
    },
    status: 409,
    text: "AntelopeJS Cloud refused the stored sign-in. Sign in again.",
  },
  {
    request: "a promotion while no project is chosen",
    send: async (cloud) => {
      await signIn(cloud);
      return postTo("environments", "/promote?environment=env-preview");
    },
    status: 409,
    text: "This DMS has no AntelopeJS Cloud project yet. Choose one, or create one in the first-run setup.",
  },
  {
    request: "a new environment while the workspace is not signed in",
    send: () => postTo("environments", "/create", { name: "Staging" }),
    status: 409,
    text: "This workspace is not signed in to AntelopeJS Cloud.",
  },
];

describe("Environments page refusals", () => {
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

  it("says why AntelopeJS Cloud refused a promotion, by the code of the refusal", async () => {
    const refusals = [
      [
        409,
        "cloud.errors.promotion.commit_not_found",
        "The repository no longer has this commit, so AntelopeJS Cloud cannot build it.",
      ],
      [
        400,
        "cloud.errors.promotion.invalid",
        "AntelopeJS Cloud could not read this promotion.",
      ],
      [
        409,
        "cloud.errors.deploy.linked_services_not_deployed",
        "AntelopeJS Cloud is still putting the databases of the next environment in place, so it cannot deploy there yet. Promote again in a minute or two.",
      ],
    ] as const;
    let refused: readonly [number, string, string] = refusals[0];
    await linked(cloud());
    await cloud().close();
    const environments = [
      environment("staging", { serving: deployed(5, STAGING_COMMIT) }),
      environment("production", { isProtected: true, branch: null }),
    ];
    const standIn = createServer((request, response) => {
      const listing = request.method === "GET";
      response.writeHead(listing ? 200 : refused[0], {
        "content-type": "application/json",
      });
      response.end(JSON.stringify(listing ? { environments } : refused[1]));
    });
    await new Promise<void>((resolve) =>
      standIn.listen(MOCK_CLOUD_PORT, "127.0.0.1", resolve),
    );
    try {
      for (refused of refusals) {
        const [status, code, text] = refused;
        const response = await postTo(
          "environments",
          "/promote?environment=env-staging",
        );
        const { message } = refusalSchema.parse(await response.json());

        assert.deepEqual(
          [code, response.status, englishText(message)],
          [code, status, text],
        );
      }
    } finally {
      await new Promise((resolve) => standIn.close(resolve));
    }
  });

  it("leaves a protected environment in place after refusing its deletion", async () => {
    await linked(cloud());

    await postTo("environments", "/delete?environment=env-production");

    assert.deepEqual(
      cloud()
        .environmentsOf(PROJECT)
        .map(({ name }) => name),
      ["preview", "production"],
    );
  });
});
