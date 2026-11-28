import type { KeyObject } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { isCloudModuleConfigured } from "./configured";
import { deriveSealingKey } from "./connection/seal";

/** The module's options in a project's `antelope.config.ts`. */
export interface AntelopeCloudConfig {
  /** Base URL of the AntelopeJS Cloud API. Defaults to `https://api.antelopejs.cloud`. */
  apiUrl?: string;
  /**
   * The secret the AntelopeJS Cloud tokens this server stores are encrypted
   * with: at least 32 characters. Without it the module does not run on this
   * instance, which is what a deployed instance wants. Changing it makes the
   * stored tokens unreadable, so every workspace signs in again.
   */
  secretKey?: string;
  /**
   * Root of the project's git work tree, the repository that Publishing
   * commits, tags and pushes. A relative path resolves against the process's
   * working directory, which is also the default.
   */
  repositoryPath?: string;
  /**
   * How the module follows the deployment a promotion starts, so that open
   * pages show it build, then serve or fail: it reads the environment every
   * `intervalMs` milliseconds, for at most `limitMs`. Defaults to every 5
   * seconds for 10 minutes.
   */
  promotionFollow?: { intervalMs?: number; limitMs?: number };
  /**
   * The connection a Cloud development environment gives this instance: a
   * token limited to one project (deploy and observe), and that project's id.
   * Both set, the module is connected from its first start without a device
   * sign-in, to that project: the token is never stored and never sent to the
   * browser. Both left out, or empty as unset environment variables often
   * read, the module signs in with a device code as usual. One alone is a
   * mistake, and the options parser refuses it.
   */
  managed?: { token?: string; projectId?: string };
}

/** The module's options, parsed once at startup. */
export interface AntelopeCloudSettings {
  /** The API base URL. Its path ends with a slash, so API paths resolve below it. */
  readonly apiUrl: URL;
  /** The AES key derived from `secretKey`. */
  readonly sealingKey: KeyObject;
  /** Absolute path of the project's git work tree. */
  readonly repositoryPath: string;
  /** How often and how long the module reads an environment it promoted to, in milliseconds. */
  readonly promotionFollow: {
    readonly intervalMs: number;
    readonly limitMs: number;
  };
  /** The token and the project of a Cloud development environment, `null` outside one. */
  readonly managed: {
    readonly token: string;
    readonly projectId: string;
  } | null;
}

const DEFAULT_API_URL = "https://api.antelopejs.cloud";
const WEB_PROTOCOLS = new Set(["http:", "https:"]);
const MIN_SECRET_KEY_LENGTH = 32;

function parseApiUrl(raw: string): URL {
  const apiUrl = URL.parse(raw);
  if (!apiUrl || !WEB_PROTOCOLS.has(apiUrl.protocol)) {
    throw new Error(
      `antelope-cloud: the apiUrl option must be an http or https URL, got "${raw}"`,
    );
  }
  if (!apiUrl.pathname.endsWith("/")) apiUrl.pathname += "/";
  return apiUrl;
}

const secretKeySchema = z.string().min(MIN_SECRET_KEY_LENGTH);

function parseSecretKey(secretKey: string | undefined): KeyObject {
  const parsed = secretKeySchema.safeParse(secretKey);
  if (!parsed.success) {
    throw new Error(
      `antelope-cloud: the secretKey option must be a string of at least ${MIN_SECRET_KEY_LENGTH} characters`,
    );
  }
  return deriveSealingKey(parsed.data);
}

const FOLLOW_INTERVAL_MS = 5_000;
const FOLLOW_LIMIT_MS = 600_000;

const promotionFollowSchema = z
  .object({
    intervalMs: z.number().int().positive().default(FOLLOW_INTERVAL_MS),
    limitMs: z.number().int().positive().default(FOLLOW_LIMIT_MS),
  })
  .default({});

function parsePromotionFollow(
  promotionFollow: AntelopeCloudConfig["promotionFollow"],
): AntelopeCloudSettings["promotionFollow"] {
  const parsed = promotionFollowSchema.safeParse(promotionFollow);
  if (!parsed.success) {
    throw new Error(
      "antelope-cloud: the promotionFollow option takes positive whole numbers of milliseconds",
    );
  }
  return parsed.data;
}

const managedSchema = z
  .object({ token: z.string().optional(), projectId: z.string().optional() })
  .nullish();

function parseManaged(
  managed: AntelopeCloudConfig["managed"],
): AntelopeCloudSettings["managed"] {
  const parsed = managedSchema.safeParse(managed);
  if (!parsed.success) {
    throw new Error(
      "antelope-cloud: the managed option takes a token and a projectId, both strings",
    );
  }
  const token = parsed.data?.token?.trim() ?? "";
  const projectId = parsed.data?.projectId?.trim() ?? "";
  if (token === "" && projectId === "") return null;
  if (token === "" || projectId === "") {
    throw new Error(
      "antelope-cloud: the managed option needs both a token and a projectId, or neither",
    );
  }
  return { token, projectId };
}

/**
 * Parses the module's options.
 *
 * @throws When `apiUrl` is not an absolute http or https URL, or `secretKey`
 * is missing or shorter than 32 characters, or `promotionFollow` holds
 * other than positive whole numbers, or `managed` gives only one of its
 * token and its projectId.
 */
export function parseConfig(
  config: AntelopeCloudConfig,
): AntelopeCloudSettings {
  return {
    apiUrl: parseApiUrl(config.apiUrl ?? DEFAULT_API_URL),
    sealingKey: parseSecretKey(config.secretKey),
    repositoryPath: resolve(config.repositoryPath ?? "."),
    promotionFollow: parsePromotionFollow(config.promotionFollow),
    managed: parseManaged(config.managed),
  };
}

let currentSettings: AntelopeCloudSettings | undefined;

/**
 * Parses the options the module was started with and keeps them for its routes.
 *
 * @returns Whether the project configured the module. Without a `secretKey`
 * nothing is parsed or kept, and the module stays out of this instance.
 * @throws As {@link parseConfig} does, when the project did configure it.
 */
export function configureCloudModule(config: AntelopeCloudConfig): boolean {
  currentSettings = isCloudModuleConfigured(config)
    ? parseConfig(config)
    : undefined;
  return currentSettings !== undefined;
}

/**
 * The options the module was started with.
 *
 * @throws Before `construct()` parsed them.
 */
export function cloudSettings(): AntelopeCloudSettings {
  if (!currentSettings) {
    throw new Error("antelope-cloud: the module options are not parsed yet");
  }
  return currentSettings;
}
