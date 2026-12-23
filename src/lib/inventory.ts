import { prisma } from "./db";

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
