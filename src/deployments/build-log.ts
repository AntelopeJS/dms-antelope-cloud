import type { CloudApi } from "@antelopejs/cloud-sdk";
import { z } from "zod";

const lineSchema = z.object({
  at: z.string(),
  level: z.string(),
  message: z.string(),
  instance: z.string().nullable(),
});

/** A line of a build's log, as its viewer shows it. */
export type BuildLogLine = z.infer<typeof lineSchema>;

/**
 * The end of a build's log: its newest lines, oldest first. `truncated`
 * says the read reached its bound, so the log may hold older lines.
 */
export interface BuildLogTail {
  readonly lines: readonly BuildLogLine[];
  readonly truncated: boolean;
}

/** The most lines of a build's log the module reads and shows. */
const BUILD_LOG_LINES = 300;

/** The longest line shown whole; a longer one is cut and ends with an ellipsis. */
const MAX_LINE_LENGTH = 2000;
const ELLIPSIS = "…";

function bounded(line: BuildLogLine): BuildLogLine {
  if (line.message.length <= MAX_LINE_LENGTH) return line;
  return {
    ...line,
    message: `${line.message.slice(0, MAX_LINE_LENGTH)}${ELLIPSIS}`,
  };
}

/**
 * Reads the end of a build's log from AntelopeJS Cloud: one bounded read,
 * at most {@link BUILD_LOG_LINES} lines after the line that names how the
 * build runs, each cut to 2000 characters.
 *
 * @throws The SDK's error when the Cloud refuses the read, as for a build it
 *   no longer knows, and an `Error` when the Cloud ends the stream with its
 *   `error` event.
 */
export async function readBuildLog(
  api: CloudApi,
  buildId: string,
): Promise<BuildLogTail> {
  const lines: BuildLogLine[] = [];
  let read = 0;
  const events = api.buildLogs(buildId, {
    follow: false,
    limit: BUILD_LOG_LINES,
  });
  for await (const event of events) {
    if (event.event === "error") {
      throw new Error("AntelopeJS Cloud could not serve the build log");
    }
    if (event.event === "end") break;
    const line = lineSchema.safeParse(event.data);
    if (event.event !== "log" || !line.success) continue;
    if (event.id) read += 1;
    lines.push(bounded(line.data));
    if (read >= BUILD_LOG_LINES) break;
  }
  return { lines, truncated: read >= BUILD_LOG_LINES };
}
