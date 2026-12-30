/** Dates are local calendar days written as YYYY-MM-DD. */

export function toDateKey(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function fromDateKey(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function isDateKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    toDateKey(fromDateKey(value)) === value
  );
}

export function addDays(key: string, days: number) {
  const date = fromDateKey(key);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

export type Period = "day" | "week" | "month";

/** First and last day of the period holding `key`. Weeks start on Monday. */
export function periodRange(period: Period, key: string) {
  const date = fromDateKey(key);
  if (period === "day") return { from: key, to: key };
  if (period === "week") {
    const from = addDays(key, -((date.getDay() + 6) % 7));
    return { from, to: addDays(from, 6) };
  }
  const y = date.getFullYear();
  const m = date.getMonth();
  return { from: toDateKey(new Date(y, m, 1)), to: toDateKey(new Date(y, m + 1, 0)) };
}

/** The first day of the period `steps` away from the one holding `key`. */
export function shiftPeriod(period: Period, key: string, steps: number) {
  const { from } = periodRange(period, key);
  if (period === "day") return addDays(from, steps);
  if (period === "week") return addDays(from, steps * 7);
  const date = fromDateKey(from);
  return toDateKey(new Date(date.getFullYear(), date.getMonth() + steps, 1));
}

export function formatDay(key: string, withYear = true) {
  return fromDateKey(key).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

export function periodLabel(period: Period, key: string) {
  const { from, to } = periodRange(period, key);
  if (period === "day") {
    return fromDateKey(from).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }
  if (period === "week") return `${formatDay(from, false)} – ${formatDay(to)}`;
  return fromDateKey(from).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
}
