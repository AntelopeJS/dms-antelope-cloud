/**
 * The variables the dashboard of a DMS reads from its environment: it loads
 * no `antelope.config.ts` at start, so no `envOverrides` entry names them.
 */
export const DASHBOARD_VARIABLES = {
  /** The address of the API it calls. */
  apiBaseUrl: "DMS_API_BASE_URL",
  /** Its own address, as browsers reach it. */
  clientBaseUrl: "DMS_CLIENT_BASE_URL",
  /** What it signs its sessions with. */
  sessionSecret: "DMS_SESSION_SECRET",
  /** What it proves itself to the API with: the API holds the same value. */
  bootstrapSecret: "DMS_BOOTSTRAP_SECRET",
  /** What the API signs its calls to the dashboard's e-mail renderer with: the API holds the same value. */
  htmlRenderSecret: "DMS_HTML_RENDER_SECRET",
} as const;

/** The names of {@link DASHBOARD_VARIABLES}, in the order pages list them. */
export const DASHBOARD_KEYS: readonly string[] =
  Object.values(DASHBOARD_VARIABLES);

/**
 * The variable a dashboard reads the name of the header the hosting platform
 * overwrites with the client's address from. It runs without it, and then
 * takes the address of the platform's gateway for every visitor's.
 */
export const CLIENT_IP_VARIABLE = "DMS_CLIENT_IP_HEADER";

/**
 * The variable the API of a DMS reads the setup token from: the token the
 * first owner of a deployed instance registers with. The DMS reads it from
 * its environment, not through `envOverrides`.
 */
export const SETUP_TOKEN_VARIABLE = "DMS_SETUP_TOKEN";
