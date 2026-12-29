import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { type MockCloud, startMockCloud } from "../mock-cloud";
import { MOCK_CLOUD_PORT } from "../stack";
import type { PostBody } from "./api";
import { stopHostFollowers } from "./host";
import { postTo, readRoute, routePath } from "./pages";

const POLL_MS = 20;
/** How often a sign-in that {@link startSignIn} started is polled, in seconds. */
export const SIGN_IN_POLL_S = 0.01;
const MS_PER_S = 1_000;
const WAIT_MS = 8_000;
const SLOW_TEST_MS = 10_000;

/** The routes the Connection page's blocks read. */
export const READ_ROUTES = [
  "/banner",
  "/state",
  "/account",
  "/workspace",
  "/repository",
  "/disconnect-banner",
  "/sign-out-banner",
  "/project-dialog",
  "/api-status",
] as const;

/** The routes the Connection page's buttons post to. */
export const WRITE_ROUTES = [
  "/connect",
  "/cancel",
  "/project",
  "/disconnect",
  "/sign-out",
] as const;

/** The path of a route of the Connection page. */
export function connectionPath(route: string): string {
  return routePath("connection", route);
}

/** The path the dashboard reads the Connection page's layout from. */
export const LAYOUT_PATH = connectionPath("/pagelayout");

/**
 * Reads a route of the Connection page as the owner and parses its answer,
 * `null` when it sends none.
 */
export function readParsed<T>(
  route: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  return readRoute("connection", route, schema);
}

/** Posts to a route of the Connection page as the owner, with `body` or `{}`. */
export function postRoute(
  route: string,
  body: PostBody = {},
): Promise<Response> {
  return postTo("connection", route, body);
}

/**
 * Reads `read` until `holds` accepts its value or the wait runs out, and
 * gives the last value read either way. Reads again every `pollMs`.
 */
export async function eventually<T>(
  read: () => Promise<T>,
  holds: (value: T) => boolean,
  pollMs = POLL_MS,
): Promise<T> {
  const deadline = Date.now() + WAIT_MS;
  let value = await read();
  while (!holds(value) && Date.now() < deadline) {
    await sleep(pollMs);
    value = await read();
  }
  return value;
}

/** The `KeyValueList` items schema shared across Connection and Setup tests. */
export const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      tone: z.string().optional(),
      detail: z.string().optional(),
      to: z.string().optional(),
    }),
  ),
});

/** A row of a `KeyValueList` route, with the fields the tests check. */
export type Item = z.infer<typeof itemsSchema>["items"][number];

/** The rows of a `KeyValueList` route of the Connection page. */
export async function readItems(route: string): Promise<Item[]> {
  return (await readParsed(route, itemsSchema)).items;
}

const guardSchema = z.object({
  connected: z.boolean(),
  emptyState: z
    .object({
      title: z.string(),
      code: z.object({ content: z.string() }),
      actions: z.array(z.object({ label: z.string(), to: z.string() })),
    })
    .optional(),
});

/** What the page's `Guard` reads. */
export function readState(): Promise<z.infer<typeof guardSchema>> {
  return readParsed("/state", guardSchema);
}

const bannerSchema = z
  .object({
    title: z.string(),
    actions: z.array(
      z.object({
        label: z.string(),
        target: z.object({ url: z.string() }).optional(),
        to: z.string().optional(),
        confirm: z.unknown().optional(),
      }),
    ),
  })
  .nullable();

/** A fetched banner of the page, as the tests read it. */
export type BannerAnswer = z.infer<typeof bannerSchema>;

/**
 * Each action of a banner as its label and where it leads: the route a
 * button calls, or the page a link opens.
 */
export function actionTargets(
  banner: BannerAnswer,
): [string, string | undefined][] {
  return (banner?.actions ?? []).map(({ label, target, to }) => [
    label,
    target?.url ?? to,
  ]);
}

/** A fetched banner of the page: its title and its buttons, `null` for none. */
export function readBanner(route = "/banner"): Promise<BannerAnswer> {
  return readParsed(route, bannerSchema);
}

/** The title of a banner, `null` for no banner. */
export function titleOf(banner: BannerAnswer): string | null {
  return banner?.title ?? null;
}

/**
 * Starts a sign-in whose device code asks for a poll every
 * {@link SIGN_IN_POLL_S}, so a test does not wait the whole second of the
 * other codes for the module to read what the mock decided.
 */
export async function startSignIn(mock: MockCloud): Promise<void> {
  mock.setNextDeviceInterval(SIGN_IN_POLL_S);
  const connect = await postRoute("/connect");
  if (!connect.ok) throw new Error(`Connect answered ${connect.status}`);
}

/** Starts a sign-in and approves it on the mock, then waits until the page reads it. */
export async function signIn(mock: MockCloud): Promise<void> {
  await startSignIn(mock);
  mock.decideDevice("approve");
  const state = await eventually(
    readState,
    ({ connected }) => connected,
    SIGN_IN_POLL_S * MS_PER_S,
  );
  if (!state.connected) throw new Error("The sign-in was not approved in time");
}

/**
 * Runs a mock cloud for each test of the suite, at the address the module
 * under test calls. After each test, stops the followers of the promotions it
 * made and signs the workspace out. Gives the running mock.
 */
export function withMockCloud(): () => MockCloud {
  let mock: MockCloud | undefined;
  beforeEach(async function () {
    this.currentTest?.timeout(SLOW_TEST_MS);
    mock = await startMockCloud({ port: MOCK_CLOUD_PORT });
  });
  afterEach(async () => {
    stopHostFollowers();
    await postRoute("/sign-out");
    await mock?.close();
  });
  return () => {
    if (!mock) throw new Error("The mock cloud is not running");
    return mock;
  };
}

/** Signs the workspace in on the mock and chooses its project, `prj-acme-shop`. */
export async function connectProject(mock: MockCloud): Promise<void> {
  await signIn(mock);
  const choose = await postRoute("/project", { projectId: "prj-acme-shop" });
  if (!choose.ok) throw new Error(`Choose project answered ${choose.status}`);
}
