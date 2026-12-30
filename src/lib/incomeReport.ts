import { buildDayReport, type ReportOrder } from "./dayReport";
import { periodRange, shiftPeriod, toDateKey, type Period } from "./dates";
import { OWN_SOURCE_ID } from "./sources";

export type IncomeRow = {
  /** First day of the period */
  from: string;
  to: string;
  income: number;
  /** Sama Mandi's own share, after what is owed to the other outlets */
  own: number;
  orders: number;
  cash: number;
  upi: number;
  card: number;
  palaceDue: number;
};

/** How many periods each view lists. */
export const INCOME_SPAN: Record<Period, number> = { day: 14, week: 8, month: 12 };

export function incomeRange(period: Period, anchor: string) {
  return {
    from: shiftPeriod(period, anchor, -(INCOME_SPAN[period] - 1)),
    to: periodRange(period, anchor).to,
  };
}

/**
 * Income per day, week or month, oldest first. Each bill counts once, on the
 * day it was paid, using the same totals as the day-end report.
 */
export function buildIncomeReport(
  orders: Array<ReportOrder & { businessDate?: string }>,
  menuSources: Map<string, string>,
  period: Period,
  anchor: string
): IncomeRow[] {
  const groups = new Map<string, ReportOrder[]>();
  for (const order of orders) {
    if (order.status !== "SETTLED") continue;
    const paid = order.settledAt || order.createdAt;
    const day = order.businessDate || (paid ? toDateKey(new Date(paid)) : "");
    if (!day) continue;
    const key = periodRange(period, day).from;
    const list = groups.get(key) || [];
    list.push(order);
    groups.set(key, list);
  }

  const span = INCOME_SPAN[period];
  return Array.from({ length: span }, (_, i) => {
    const { from, to } = periodRange(period, shiftPeriod(period, anchor, i - span + 1));
    const { summary, sources } = buildDayReport(groups.get(from) || [], menuSources);
    return {
      from,
      to,
      income: summary.totalSales,
      own: sources.find((s) => s.id === OWN_SOURCE_ID)?.total || 0,
      orders: summary.orderCount,
      cash: summary.cash,
      upi: summary.upi,
      card: summary.card,
      palaceDue: summary.palaceDue,
    };
  });
}
