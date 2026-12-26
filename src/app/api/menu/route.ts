import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession, canManage } from "@/lib/auth";
import { isSourceId, OWN_SOURCE_ID } from "@/lib/sources";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const all = searchParams.get("all") === "1";

  const categories = await prisma.category.findMany({
    where: { active: true },
    orderBy: { sortOrder: "asc" },
    include: {
      items: {
        where: all
          ? { archived: false }
          : { available: true, archived: false },
        orderBy: [{ isFavorite: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
        include: {
          variants: {
            where: { active: true },
            orderBy: { sortOrder: "asc" },
          },
        },
      },
    },
  });
  return NextResponse.json({ categories });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || !canManage(session.role)) {
    return NextResponse.json({ error: "Only Owner/Manager can edit menu" }, { status: 403 });
  }

  const body = await req.json();
  const { action } = body as { action: string };

  if (body.source != null && !isSourceId(body.source)) {
    return NextResponse.json({ error: "Unknown outlet" }, { status: 400 });
  }

  if (action === "create") {
    const {
      name,
      categoryId,
      basePrice,
      description,
      isFavorite,
      source,
      variants,
    } = body as {
      name: string;
      categoryId: string;
      basePrice: number;
      description?: string;
      isFavorite?: boolean;
      source?: string;
      variants?: Array<{ name: string; priceDelta: number }>;
    };

    if (!name?.trim() || !categoryId || basePrice == null) {
      return NextResponse.json({ error: "Name, category and price are required" }, { status: 400 });
    }

    const item = await prisma.menuItem.create({
      data: {
        name: name.trim(),
        categoryId,
        basePrice: Number(basePrice),
        description: description?.trim() || null,
        isFavorite: !!isFavorite,
        source: source || OWN_SOURCE_ID,
        available: true,
        archived: false,
        variants: variants?.length
          ? {
              create: variants.map((v, i) => ({
                name: v.name,
                priceDelta: Number(v.priceDelta) || 0,
                sortOrder: i + 1,
                active: true,
              })),
            }
          : undefined,
      },
      include: { variants: { where: { active: true }, orderBy: { sortOrder: "asc" } }, category: true },
    });

    return NextResponse.json({ item });
  }

  if (action === "update") {
    const { id, name, basePrice, description, available, isFavorite, categoryId, source, printKitchen, variants } = body as {
      id: string;
      name?: string;
      basePrice?: number;
      description?: string;
      available?: boolean;
      isFavorite?: boolean;
      categoryId?: string;
      source?: string;
      printKitchen?: boolean;
      variants?: Array<{ name: string; priceDelta: number }>;
    };

    if (!id) return NextResponse.json({ error: "Item id required" }, { status: 400 });

    await prisma.menuItem.update({
      where: { id },
      data: {
        ...(name != null ? { name: name.trim() } : {}),
        ...(basePrice != null ? { basePrice: Number(basePrice) } : {}),
        ...(description != null ? { description } : {}),
        ...(available != null ? { available } : {}),
        ...(isFavorite != null ? { isFavorite } : {}),
        ...(categoryId != null ? { categoryId } : {}),
        ...(source != null ? { source } : {}),
        ...(printKitchen != null ? { printKitchen: !!printKitchen } : {}),
      },
    });

    // Keep the same size rows when the name stays, so open bills still point at them
    if (variants) {
      const existing = await prisma.menuItemVariant.findMany({ where: { menuItemId: id } });
      const kept = new Set<string>();
      for (const [index, variant] of variants.entries()) {
        const sizeName = variant.name.trim();
        if (!sizeName) continue;
        const match = existing.find((row) => row.name === sizeName && !kept.has(row.id));
        if (match) {
          kept.add(match.id);
          await prisma.menuItemVariant.update({
            where: { id: match.id },
            data: {
              priceDelta: Number(variant.priceDelta) || 0,
              sortOrder: index + 1,
              active: true,
            },
          });
        } else {
          const created = await prisma.menuItemVariant.create({
            data: {
              menuItemId: id,
              name: sizeName,
              priceDelta: Number(variant.priceDelta) || 0,
              sortOrder: index + 1,
              active: true,
            },
          });
          kept.add(created.id);
        }
      }
      const removed = existing.filter((row) => row.active && !kept.has(row.id)).map((row) => row.id);
      if (removed.length) {
        await prisma.menuItemVariant.updateMany({
          where: { id: { in: removed } },
          data: { active: false },
        });
      }
    }

    const item = await prisma.menuItem.findUniqueOrThrow({
      where: { id },
      include: { variants: { where: { active: true }, orderBy: { sortOrder: "asc" } }, category: true },
    });

    return NextResponse.json({ item });
  }

  if (action === "delete") {
    const { id } = body as { id: string };
    if (!id) return NextResponse.json({ error: "Item id required" }, { status: 400 });

    // Detach past order lines (they keep the printed name) so the item can be removed fully
    await prisma.orderItem.updateMany({
      where: { menuItemId: id },
      data: { menuItemId: null, variantId: null },
    });

    const recipes = await prisma.recipe.findMany({ where: { menuItemId: id }, select: { id: true } });
    if (recipes.length) {
      const recipeIds = recipes.map((r) => r.id);
      await prisma.recipeIngredient.deleteMany({ where: { recipeId: { in: recipeIds } } });
      await prisma.recipe.deleteMany({ where: { id: { in: recipeIds } } });
    }

    await prisma.menuItemVariant.deleteMany({ where: { menuItemId: id } });
    await prisma.menuItem.delete({ where: { id } });
    return NextResponse.json({ ok: true, mode: "removed" });
  }

  if (action === "createCategory") {
    const { name, color } = body as { name: string; color?: string };
    if (!name?.trim()) {
      return NextResponse.json({ error: "Category name required" }, { status: 400 });
    }
    const category = await prisma.category.create({
      data: {
        name: name.trim(),
        color: color || "#0F766E",
        sortOrder: (await prisma.category.count()) + 1,
      },
    });
    return NextResponse.json({ category });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
