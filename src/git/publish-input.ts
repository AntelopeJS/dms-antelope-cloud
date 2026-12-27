import { type ZodError, z } from "zod";
import { isValidEnvironmentName } from "./refs";
import { invalidInput, type Refusal } from "./refusal";

const MAX_MESSAGE = 500;
const MAX_VERSION_NAME = 120;
const MAX_RELEASE_NOTES = 5_000;
const SINGLE_LINE = /^[^\r\n]*$/u;
const IDENTITY_UNSAFE = /[<>\n\r]/gu;
const NULL_CHARACTER = "\0";
const WHOLE_BODY = "body";
const MESSAGE_FIELD = "message";

/** Whether git can be given a text as an argument, which ends at a null character. */
function isArgument(text: string): boolean {
  return !text.includes(NULL_CHARACTER);
}

/**
 * The body of a publish request. The commit message may be left out or empty
 * when the publish pushes a pending version again; a new version needs one,
 * which the publish checks once it knows which it makes.
 */
export const publishInputSchema = z.object(
  {
    message: z
      .string()
      .trim()
      .max(
        MAX_MESSAGE,
        `Keep the commit message under ${MAX_MESSAGE} characters.`,
      )
      .refine(isArgument, "Remove the null character from the commit message.")
      .optional(),
    versionName: z
      .string()
      .trim()
      .max(
        MAX_VERSION_NAME,
        `Keep the version name under ${MAX_VERSION_NAME} characters.`,
      )
      .regex(SINGLE_LINE, "Write the version name on one line.")
      .refine(isArgument, "Remove the null character from the version name.")
      .optional(),
    releaseNotes: z
      .string()
      .trim()
      .max(
        MAX_RELEASE_NOTES,
        `Keep the release notes under ${MAX_RELEASE_NOTES} characters.`,
      )
      .refine(isArgument, "Remove the null character from the release notes.")
      .optional(),
    environment: z
      .string({ required_error: "Choose an environment." })
      .refine(
        isValidEnvironmentName,
        "Name the environment in lowercase letters, digits and dashes, such as preview.",
      ),
  },
  { invalid_type_error: "Send the publish request as a JSON object." },
);

/** What the owner sends to publish the working copy as a version. */
export type PublishInput = z.infer<typeof publishInputSchema>;

/** Who a publish's commit and tag are written as. */
export type GitIdentity = { readonly name: string; readonly email: string };

/** The refusal of a request for a new version that has no commit message. */
export function missingMessage(): Refusal {
  return invalidInput(MESSAGE_FIELD, "Write a commit message.");
}

/** The refusal naming the first field a publish request gets wrong. */
export function inputRefusal(error: ZodError<unknown>): Refusal {
  const [issue] = error.issues;
  const [field = WHOLE_BODY] = issue?.path ?? [];
  return invalidInput(
    String(field),
    issue?.message ?? "Send the publish request as a JSON object.",
  );
}

/**
 * The name and email of a DMS user as git accepts them, or `null` when either
 * is empty, so that git falls back to the repository's configuration.
 */
export function gitIdentity(user: {
  readonly name: string;
  readonly email: string;
}): GitIdentity | null {
  const name = user.name.replace(IDENTITY_UNSAFE, "").trim();
  const email = user.email.replace(IDENTITY_UNSAFE, "").trim();
  return name && email ? { name, email } : null;
}
