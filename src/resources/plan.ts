import type { ResourcePlan } from "@antelopejs/cloud-sdk";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import type {
  ConfirmDialogImpact,
  ConfirmDialogSerialized,
} from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { dependencies, monthlyCostText } from "./format";
import { unknownEnvironmentTexts } from "./content";
import { databaseNameOf, shownVersionOf } from "./product-name";
import { refusalMessageKey } from "./refusals";
import type { ResourcesRead } from "./read";
import { guardTexts } from "./guard";

const PLAN_ICONS = {
  create: "i-ph-plus",
  existing: "i-ph-equals",
  unprovided: "i-ph-prohibit",
  refusal: "i-ph-warning",
} as const;

function impactRows(plan: ResourcePlan): ConfirmDialogImpact[] {
  return [
    ...plan.create.map((planned) => ({
      icon: PLAN_ICONS.create,
      label: [
        databaseNameOf(planned),
        shownVersionOf(planned),
        "for",
        planned.module,
      ]
        .filter(Boolean)
        .join(" "),
      count: planned.monthlyCost
        ? monthlyCostText(planned.monthlyCost)
        : undefined,
    })),
    ...plan.existing.map(({ name, module }) => ({
      icon: PLAN_ICONS.existing,
      label: `${name} already runs for ${module}`,
    })),
    ...plan.unprovided.map((need) => ({
      icon: PLAN_ICONS.unprovided,
      label: `${need.resource} for ${need.module}: AntelopeJS Cloud cannot provide it`,
    })),
    ...plan.refusals.map((refusal) => ({
      icon: PLAN_ICONS.refusal,
      label: refusalMessageKey(refusal),
    })),
  ];
}

function summaryOf(plan: ResourcePlan): string {
  const sentences: string[] = [];
  if (plan.cost) sentences.push(`Monthly cost: ${monthlyCostText(plan.cost)}.`);
  const unbacked = plan.create.filter(({ backups }) => !backups);
  if (unbacked.length > 0) {
    sentences.push(
      `${unbacked.map(databaseNameOf).join(", ")} ${unbacked.length === 1 ? "runs" : "run"} without backups: keep nothing in ${unbacked.length === 1 ? "it" : "them"} that you cannot rebuild.`,
    );
  }
  const { servicesPerEnvironment, databasesPerEnvironment } = plan.limits;
  const ceilings = [
    ["Services", servicesPerEnvironment],
    ["Databases", databasesPerEnvironment],
  ] as const;
  for (const [name, use] of ceilings) {
    if (use) {
      sentences.push(
        `${name}: ${use.used} / ${use.ceiling} now, ${use.afterApply} after.`,
      );
    }
  }
  return sentences.join(" ");
}

/**
 * The dialog "Review plan" opens: the plan as Cloud computes it, and the
 * button that applies it only when Cloud can. A plan it refuses, as on the
 * Free plan, shows its refusals and nothing to confirm.
 */
export function planDialog(read: ResourcesRead): ConfirmDialogSerialized {
  if (read.kind === "unknown_environment") {
    const { title, description } = unknownEnvironmentTexts(read.requested);
    return serializeConfirmDialog({ title, description, blocked: true });
  }
  if (read.kind !== "ok") {
    const { title, description } = guardTexts(read);
    return serializeConfirmDialog({ title, description, blocked: true });
  }
  const { plan, environment } = read;
  if (plan.create.length === 0) {
    return serializeConfirmDialog({
      title: `Nothing to create on ${environment.name}`,
      description:
        "Every database the modules need already runs, or AntelopeJS Cloud cannot provide it.",
      icon: "i-ph-cube",
      impact: impactRows(plan),
      blocked: true,
    });
  }
  const count = dependencies(plan.create.length);
  return serializeConfirmDialog({
    title: plan.canApply
      ? `Create ${count} on ${environment.name}?`
      : `${environment.name} cannot create ${count} yet`,
    description: summaryOf(plan),
    icon: "i-ph-cube",
    color: plan.canApply ? "primary" : "warning",
    confirmLabel: `Create on ${environment.name}`,
    impact: impactRows(plan),
    blocked: !plan.canApply,
  });
}
