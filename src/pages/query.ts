import type { QueryValue } from "@antelopejs/interface-api";
import { z } from "zod";

const textSchema = z.string();

/**
 * The text of a query parameter: nothing when the request did not carry it,
 * or carried it without a value (`?name` and `?name=` arrive as `true`).
 */
export function queryText(value: QueryValue): string | undefined {
  const parsed = textSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
