import { prisma } from "./db";
import { fromDateKey, isDateKey, toDateKey } from "./dates";
import { buildStockLedger, stockKind } from "./stockLedger";

/** A day up to today, or null. Missing means today. */
export function readStockDay(value: unknown) {
  const today = toDateKey(new Date());
  if (value === undefined || value === null || value === "") return today;
  return isDateKey(value) && value <= today ? value : null;
}

export async function loadStockLedger(from: string, to: string) {
  const [materials, moves] = await Promise.all([
    prisma.rawMaterial.findMany({ orderBy: { name: "asc" } }),
    prisma.stockMovement.findMany({
      where: { createdAt: { gte: fromDateKey(from) }, type: { not: "OPENING" } },
    }),
  ]);
  return buildStockLedger(materials, moves, from, to);
}

/** Days in the month of `day` that have stock entries. */
export async function loadStockDays(day: string) {
  const date = fromDateKey(day);
  const moves = await prisma.stockMovement.findMany({
    where: {
      createdAt: {
        gte: new Date(date.getFullYear(), date.getMonth(), 1),
        lt: new Date(date.getFullYear(), date.getMonth() + 1, 1),
      },
    },
    select: { createdAt: true, type: true, quantity: true, note: true },
  });
  return [
    ...new Set(
      moves.filter((m) => stockKind(m) !== "opening").map((m) => toDateKey(m.createdAt))
    ),
  ];
}

/** PetPooja-style: deduct recipe ingredients when an order is settled */
export async function deductStockForOrder(orderId: string) {
  const items = await prisma.orderItem.findMany({
    where: { orderId },
    include: {
      menuItem: true,
      variant: true,
    },
  });

  for (const item of items) {
    if (!item.menuItemId) continue;

    const recipe = await prisma.recipe.findFirst({
      where: {
        menuItemId: item.menuItemId,
        OR: item.variantId
          ? [{ variantId: item.variantId }, { variantId: null }]
          : [{ variantId: null }],
      },
      include: { ingredients: true },
      orderBy: { variantId: "desc" },
    });

    if (!recipe) continue;

    for (const ing of recipe.ingredients) {
      const qty = (ing.quantity / recipe.yieldQty) * item.quantity;
      await prisma.rawMaterial.update({
        where: { id: ing.rawMaterialId },
        data: { currentStock: { decrement: qty } },
      });
      await prisma.stockMovement.create({
        data: {
          rawMaterialId: ing.rawMaterialId,
          type: "SALE",
          quantity: -qty,
          note: `Order item ${item.name}`,
          orderId,
        },
      });
    }
  }
}

/** Put back what a deleted bill had used */
export async function restoreStockForOrder(orderId: string) {
  const used = await prisma.stockMovement.findMany({
    where: { orderId, type: "SALE" },
  });
  for (const move of used) {
    await prisma.$transaction([
      prisma.rawMaterial.update({
        where: { id: move.rawMaterialId },
        data: { currentStock: { increment: -move.quantity } },
      }),
      prisma.stockMovement.create({
        data: {
          rawMaterialId: move.rawMaterialId,
          type: "ADJUSTMENT",
          quantity: -move.quantity,
          note: "Bill deleted",
          orderId,
        },
      }),
    ]);
  }
}

export async function getLowStockItems() {
  const materials = await prisma.rawMaterial.findMany({ where: { active: true } });
  return materials.filter((m) => m.currentStock <= m.lowStockAlert);
}
