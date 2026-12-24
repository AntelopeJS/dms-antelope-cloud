/** What names a database. */
interface NamedDatabase {
  /** The engine's label. */
  readonly label: string;
  /**
   * The name AntelopeJS Cloud sells it under, when that is not its engine's.
   * Older Cloud APIs and SDK versions do not send it.
   */
  readonly productName?: string;
}

/** What the module calls a database: the name it is sold under, else its engine's. */
export function databaseNameOf(database: NamedDatabase): string {
  return database.productName ?? database.label;
}

/**
 * The version a database shows beside its name. It is the engine's, so a
 * database sold under another name shows none.
 */
export function shownVersionOf(
  database: NamedDatabase & { readonly version: string },
): string | null {
  return database.productName === undefined ? database.version : null;
}
