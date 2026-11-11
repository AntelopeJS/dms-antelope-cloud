/** What writes the repository's refs and pushes them to origin. */
export type GitWriter = "publish" | "promotion";

let publishing = false;
let promotions = 0;
let lastPromotion: Promise<unknown> = Promise.resolve();

function ignore(): void {}

/**
 * Takes the repository's git writes for a publish, until {@link endPublish}
 * gives them back. A publish does not begin while another one runs, nor
 * while a promotion runs or waits for its turn.
 *
 * @returns What holds the writes instead, `null` once the publish holds them.
 */
export function beginPublish(): GitWriter | null {
  if (publishing) return "publish";
  if (promotions > 0) return "promotion";
  publishing = true;
  return null;
}

/** Gives back the git writes a publish took with {@link beginPublish}. */
export function endPublish(): void {
  publishing = false;
}

/** Whether a publish holds the repository's git writes. */
export function isPublishing(): boolean {
  return publishing;
}

/**
 * Runs `promotion` once every promotion asked for before it has ended, and
 * keeps any publish from beginning until it ends.
 */
export async function inPromotionTurn<T>(
  promotion: () => Promise<T>,
): Promise<T> {
  promotions += 1;
  const turn = lastPromotion.then(promotion);
  lastPromotion = turn.then(ignore, ignore);
  try {
    return await turn;
  } finally {
    promotions -= 1;
  }
}
