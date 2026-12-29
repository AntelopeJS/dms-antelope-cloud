import assert from "node:assert/strict";
import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { isTerminal, parseStatus } from "../../deployments/lifecycle";
import {
  failedTarget,
  pipelineOf,
  type PromotionRoute,
  promotionRoute,
  promotionTarget,
  type RouteRefusal,
} from "../../environments/pipeline";
import { environmentName } from "../../git/refs";
import {
  deployed,
  environment,
  pullRequestPreview,
} from "../helpers/environments";

const PREVIEW = environment("preview");
const STAGING = environment("staging");
const PRODUCTION = environment("production");
const QA = environment("qa");

function names(environments: readonly { name: string }[]): string[] {
  return environments.map(({ name }) => name);
}

describe("release pipeline", () => {
  it("orders the stages Preview, Staging, Production whatever order Cloud lists them in, other environments after", () => {
    const pipeline = pipelineOf([
      PRODUCTION,
      QA,
      pullRequestPreview(12, PREVIEW.id),
      STAGING,
      PREVIEW,
    ]);

    assert.deepEqual(
      [names(pipeline.stages), names(pipeline.others)],
      [["preview", "staging", "production"], ["qa"]],
    );
  });

  for (const [from, listed, to] of [
    ["preview", [PREVIEW, STAGING, PRODUCTION], "staging"],
    ["staging", [PRODUCTION, STAGING, PREVIEW], "production"],
    ["preview", [PREVIEW, PRODUCTION], "production"],
  ] as const) {
    it(`promotes ${from} to ${to} among ${names(listed).join(", ")}`, () => {
      assert.equal(promotionTarget(listed, `env-${from}`)?.name, to);
    });
  }

  for (const [from, why] of [
    ["production", "the last stage"],
    ["qa", "an environment outside the pipeline"],
    ["pr-12", "a pull-request preview"],
  ] as const) {
    it(`promotes nothing from ${why}`, () => {
      assert.equal(
        promotionTarget(
          [
            PREVIEW,
            STAGING,
            PRODUCTION,
            QA,
            pullRequestPreview(12, PREVIEW.id),
          ],
          `env-${from}`,
        ),
        undefined,
      );
    });
  }

  it("names the deployment that failed while another one kept the traffic", () => {
    const failed = { ...deployed(16), status: "failed" as const };
    const failing = environment("preview", {
      serving: deployed(15),
      target: failed,
    });
    const neverServed = environment("preview", { target: failed });
    const healthy = environment("preview", {
      serving: deployed(15),
      target: deployed(15),
    });

    assert.deepEqual(
      [failedTarget(failing), failedTarget(neverServed), failedTarget(healthy)],
      [failed, failed, null],
    );
  });
});

interface RouteCase {
  readonly to: EnvironmentDetail;
  readonly beside: readonly EnvironmentDetail[];
  readonly route: PromotionRoute;
}

function refusedFor(refusal: RouteRefusal): PromotionRoute {
  return { kind: "refused", refusal };
}

function tracking(name: string, branch: string | null): EnvironmentDetail {
  return environment(name, { branch });
}

describe("promotion route", () => {
  for (const { to, beside, route } of [
    {
      to: PRODUCTION,
      beside: [STAGING],
      route: { kind: "push", environment: environmentName("production") },
    },
    {
      to: environment("qa-2"),
      beside: [],
      route: { kind: "push", environment: environmentName("qa-2") },
    },
    {
      to: tracking("production", null),
      beside: [STAGING],
      route: { kind: "cloud" },
    },
    {
      to: tracking("production", null),
      beside: [tracking("qa", null)],
      route: { kind: "cloud" },
    },
    {
      to: tracking("production", "main"),
      beside: [],
      route: refusedFor("not_an_environment_branch"),
    },
    {
      to: tracking("production", "env/Production"),
      beside: [],
      route: refusedFor("not_an_environment_branch"),
    },
    {
      to: tracking("production", "env/"),
      beside: [],
      route: refusedFor("not_an_environment_branch"),
    },
    {
      to: tracking("staging", "env/production"),
      beside: [PRODUCTION],
      route: refusedFor("branch_of_another_environment"),
    },
    {
      to: tracking("staging", "env/qa"),
      beside: [],
      route: refusedFor("branch_of_another_environment"),
    },
    {
      to: PRODUCTION,
      beside: [STAGING, tracking("qa", "env/production")],
      route: refusedFor("shared_environment_branch"),
    },
  ] satisfies RouteCase[]) {
    const tracks = to.branch ?? "no branch";
    const others = beside
      .map(({ name, branch }) => `${name} on ${branch ?? "no branch"}`)
      .join(", ");
    it(`answers ${route.kind === "refused" ? route.refusal : route.kind} for ${to.name} on ${tracks} beside ${others || "nothing"}`, () => {
      assert.deepEqual(promotionRoute(to, [...beside, to]), route);
    });
  }
});

describe("deployment status lifecycle", () => {
  it("treats active and unknown statuses as non-terminal and ended statuses as terminal", () => {
    for (const status of [
      "queued",
      "building",
      "checking",
      "switching",
      "deploying",
    ]) {
      assert.equal(isTerminal(parseStatus(status)), false, status);
    }
    for (const status of ["succeeded", "failed", "cancelled"]) {
      assert.equal(isTerminal(parseStatus(status)), true, status);
    }
  });
});
