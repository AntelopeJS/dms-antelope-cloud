import type { GuardFallback } from "@antelopejs/interface-dms/base/guard";
import { modulePageSlug } from "../pages/navigation";
import type { ResourcesRead } from "./read";

/** What the Resources page's `Guard` reads: whether there is anything to show, and why not. */
export interface ResourcesGuardAnswer {
  ready: boolean;
  /** Laid over the Guard's fallback: why the page has nothing to show. */
  emptyState?: GuardFallback;
}

type Unavailable = Exclude<ResourcesRead["kind"], "ok">;

interface GuardText {
  readonly title: string;
  readonly description: string;
  readonly icon: string;
}

const GUARD_TEXTS = {
  not_connected: {
    title: "Not connected to Antelope Cloud",
    description:
      "Connect this DMS to an Antelope Cloud workspace to see what runs for each environment.",
    icon: "i-ph-plugs-connected",
  },
  no_project: {
    title: "No project chosen",
    description:
      "Choose the project this DMS publishes to see what runs for each of its environments.",
    icon: "i-ph-folder-simple",
  },
  revoked: {
    title: "Your Antelope Cloud sign-in was revoked",
    description: "Sign in again to read what runs for each environment.",
    icon: "i-ph-key",
  },
  unreachable: {
    title: "Antelope Cloud did not answer",
    description: "Try again in a moment.",
    icon: "i-ph-cloud-slash",
  },
  missing: {
    title: "Antelope Cloud has no such environment",
    description:
      "The project or the environment is gone. Choose a project again.",
    icon: "i-ph-magnifying-glass",
  },
} as const satisfies Record<Unavailable, GuardText>;

/** The title and the description of why a read has nothing to show. */
export function guardTexts(kind: Unavailable): GuardText {
  return GUARD_TEXTS[kind];
}

/** The answer of the Guard route: ready, or the reason there is nothing to show with a link to the Connection page. */
export function guardAnswer(read: ResourcesRead): ResourcesGuardAnswer {
  if (read.kind === "ok") return { ready: true };
  return {
    ready: false,
    emptyState: {
      ...guardTexts(read.kind),
      actions: [{ label: "Open Connection", to: modulePageSlug("connection") }],
    },
  };
}
