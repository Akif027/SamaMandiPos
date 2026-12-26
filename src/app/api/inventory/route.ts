import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession, canManage } from "@/lib/auth";
import { getLowStockItems } from "@/lib/inventory";

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export async function GET() {
  const session = await getSession();
  if (!session || !canManage(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const [materials, suppliers, purchases, lowStock, recipes] = await Promise.all([
    prisma.rawMaterial.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    prisma.purchase.findMany({
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { supplier: true, items: { include: { rawMaterial: true } } },
    }),
    getLowStockItems(),
    prisma.recipe.findMany({
      include: {
        menuItem: true,
        variant: true,
        ingredients: { include: { rawMaterial: true } },
      },
    }),
  ]);

  return NextResponse.json({ materials, suppliers, purchases, lowStock, recipes });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManage(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }

  const body = await req.json();
  const { action } = body as { action: string };

  if (action === "upsertMaterial") {
    const { id, currentStock, lowStockAlert, costPerUnit } = body as {
      id?: string;
      currentStock: number;
      lowStockAlert: number;
      costPerUnit: number;
    };
    const name = String(body.name || "").trim();
    const unit = String(body.unit || "").trim();
    if (!name || !unit) {
      return NextResponse.json({ error: "Name and unit are required" }, { status: 400 });
    }
    if (
      !Number.isFinite(currentStock) ||
      !isAmount(lowStockAlert) ||
      !isAmount(costPerUnit)
    ) {
      return NextResponse.json({ error: "Enter valid numbers" }, { status: 400 });
    }

    const active = await prisma.rawMaterial.findMany({ where: { active: true } });
    if (
      active.some((m) => m.id !== id && m.name.toLowerCase() === name.toLowerCase())
    ) {
      return NextResponse.json({ error: `"${name}" already exists` }, { status: 400 });
    }

    const data = { name, unit, lowStockAlert, costPerUnit, currentStock };
    const material = await prisma.$transaction(async (tx) => {
      const before = id
        ? await tx.rawMaterial.findUniqueOrThrow({ where: { id } })
        : null;
      const saved = before
        ? await tx.rawMaterial.update({ where: { id: before.id }, data })
        : await tx.rawMaterial.create({ data });
      const change = currentStock - (before?.currentStock ?? 0);
      if (change) {
        await tx.stockMovement.create({
          data: {
            rawMaterialId: saved.id,
            type: before ? "ADJUSTMENT" : "OPENING",
            quantity: change,
            unitCost: costPerUnit,
            note: before ? "Stock edited" : "Opening stock",
          },
        });
      }
      return saved;
    });

    return NextResponse.json({ material });
  }

  if (action === "markOutOfStock") {
    const { rawMaterialId } = body as { rawMaterialId: string };
    const material = await prisma.$transaction(async (tx) => {
      const before = await tx.rawMaterial.findUniqueOrThrow({
        where: { id: rawMaterialId },
      });
      await tx.stockMovement.create({
        data: {
          rawMaterialId,
          type: "ADJUSTMENT",
          quantity: -before.currentStock,
          note: "Marked out of stock",
        },
      });
      return tx.rawMaterial.update({
        where: { id: rawMaterialId },
        data: { currentStock: 0 },
      });
    });
    return NextResponse.json({ material });
  }

  if (action === "adjustStock") {
    const { rawMaterialId, quantity, note, type, costPerUnit } = body as {
      rawMaterialId: string;
      quantity: number;
      note?: string;
      type: "ADJUSTMENT" | "WASTAGE" | "OPENING";
      costPerUnit?: number;
    };
    if (!Number.isFinite(quantity) || !quantity) {
      return NextResponse.json({ error: "Enter a quantity" }, { status: 400 });
    }

    const qty = type === "WASTAGE" ? -Math.abs(quantity) : quantity;
    const [material] = await prisma.$transaction([
      prisma.rawMaterial.update({
        where: { id: rawMaterialId },
        data: {
          currentStock: { increment: qty },
          // A blank cost keeps the old one
          ...(isAmount(costPerUnit) && costPerUnit > 0 ? { costPerUnit } : {}),
        },
      }),
      prisma.stockMovement.create({
        data: {
          rawMaterialId,
          type,
          quantity: qty,
          note: note || type,
        },
      }),
    ]);

    return NextResponse.json({ material });
  }

  if (action === "purchase") {
    const { supplierId, invoiceNo, notes, items } = body as {
      supplierId?: string;
      invoiceNo?: string;
      notes?: string;
      items: Array<{ rawMaterialId: string; quantity: number; unitCost: number }>;
    };

    if (!items?.length) {
      return NextResponse.json({ error: "Add purchase items" }, { status: 400 });
    }

    const total = items.reduce((s, i) => s + i.quantity * i.unitCost, 0);

    const purchase = await prisma.$transaction(async (tx) => {
      const p = await tx.purchase.create({
        data: {
          supplierId: supplierId || null,
          invoiceNo,
          notes,
          total,
          items: {
            create: items.map((i) => ({
              rawMaterialId: i.rawMaterialId,
              quantity: i.quantity,
              unitCost: i.unitCost,
              lineTotal: i.quantity * i.unitCost,
            })),
          },
        },
        include: { items: true, supplier: true },
      });

      for (const i of items) {
        await tx.rawMaterial.update({
          where: { id: i.rawMaterialId },
          data: {
            currentStock: { increment: i.quantity },
            // A blank cost keeps the old one
            ...(i.unitCost > 0 ? { costPerUnit: i.unitCost } : {}),
          },
        });
        await tx.stockMovement.create({
          data: {
            rawMaterialId: i.rawMaterialId,
            type: "PURCHASE",
            quantity: i.quantity,
            unitCost: i.unitCost,
            purchaseId: p.id,
            note: invoiceNo || "Purchase",
          },
        });
      }

      return p;
    });

    return NextResponse.json({ purchase });
  }

  if (action === "saveRecipe") {
    const { menuItemId, variantId, ingredients } = body as {
      menuItemId: string;
      variantId?: string;
      ingredients: Array<{ rawMaterialId: string; quantity: number }>;
    };

    const existing = await prisma.recipe.findFirst({
      where: {
        menuItemId,
        variantId: variantId || null,
      },
    });

    if (existing) {
      await prisma.recipeIngredient.deleteMany({ where: { recipeId: existing.id } });
      const recipe = await prisma.recipe.update({
        where: { id: existing.id },
        data: {
          ingredients: {
            create: ingredients.map((i) => ({
              rawMaterialId: i.rawMaterialId,
              quantity: i.quantity,
            })),
          },
        },
        include: { ingredients: { include: { rawMaterial: true } }, menuItem: true, variant: true },
      });
      return NextResponse.json({ recipe });
    }

    const recipe = await prisma.recipe.create({
      data: {
        menuItemId,
        variantId: variantId || null,
        ingredients: {
          create: ingredients.map((i) => ({
            rawMaterialId: i.rawMaterialId,
            quantity: i.quantity,
          })),
        },
      },
      include: { ingredients: { include: { rawMaterial: true } }, menuItem: true, variant: true },
    });

    return NextResponse.json({ recipe });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
