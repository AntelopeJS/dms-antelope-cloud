import type { NullPrototype } from "../null-prototype";
import type { GuardFallback } from "@antelopejs/interface-dms/base/guard";
import { revokedNotice } from "../connection/revoked";
import { missingProjectText } from "../connection/missing";
import { modulePageSlug } from "../pages/slugs";
import type { ResourcesRead } from "./read";

/** What the Resources page's `Guard` reads: whether there is anything to show, and why not. */
export interface ResourcesGuardAnswer {
  ready: boolean;
  /** Laid over the Guard's fallback: why the page has nothing to show. */
  emptyState?: GuardFallback;
}

type Unavailable = Exclude<
  ResourcesRead,
  { kind: "ok" | "unknown_environment" }
>;

interface GuardText {
  readonly title: string;
  readonly description: string;
  readonly icon: string;
}

const OPEN_CONNECTION = [
  { label: "Open Connection", to: modulePageSlug("connection") },
];

const SIGN_IN_AGAIN = {
  description: "Sign in again to read what runs for each environment.",
  actions: OPEN_CONNECTION,
};

const REVOKED_ICON = "i-ph-key";

const GUARD_TEXTS = {
  __proto__: null,
  not_connected: {
    title: "Not connected to AntelopeJS Cloud",
    description:
      "Connect this DMS to an AntelopeJS Cloud workspace to see what runs for each environment.",
    icon: "i-ph-plugs-connected",
  },
  no_project: {
    title: "No project chosen",
    description:
      "Choose the project this DMS publishes to see what runs for each of its environments.",
    icon: "i-ph-folder-simple",
  },
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description:
      "Its access does not cover what runs for this project's environments.",
    icon: "i-ph-lock-key",
  },
  unreachable: {
    title: "AntelopeJS Cloud did not answer",
    description: "Try again in a moment.",
    icon: "i-ph-cloud-slash",
  },
  missing: {
    title: "This project has no environment",
    get description() {
      return missingProjectText(
        "AntelopeJS Cloud lists no environment for the chosen project, or the project is gone. Choose a project again.",
      );
    },
    icon: "i-ph-magnifying-glass",
  },
} as const satisfies NullPrototype<
  Record<Exclude<Unavailable["kind"], "revoked">, GuardText>
>;

/** The title and the description of why a read has nothing to show. */
export function guardTexts(read: Unavailable): {
  readonly title: string;
  readonly description: string;
} {
  return read.kind === "revoked"
    ? revokedNotice(read, SIGN_IN_AGAIN)
    : GUARD_TEXTS[read.kind];
}

/**
 * The answer of the Guard route: ready, or the reason there is nothing to
 * show with a link to the Connection page. A refused token of a development
 * environment gets no link: nobody signs in there. An environment the
 * project does not list keeps the page, so the owner can choose another.
 */
export function guardAnswer(read: ResourcesRead): ResourcesGuardAnswer {
  if (read.kind === "ok" || read.kind === "unknown_environment") {
    return { ready: true };
  }
  return {
    ready: false,
    emptyState:
      read.kind === "revoked"
        ? { icon: REVOKED_ICON, ...revokedNotice(read, SIGN_IN_AGAIN) }
        : { ...GUARD_TEXTS[read.kind], actions: OPEN_CONNECTION },
  };
}
