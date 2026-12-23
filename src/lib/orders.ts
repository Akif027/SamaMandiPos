import { prisma } from "./db";
import { todayBusinessDate } from "./utils";

export async function nextOrderNumber() {
  const counter = await prisma.counter.upsert({
    where: { name: "order" },
    update: { value: { increment: 1 } },
    create: { name: "order", value: 1 },
  });
  return counter.value;
}

export async function nextTokenNumber() {
  const date = todayBusinessDate();
  const key = `token-${date}`;
  const counter = await prisma.counter.upsert({
    where: { name: key },
    update: { value: { increment: 1 } },
    create: { name: key, value: 1 },
  });
  return counter.value;
}

export async function getPackagingFee() {
  const setting = await prisma.setting.findUnique({ where: { key: "takeawayPackagingFee" } });
  return setting ? Number(setting.value) : 10;
}

/** Item rates already include GST, so no tax is added on top. */
export function recomputeTotals(input: {
  subtotal: number;
  discount: number;
  packagingFee: number;
}) {
  const net = Math.max(0, input.subtotal - input.discount);
  return {
    taxAmount: 0,
    total: Number((net + input.packagingFee).toFixed(2)),
  };
}
