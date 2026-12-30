import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession, canManage } from "@/lib/auth";
import { getLowStockItems, loadStockDays, loadStockLedger, readStockDay } from "@/lib/inventory";
import { isEditableMove, roundQty, stampForDay, stockKind } from "@/lib/stockLedger";

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

const MOVE_TYPES = new Map([
  ["STOCK_IN", "STOCK_IN"],
  ["USAGE", "USAGE"],
  ["WASTAGE", "WASTAGE"],
  // Older pages sent "Add stock" as an adjustment
  ["ADJUSTMENT", "STOCK_IN"],
]);

function cleanNote(value: unknown) {
  return String(value || "").trim().slice(0, 200) || null;
}

function findActive(id: unknown) {
  return prisma.rawMaterial.findFirst({ where: { id: String(id || ""), active: true } });
}

export async function GET(req: Request) {
  const session = await getSession();
  if (!session || !canManage(session.role)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const params = new URL(req.url).searchParams;
  const month = params.get("month");
  if (month) {
    const day = readStockDay(month);
    if (!day) return fail("Choose a date up to today");
    return NextResponse.json({ days: await loadStockDays(day) });
  }
  const date = readStockDay(params.get("date"));
  if (!date) return fail("Choose a date up to today");

  const [materials, suppliers, purchases, lowStock, recipes, ledger, days] = await Promise.all([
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
    loadStockLedger(date, date),
    loadStockDays(date),
  ]);

  return NextResponse.json({
    date,
    materials,
    suppliers,
    purchases,
    lowStock,
    recipes,
    ...ledger,
    days,
  });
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
    if (id && !(await findActive(id))) return fail("This item no longer exists", 404);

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
      const change = roundQty(currentStock - (before?.currentStock ?? 0));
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

  if (action === "deleteMaterial") {
    const material = await findActive(body.id);
    if (!material) return fail("This item no longer exists", 404);
    // Hidden rather than erased, so past days and purchases keep their history
    await prisma.$transaction([
      prisma.rawMaterial.update({ where: { id: material.id }, data: { active: false } }),
      prisma.recipeIngredient.deleteMany({ where: { rawMaterialId: material.id } }),
    ]);
    return NextResponse.json({ ok: true });
  }

  if (action === "markOutOfStock") {
    const found = await findActive(body.rawMaterialId);
    if (!found) return fail("This item no longer exists", 404);
    const material = await prisma.$transaction(async (tx) => {
      const before = await tx.rawMaterial.findUniqueOrThrow({
        where: { id: found.id },
      });
      await tx.stockMovement.create({
        data: {
          rawMaterialId: found.id,
          type: "ADJUSTMENT",
          quantity: -before.currentStock,
          unitCost: before.costPerUnit,
          note: "Marked out of stock",
        },
      });
      return tx.rawMaterial.update({
        where: { id: found.id },
        data: { currentStock: 0 },
      });
    });
    return NextResponse.json({ material });
  }

  if (action === "adjustStock") {
    const { quantity, costPerUnit } = body as { quantity: number; costPerUnit?: number };
    const type = MOVE_TYPES.get(String(body.type));
    if (!type) return fail("Unknown stock change");
    if (!isAmount(quantity) || !roundQty(quantity)) return fail("Enter a quantity");
    const day = readStockDay(body.date);
    if (!day) return fail("Choose a date up to today");
    const found = await findActive(body.rawMaterialId);
    if (!found) return fail("This item no longer exists", 404);

    const qty = type === "STOCK_IN" ? roundQty(quantity) : -roundQty(quantity);
    if (qty < 0 && roundQty(found.currentStock + qty) < 0) {
      return fail(`Only ${roundQty(Math.max(0, found.currentStock))} ${found.unit} in stock`);
    }
    const newCost = type === "STOCK_IN" && isAmount(costPerUnit) && costPerUnit > 0;
    const [material] = await prisma.$transaction([
      prisma.rawMaterial.update({
        where: { id: found.id },
        data: {
          currentStock: { increment: qty },
          // A blank cost keeps the old one
          ...(newCost ? { costPerUnit } : {}),
        },
      }),
      prisma.stockMovement.create({
        data: {
          rawMaterialId: found.id,
          type,
          quantity: qty,
          unitCost: newCost ? costPerUnit : found.costPerUnit,
          note: cleanNote(body.note),
          createdAt: stampForDay(day),
        },
      }),
    ]);

    return NextResponse.json({ material });
  }

  if (action === "updateEntry" || action === "deleteEntry") {
    const move = await prisma.stockMovement.findUnique({
      where: { id: String(body.id || "") },
      include: { rawMaterial: true },
    });
    if (!move || !move.rawMaterial.active) return fail("This entry no longer exists", 404);
    if (!isEditableMove(move)) return fail("This entry cannot be changed");

    const kind = stockKind(move);
    const removing = action === "deleteEntry";
    if (!removing && (!isAmount(body.quantity) || !roundQty(body.quantity))) {
      return fail("Enter a quantity");
    }
    const qty = removing ? 0 : roundQty(body.quantity) * (kind === "added" ? 1 : -1);
    const change = qty - move.quantity;
    if (change < 0 && roundQty(move.rawMaterial.currentStock + change) < 0) {
      return fail("That would take the stock below zero");
    }
    await prisma.$transaction([
      prisma.rawMaterial.update({
        where: { id: move.rawMaterialId },
        data: { currentStock: { increment: change } },
      }),
      removing
        ? prisma.stockMovement.delete({ where: { id: move.id } })
        : prisma.stockMovement.update({
            where: { id: move.id },
            data: {
              type: kind === "added" ? "STOCK_IN" : move.type,
              quantity: qty,
              note: cleanNote(body.note),
            },
          }),
    ]);
    return NextResponse.json({ ok: true });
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
    if (items.some((i) => !isAmount(i.quantity) || !i.quantity || !isAmount(i.unitCost))) {
      return fail("Enter valid numbers");
    }
    const day = readStockDay(body.date);
    if (!day) return fail("Choose a date up to today");
    const createdAt = stampForDay(day);
    for (const i of items) {
      if (!(await findActive(i.rawMaterialId))) return fail("This item no longer exists", 404);
    }

    const total = items.reduce((s, i) => s + i.quantity * i.unitCost, 0);
    const supplierName = String(body.supplierName || "").trim();

    const purchase = await prisma.$transaction(async (tx) => {
      let supplier = supplierId || null;
      if (!supplier && supplierName) {
        const known = (await tx.supplier.findMany({ where: { active: true } })).find(
          (s) => s.name.toLowerCase() === supplierName.toLowerCase()
        );
        supplier = (known || (await tx.supplier.create({ data: { name: supplierName } }))).id;
      }
      const p = await tx.purchase.create({
        data: {
          supplierId: supplier,
          invoiceNo,
          notes,
          total,
          createdAt,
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
        const material = await tx.rawMaterial.update({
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
            unitCost: i.unitCost || material.costPerUnit,
            purchaseId: p.id,
            note: invoiceNo ? `Purchase · ${invoiceNo}` : "Purchase",
            createdAt,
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
