/** The module's options in a project's `antelope.config.ts`. */
export interface AntelopeCloudConfig {
  /** Base URL of the Antelope Cloud API. Defaults to `https://api.antelopejs.cloud`. */
  apiUrl?: string;
}

/** The module's options, parsed once at startup. */
export interface AntelopeCloudSettings {
  /** The API base URL. Its path ends with a slash, so API paths resolve below it. */
  readonly apiUrl: URL;
}

const DEFAULT_API_URL = "https://api.antelopejs.cloud";
const WEB_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * Parses the module's options.
 *
 * @throws When `apiUrl` is not an absolute http or https URL.
 */
export function parseConfig(
  config: AntelopeCloudConfig,
): AntelopeCloudSettings {
  const raw = config.apiUrl ?? DEFAULT_API_URL;
  const apiUrl = URL.parse(raw);
  if (!apiUrl || !WEB_PROTOCOLS.has(apiUrl.protocol)) {
    throw new Error(
      `antelope-cloud: the apiUrl option must be an http or https URL, got "${raw}"`,
    );
  }
  if (!apiUrl.pathname.endsWith("/")) apiUrl.pathname += "/";
  return { apiUrl };
}

let currentSettings = parseConfig({});

/** Parses the options the module was started with and keeps them for its routes. */
export function configureCloudModule(config: AntelopeCloudConfig): void {
  currentSettings = parseConfig(config);
}

/** The options the module was started with. */
export function cloudSettings(): AntelopeCloudSettings {
  return currentSettings;
}
