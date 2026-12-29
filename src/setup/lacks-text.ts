import { environmentLabel } from "../environments/pipeline";
import type {
  EnvironmentLack,
  EnvironmentLacks,
  VariableSource,
} from "./lacks";

const SOURCE_TEXTS = {
  generated: "Generated secret",
  reference: "Follows its database",
  address: "Public address",
  volume: "Folder on the volume",
  fixed: "Fixed value",
  held: "The other service holds it: remove it on Variables, then apply again",
  yours: "You set it",
} as const satisfies Record<VariableSource, string>;

/** How a page says where the value of a lacking variable comes from. */
export function sourceText(source: VariableSource): string {
  return SOURCE_TEXTS[source];
}

/** What a lack is, in a few words that follow "lacks": "its app", "MONGO_URL of the app". */
export function lackSentence(lack: EnvironmentLack): string {
  switch (lack.kind) {
    case "environment":
      return "the environment itself";
    case "app":
      return "its app";
    case "app_address":
      return "the app's public address";
    case "app_volume":
      return "the app's volume";
    case "dashboard":
      return "its dashboard";
    case "dashboard_address":
      return "the dashboard's public address";
    case "resource":
      return `its ${lack.label}`;
    case "variable":
      return lack.source === "held"
        ? `${lack.key} of the ${lack.serviceName}, a secret the other service holds: remove its value on the Variables page, then apply the plan to generate both`
        : `${lack.key} of the ${lack.serviceName}`;
  }
}

/** `a`, `a and b`, `a, b and c`. */
export function listed(parts: readonly string[]): string {
  const last = parts[parts.length - 1];
  return parts.length < 2
    ? (last ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${last}`;
}

/**
 * That the project does not have an environment of the plan. An apply creates
 * a stage, and never Production.
 */
function absentText(name: string): string {
  const label = environmentLabel(name);
  return name === "production"
    ? `${label} does not exist in this project: create it on the Environments page.`
    : `${label} does not exist in this project.`;
}

/**
 * What the environments lack that stops them, in a sentence such as
 * "Production lacks its app, its MongoDB 8.0 and 5 variables." The variables
 * are counted: the plan names each one.
 */
export function lacksText(environments: readonly EnvironmentLacks[]): string {
  return environments
    .map(({ name, lacks }) =>
      lacks.some(({ kind }) => kind === "environment")
        ? absentText(name)
        : `${environmentLabel(name)} lacks ${lacksSummary(lacks)}.`,
    )
    .join(" ");
}

/**
 * What an environment lacks, its services and databases named and its
 * variables counted: "its app, its MongoDB 8.0 and 5 variables".
 */
export function lacksSummary(lacks: readonly EnvironmentLack[]): string {
  const parts = lacks
    .filter(({ kind }) => kind !== "variable")
    .map(lackSentence);
  const variables = lacks.filter(({ kind }) => kind === "variable").length;
  if (variables > 0) {
    parts.push(variables === 1 ? "1 variable" : `${variables} variables`);
  }
  return listed(parts);
}
