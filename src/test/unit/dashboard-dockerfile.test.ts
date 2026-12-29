import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dashboardBuildOf,
  exposedPort,
  readDashboardBuild,
} from "../../dashboard/dockerfile";
import { DASHBOARD_SERVICE, serviceAppName } from "../../environments/roles";

const STARTER = [
  "FROM node:24-slim",
  "WORKDIR /app",
  "COPY . .",
  "RUN pnpm install --frozen-lockfile && ajs-dms build",
  'CMD ["/app/node_modules/.bin/ajs-dms", "start"]',
  "",
].join("\n");

describe("The dashboard's Dockerfile", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "dashboard-dockerfile-"));
  });

  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("reads the port of the last EXPOSE that states a number, whatever its case, protocol or line ending", () => {
    const stated: Array<[string, number | null]> = [
      [STARTER, null],
      ["FROM node\nEXPOSE 4000\n", 4000],
      ["FROM node\r\nEXPOSE 4000\r\nCMD x\r\n", 4000],
      ["FROM node\n  expose 4100/tcp 9229\n", 4100],
      ["FROM a AS build\nEXPOSE 8080\nFROM b\nEXPOSE 3100\n", 3100],
      ["FROM node\n# EXPOSE 4000\n", null],
      ["FROM node\nEXPOSE $PORT\n", null],
      ["FROM node\nEXPOSE 4000/udp\n", null],
      ["FROM node\nRUN echo EXPOSE 4000\n", null],
    ];

    for (const [dockerfile, port] of stated) {
      assert.equal(exposedPort(dockerfile), port, JSON.stringify(dockerfile));
    }
  });

  it("runs the dashboard on port 3000 when the Dockerfile states none, and refuses a port AntelopeJS Cloud runs no service on", () => {
    assert.deepEqual(dashboardBuildOf(STARTER), { kind: "public", port: 3000 });
    assert.deepEqual(dashboardBuildOf("EXPOSE 1024\n"), {
      kind: "public",
      port: 1024,
    });
    assert.deepEqual(dashboardBuildOf("EXPOSE 80\n"), {
      kind: "port_out_of_range",
      port: 80,
    });
    assert.deepEqual(dashboardBuildOf("EXPOSE 70000\n"), {
      kind: "port_out_of_range",
      port: 70_000,
    });
  });

  it("finds frontend.Dockerfile at the root of the work tree only, and only as a file", async () => {
    const none = await readDashboardBuild(folder);
    await mkdir(join(folder, "docker"));
    await writeFile(join(folder, "docker", "frontend.Dockerfile"), STARTER);
    const nested = await readDashboardBuild(folder);
    await mkdir(join(folder, "frontend.Dockerfile"));
    const asFolder = await readDashboardBuild(folder);
    await rm(join(folder, "frontend.Dockerfile"), { recursive: true });
    await writeFile(join(folder, "frontend.Dockerfile"), "EXPOSE 4000\n");
    const found = await readDashboardBuild(folder);

    assert.deepEqual([none, nested, asFolder], [null, null, null]);
    assert.deepEqual(found, { kind: "public", port: 4000 });
  });

  it("follows a symlink to a regular Dockerfile and ignores a broken symlink", async () => {
    const target = join(folder, "actual.Dockerfile");
    const link = join(folder, "frontend.Dockerfile");
    await symlink(join(folder, "missing.Dockerfile"), link);
    const broken = await readDashboardBuild(folder);
    await rm(link);
    await writeFile(target, "FROM node:24\nEXPOSE 4200\n");
    await symlink(target, link);
    const linked = await readDashboardBuild(folder);

    assert.equal(broken, null);
    assert.deepEqual(linked, { kind: "public", port: 4200 });
  });

  it("names the dashboard after the project, and after the environment outside Production, within the length AntelopeJS Cloud takes", () => {
    const long = "a-project-whose-name-is-rather-long-indeed";

    assert.equal(
      serviceAppName("acme-blog", "production", DASHBOARD_SERVICE),
      "acme-blog-dashboard",
    );
    assert.equal(
      serviceAppName("acme-blog", "staging", DASHBOARD_SERVICE),
      "acme-blog-staging-dashboard",
    );
    assert.equal(
      serviceAppName(long, "production", DASHBOARD_SERVICE),
      "a-project-whose-name-is-rather-dashboard",
    );
    assert.equal(
      serviceAppName(long, "staging", DASHBOARD_SERVICE),
      "a-project-whose-name-i-staging-dashboard",
    );
    assert.match(
      serviceAppName(
        long,
        "an-environment-with-a-long-name",
        DASHBOARD_SERVICE,
      ),
      /^a-project-whose-an-enviro-[0-9a-f]{4}-dashboard$/,
    );
    for (const environment of ["production", "staging", "preview", "qa"]) {
      assert.equal(
        serviceAppName(long, environment, DASHBOARD_SERVICE).length <= 40,
        true,
      );
      assert.doesNotMatch(
        serviceAppName(long, environment, DASHBOARD_SERVICE),
        /--/,
      );
    }
  });

  it("gives two environments whose long names start alike different names", () => {
    const names = ["customer-acme-one", "customer-acme-two"].map((name) =>
      serviceAppName("shop", name, DASHBOARD_SERVICE),
    );

    assert.notEqual(names[0], names[1]);
    for (const name of names) assert.match(name, /^shop-customer-[^-]/);
  });
});
