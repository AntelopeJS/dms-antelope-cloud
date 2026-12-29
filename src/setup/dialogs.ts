import type { CloudApi } from "@antelopejs/cloud-sdk";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import type { CloudRead } from "../connection/cloud";
import { revokedNotice } from "../connection/revoked";
import { environmentLabel } from "../environments/pipeline";
import { environmentBranch } from "../git/refs";
import { EXTRA_STAGES, type ExtraStage, type StoredSetup } from "./store";

/** What AntelopeJS Cloud lets a new project be, as it answers it. */
export type Onboarding = Awaited<ReturnType<CloudApi["onboardingState"]>>;

const UNAVAILABLE = {
  missing: {
    title: "AntelopeJS Cloud did not say where projects go",
    description: "Try again in a moment.",
  },
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description: "Its access does not reach where projects go.",
  },
  unreachable: {
    title: "AntelopeJS Cloud did not answer",
    description: "Try again in a moment.",
  },
} as const;

/** The dialog that plans a new project: its name, from the folder's, and its region. */
export function newProjectDialog(
  onboarding: CloudRead<Onboarding> | undefined,
  suggestedSlug: string,
): ConfirmDialogSerialized {
  if (onboarding === undefined) {
    return serializeConfirmDialog({
      title: "Not connected to AntelopeJS Cloud",
      description: "Connect this DMS before you plan a project.",
      blocked: true,
    });
  }
  if (onboarding.kind === "revoked") {
    return serializeConfirmDialog({
      ...revokedNotice(onboarding, {
        description: "Sign in again on the Connection page.",
      }),
      blocked: true,
    });
  }
  if (onboarding.kind !== "ok") {
    return serializeConfirmDialog({
      ...UNAVAILABLE[onboarding.kind],
      blocked: true,
    });
  }
  const { canCreateProjects, regions, defaultRegion } = onboarding.value;
  if (!canCreateProjects) {
    return serializeConfirmDialog({
      title: "This workspace can't create a project",
      description: "Link a project it has instead.",
      blocked: true,
    });
  }
  return serializeConfirmDialog({
    title: "Create a project",
    description:
      "Nothing is created on AntelopeJS Cloud before you apply the plan.",
    icon: "i-ph-plus",
    confirmLabel: "Plan this project",
    fields: [
      {
        id: "slug",
        label: "Project name",
        required: true,
        hint: "From the folder name. Its addresses start with it.",
        type: new DefaultDataTypes.StringType(),
        defaultValue: suggestedSlug,
      },
      {
        id: "region",
        label: "Region",
        required: true,
        hint: "Can't be changed later.",
        type: new DefaultDataTypes.SelectType({
          items: regions.map((region) => ({ label: region, value: region })),
        }),
        defaultValue: defaultRegion,
      },
    ],
  });
}

const STAGE_TEXTS = {
  preview: "Receives your publishes first, to try a version.",
  staging: "Checks a version before it reaches Production.",
} as const satisfies Record<ExtraStage, string>;

/** The dialog that plans the stages beside Production. */
export function stagesDialog(
  setup: StoredSetup | undefined,
): ConfirmDialogSerialized {
  if (!setup) {
    return serializeConfirmDialog({
      title: "Choose the project first",
      description: "The environments are planned for a project.",
      blocked: true,
    });
  }
  return serializeConfirmDialog({
    title: "Environments",
    description:
      "Production comes with the project. Each stage you add promotes to the next one.",
    icon: "i-ph-stack",
    confirmLabel: "Save environments",
    fields: EXTRA_STAGES.map((stage) => ({
      id: stage,
      type: new DefaultDataTypes.BooleanType({
        display: "card",
        icon: "i-ph-git-branch",
        label: `${environmentLabel(stage)} · ${environmentBranch(stage)}`,
        description: STAGE_TEXTS[stage],
      }),
      defaultValue: setup.environments.includes(stage),
    })),
  });
}
