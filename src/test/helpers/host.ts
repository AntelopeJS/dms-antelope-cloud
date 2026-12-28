import { createRequire } from "node:module";
import { join } from "node:path";
import { z } from "zod";
import type { AntelopeCloudConfig } from "../../config";
import { TEST_MODULE_OPTIONS, TEST_REPOSITORY_VARIABLE } from "../stack";

/**
 * Loads from `dist/`, as the test host does: the copy of the module compiled
 * with the tests is another one, which no route reads.
 */
const requireFromHost = createRequire(join(process.cwd(), "package.json"));

const configSchema = z.object({ configureCloudModule: z.function() });
const followerSchema = z.object({ stopFollowingPromotions: z.function() });

/** Has the module of the test host read the harness's options again, with `changes` on top. */
export function configureHost(changes: AntelopeCloudConfig = {}): void {
  configSchema.parse(requireFromHost("./dist/config.js")).configureCloudModule({
    ...TEST_MODULE_OPTIONS,
    repositoryPath: process.env[TEST_REPOSITORY_VARIABLE],
    ...changes,
  });
}

/**
 * Stops the followers of the promotions a test made, which otherwise read the
 * mock cloud of the tests after it, and announce to the pages they watch.
 */
export function stopHostFollowers(): void {
  followerSchema
    .parse(requireFromHost("./dist/environments/follower.js"))
    .stopFollowingPromotions();
}
