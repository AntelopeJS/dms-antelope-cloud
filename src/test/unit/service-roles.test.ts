import assert from "node:assert/strict";
import type { Dashboards } from "../../dashboard/actions";
import type { EnvironmentAddresses } from "../../dashboard/service";
import { environmentRows } from "../../environments/content";
import { appOf, dashboardAmong } from "../../environments/roles";
import { environment } from "../helpers/environments";

const API = { id: "svc-app", name: "app" };
const DASHBOARD = { id: "svc-dashboard", name: "dashboard" };

describe("What the services of an environment are", () => {
  it("takes one service alone for the app, unless the dashboard's Dockerfile builds it", () => {
    assert.equal(dashboardAmong([]), null);
    assert.equal(
      dashboardAmong([{ ...API, dockerfile: "dev.Dockerfile" }]),
      null,
    );
    assert.equal(dashboardAmong([{ ...API, dockerfile: null }]), null);
    assert.equal(
      dashboardAmong([{ ...API, dockerfile: undefined }]),
      null,
      "a lone service that AntelopeJS Cloud does not tell the Dockerfile of is the dashboard only by its name",
    );
  });

  it("takes for the dashboard the one service frontend.Dockerfile builds, even alone", () => {
    assert.equal(
      dashboardAmong([{ ...DASHBOARD, dockerfile: "frontend.Dockerfile" }]),
      DASHBOARD.id,
    );
    assert.equal(
      dashboardAmong([{ ...DASHBOARD, dockerfile: undefined }]),
      DASHBOARD.id,
    );
  });

  it("takes for the dashboard the one service a Dockerfile it names builds", () => {
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: null },
        { id: "svc-ui", name: "ui", dockerfile: "frontend.Dockerfile" },
      ]),
      "svc-ui",
    );
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: null },
        { ...DASHBOARD, dockerfile: null },
      ]),
      null,
      "a service named dashboard that names no Dockerfile is an app",
    );
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: "" },
        { id: "svc-worker", name: "worker", dockerfile: null },
      ]),
      null,
    );
  });

  it("falls back to the name when AntelopeJS Cloud does not say what builds a service", () => {
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: undefined },
        { ...DASHBOARD, dockerfile: undefined },
      ]),
      DASHBOARD.id,
    );
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: undefined },
        { id: "svc-worker", name: "worker", dockerfile: undefined },
      ]),
      null,
    );
  });

  it("tells two services that name another Dockerfile apart by the name, and takes none when it does not settle it", () => {
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: "api.Dockerfile" },
        { ...DASHBOARD, dockerfile: "ui.Dockerfile" },
      ]),
      DASHBOARD.id,
    );
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: "api.Dockerfile" },
        { id: "svc-ui", name: "ui", dockerfile: "ui.Dockerfile" },
      ]),
      null,
    );
  });

  it("lets frontend.Dockerfile settle which of two services that name a Dockerfile is the dashboard", () => {
    assert.equal(
      dashboardAmong([
        { ...API, dockerfile: "api.Dockerfile" },
        { id: "svc-ui", name: "ui", dockerfile: "frontend.Dockerfile" },
      ]),
      "svc-ui",
    );
  });

  it("names the app only when the environment runs one", () => {
    const databases = new Set<string>();

    assert.equal(appOf({ databases, apps: ["a"], dashboard: "d" }), "a");
    assert.equal(appOf({ databases, apps: [], dashboard: null }), null);
    assert.equal(appOf({ databases, apps: ["a", "b"], dashboard: null }), null);
  });
});

describe("Where the rows of the Environments page say an environment answers", () => {
  const LISTED = "https://acme-shop.example.test";
  const environments = [environment("production", { url: LISTED })];

  function shown(dashboards?: Dashboards): unknown[] {
    const [row] = environmentRows(environments, dashboards);
    return [row.address, row.dashboard, row.canAddDashboard];
  }

  function dashboards(
    addresses: Partial<EnvironmentAddresses>,
    hasDockerfile = true,
  ): Dashboards {
    return {
      hasDockerfile,
      addresses: new Map([
        [
          "env-production",
          {
            app: null,
            dashboard: null,
            hasDashboard: false,
            hasOneApp: true,
            ...addresses,
          },
        ],
      ]),
    };
  }

  it("shows the address AntelopeJS Cloud lists when the services were not read, and offers no dashboard", () => {
    assert.deepEqual(shown(), [LISTED, null, false]);
    assert.deepEqual(shown({ addresses: new Map(), hasDockerfile: true }), [
      LISTED,
      null,
      false,
    ]);
  });

  it("offers the dashboard where the repository builds one and the environment runs none", () => {
    assert.deepEqual(shown(dashboards({ app: LISTED })), [LISTED, null, true]);
    assert.deepEqual(shown(dashboards({ app: LISTED }, false)), [
      LISTED,
      null,
      false,
    ]);
  });

  it("shows the app's own address beside the dashboard's, and none for an app the internet does not reach", () => {
    const dashboard = "https://acme-shop-dashboard.example.test";
    const both = dashboards({ app: LISTED, dashboard, hasDashboard: true });
    const dashboardOnly = dashboards({ dashboard, hasDashboard: true });

    assert.deepEqual(shown(both), [LISTED, dashboard, false]);
    assert.deepEqual(shown(dashboardOnly), [null, dashboard, false]);
  });

  it("shows no app address for an environment whose one open service is its dashboard, with no app or several closed ones", () => {
    const dashboardAlone = dashboards({
      dashboard: LISTED,
      hasDashboard: true,
      hasOneApp: false,
    });

    assert.deepEqual(shown(dashboardAlone), [null, LISTED, false]);
  });
});
