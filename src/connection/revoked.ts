/**
 * Whose credential AntelopeJS Cloud refused: the token a Cloud development
 * environment gave the module (`managed`), or a person's sign-in. A refused
 * read carries it, and so does the view of a connection.
 */
interface RefusedCredential {
  readonly managed: boolean;
}

/** The refusal a route answers for a refused credential: its text is under `dms_antelope_cloud.errors`. */
export type RevokedError = "sign_in_revoked" | "environment_token_revoked";

/** The title and the explanation of a refused credential. */
interface RevokedNotice {
  readonly title: string;
  readonly description: string;
}

const SIGN_IN = {
  title: "Your AntelopeJS Cloud sign-in was revoked",
  summary: "AntelopeJS Cloud refused the stored sign-in",
  error: "sign_in_revoked",
} as const;

const ENVIRONMENT_TOKEN = {
  title: "AntelopeJS Cloud no longer accepts this environment's token",
  description:
    "AntelopeJS Cloud issues this token for the development environment, so there is no sign-in here. In the AntelopeJS Cloud console, the owners of the workspace see the tokens of its development environments that are still accepted.",
  summary: "AntelopeJS Cloud refused this environment's token",
  error: "environment_token_revoked",
} as const;

/**
 * What a page shows for a credential AntelopeJS Cloud refuses. A person signs
 * in again, so the notice is `signIn` under the title of a revoked sign-in:
 * the page's own words for it, with its links. Nobody signs in for the token
 * of a development environment, which AntelopeJS Cloud issues: the notice
 * names that token and carries nothing of `signIn`, so it leads to no
 * sign-in.
 */
export function revokedNotice<SignIn extends { readonly description: string }>(
  credential: RefusedCredential,
  signIn: SignIn,
): RevokedNotice | (SignIn & RevokedNotice) {
  if (credential.managed) {
    const { title, description } = ENVIRONMENT_TOKEN;
    return { title, description };
  }
  return { ...signIn, title: SIGN_IN.title };
}

/** A refused credential in one line, for the detail of a row. */
export function revokedSummary(credential: RefusedCredential): string {
  return (credential.managed ? ENVIRONMENT_TOKEN : SIGN_IN).summary;
}

/** The error a route refuses with once AntelopeJS Cloud refused the credential. */
export function revokedError(credential: RefusedCredential): RevokedError {
  return (credential.managed ? ENVIRONMENT_TOKEN : SIGN_IN).error;
}
