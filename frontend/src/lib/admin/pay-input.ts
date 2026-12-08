/**
 * Shared constraints for the pay amount `<input type="number">` fields.
 *
 * When `min` is set, a number input only accepts `min + n * step`. Pairing
 * `min={1}` with `step={100}` made 12000 a step mismatch, so the browser
 * blocked the submit before any handler ran. Amounts are whole won with no
 * coarser grid, so the step is 1 and the range matches the server validation
 * in `lib/auth/staff.ts`.
 */
export interface NumberInputConstraint {
  min: number;
  max?: number;
  step: number;
}

export const DEFAULT_HOURLY_WAGE = 12_000;
export const DEFAULT_MONTHLY_SALARY = 2_800_000;

export const HOURLY_WAGE_INPUT = {
  min: 1,
  max: 1_000_000,
  step: 1,
} as const satisfies NumberInputConstraint;

export const MONTHLY_SALARY_INPUT = {
  min: 1,
  max: 50_000_000,
  step: 1,
} as const satisfies NumberInputConstraint;

/**
 * Mirrors the browser's range and step-mismatch checks for integer steps
 * anchored at `min`, so tests can prove a constraint accepts the values the
 * form must submit. Inputs without `min` anchor the grid elsewhere (the
 * `value` attribute) and are out of scope here.
 */
export function isAcceptedByNumberInput(
  value: number,
  constraint: NumberInputConstraint,
): boolean {
  if (!Number.isFinite(value)) return false;
  if (value < constraint.min) return false;
  if (constraint.max !== undefined && value > constraint.max) return false;

  return (value - constraint.min) % constraint.step === 0;
}
