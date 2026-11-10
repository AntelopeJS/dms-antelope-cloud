import type { MonthlyCost } from "@antelopejs/cloud-sdk";

const LOCALE = "en-GB";

/** `1 instance`, `2 instances`. */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** `1 dependency`, `2 dependencies`. */
export function dependencies(count: number): string {
  return count === 1 ? "1 dependency" : `${count} dependencies`;
}

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency }).format(
    amount,
  );
}

/**
 * A monthly cost as the plan states it: its range, or that the plan
 * includes it.
 */
export function monthlyCostText(cost: MonthlyCost): string {
  if (cost.included) return "Included in your plan";
  const { floor, ceiling, currency } = cost;
  if (floor === ceiling) return `${money(floor, currency)} / month`;
  return `${money(floor, currency)} – ${money(ceiling, currency)} / month`;
}
