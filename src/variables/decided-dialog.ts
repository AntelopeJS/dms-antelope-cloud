import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import type {
  ConfirmDialogImpact,
  ConfirmDialogSerialized,
} from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { listed } from "../setup/lacks-text";
import type {
  DecidedPlan,
  LeftReason,
  LeftValue,
  PlannedValue,
} from "./decided";
import { unavailableDialog } from "./dialogs";
import type { EnvironmentDecided, VariablesRead } from "./read";

const ICONS = {
  app_address: "i-ph-globe",
  dashboard_address: "i-ph-globe",
  fixed: "i-ph-plus",
  volume: "i-ph-hard-drives",
  secret: "i-ph-lock-key",
  setupToken: "i-ph-key",
  left: "i-ph-pencil-simple",
} as const;

/** Why a variable is left to the person, as the end of its line. */
const LEFT: Record<LeftReason, string> = {
  yours: "yours to set, on its row",
  app_needs_volume:
    "the app can't start until this names a folder on a persistent, writable volume: add a volume to the app in its service settings on AntelopeJS Cloud, then set this to a folder on it",
  resources:
    "a database of the environment publishes it: connect it on the Resources page",
  app_has_no_address:
    "the app has no address yet: open it on the Environments page",
  dashboard_has_no_address:
    "the dashboard has no address yet: add or open it on the Environments page",
  shared_held:
    "the app and the dashboard share this secret and one of them holds it: set the same value on the other, or remove it there to have both generated",
  dashboard_first:
    "the dashboard shares this secret and does not run yet: add the dashboard on the Environments page first",
};

function line({ serviceName, key }: PlannedValue | LeftValue): string {
  return `${serviceName} · ${key}`;
}

/** The services that get one same generated value, by group. */
function sharers(plan: DecidedPlan): ReadonlyMap<string, readonly string[]> {
  const groups = new Map<string, string[]>();
  for (const { serviceName, content } of plan.sets) {
    if (content.kind !== "secret") continue;
    groups.set(content.group, [
      ...(groups.get(content.group) ?? []),
      serviceName,
    ]);
  }
  return groups;
}

/**
 * A variable the action sets, as a line of the dialog: an address or a
 * header name with its value, a secret as the fact that one is generated.
 * No line carries a generated value: none exists before the action runs.
 */
function setRow(
  planned: PlannedValue,
  groups: ReadonlyMap<string, readonly string[]>,
): ConfirmDialogImpact {
  const { content } = planned;
  if (content.kind === "plain") {
    return {
      icon: ICONS[content.from],
      label: `${line(planned)}: ${content.value}`,
    };
  }
  if (content.kind === "setup_token") {
    return {
      icon: ICONS.setupToken,
      label: `${line(planned)}: the setup token, generated now and copied to your clipboard, once`,
    };
  }
  const shared = groups.get(content.group) ?? [];
  return {
    icon: ICONS.secret,
    label:
      shared.length > 1
        ? `${line(planned)}: a secret generated now, the same on ${listed(shared)}`
        : `${line(planned)}: a secret generated now`,
  };
}

function leftRow(left: LeftValue): ConfirmDialogImpact {
  return { icon: ICONS.left, label: `${line(left)}: ${LEFT[left.reason]}` };
}

function summaryOf({ sets, left }: DecidedPlan): string {
  const sentences = [
    "AntelopeJS Cloud sets what it can decide: the addresses of the app and the dashboard, and the secrets this project owns, generated on this server and sent as secrets. No value a service holds is replaced.",
  ];
  if (sets.some(({ content }) => content.kind === "setup_token")) {
    sentences.push(
      "The setup token is copied to your clipboard when the values are set, and shown nowhere again: paste it somewhere safe.",
    );
  }
  if (left.length > 0) {
    sentences.push(
      `${left.length} ${left.length === 1 ? "variable stays" : "variables stay"} yours to set.`,
    );
  }
  return sentences.join(" ");
}

function dialogOf({
  environmentName,
  plan,
}: EnvironmentDecided): ConfirmDialogSerialized {
  const left = plan.left.map(leftRow);
  if (plan.sets.length === 0) {
    return serializeConfirmDialog({
      title: `Nothing to set on ${environmentName}`,
      description:
        left.length > 0
          ? "Every value AntelopeJS Cloud can decide is set. What is listed is yours to set."
          : "Every value AntelopeJS Cloud can decide is set.",
      icon: "i-ph-magic-wand",
      impact: left,
      blocked: true,
    });
  }
  const groups = sharers(plan);
  const count = plan.sets.length;
  return serializeConfirmDialog({
    title: `Set ${count} ${count === 1 ? "value" : "values"} on ${environmentName}?`,
    description: summaryOf(plan),
    icon: "i-ph-magic-wand",
    color: "primary",
    confirmLabel: `Set on ${environmentName}`,
    impact: [...plan.sets.map((planned) => setRow(planned, groups)), ...left],
  });
}

/**
 * The dialog the action of an environment opens: each variable it sets, on
 * which service, with its value when everyone may read it, and each missing
 * variable it leaves to the person, with the reason. Nothing to confirm
 * when it sets none.
 *
 * @param environment The environment, by id or by name
 */
export function decidedDialog(
  read: VariablesRead,
  environment: string,
): ConfirmDialogSerialized {
  if (read.kind !== "ok") return unavailableDialog(read);
  const decided = read.decided.find(
    ({ environmentId, environmentName }) =>
      environmentId === environment || environmentName === environment,
  );
  if (!decided) {
    return serializeConfirmDialog({
      title: "AntelopeJS Cloud has no such environment in this project",
      description: "Reload the page: its environments changed.",
      blocked: true,
    });
  }
  return dialogOf(decided);
}
