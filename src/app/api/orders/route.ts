import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import {
  getPackagingFee,
  nextOrderNumber,
  nextTokenNumber,
  recomputeTotals,
} from "@/lib/orders";
import { todayBusinessDate } from "@/lib/utils";
import { deductStockForOrder, restoreStockForOrder } from "@/lib/inventory";
import { canDeleteBills, canDeletePalaceBills } from "@/lib/roles";
import { PALACE_PAY } from "@/lib/sources";

/** Amount typed by the cashier, or null when missing or not valid. */
function parseAmount(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Number(value.toFixed(2))
    : null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const type = searchParams.get("type");
  const kitchen = searchParams.get("kitchen");

  const orders = await prisma.order.findMany({
    where: {
      ...(status ? { status: status as never } : {}),
      ...(type ? { type: type as never } : {}),
      ...(kitchen === "1"
        ? { status: { in: ["KOT_SENT", "READY", "BILLED"] } }
        : type === "TAKEAWAY"
          ? { status: { in: ["OPEN", "KOT_SENT", "READY", "BILLED"] } }
          : {}),
      cancelledAt: null,
      ...(kitchen === "1"
        ? {
            OR: [
              { type: "TAKEAWAY" },
              { table: { active: true, area: { active: true } } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: type === "TAKEAWAY" ? 50 : 100,
    include: {
      items: true,
      table: true,
      payments: true,
      cashier: { select: { id: true, name: true } },
    },
  });

  if (kitchen === "1") {
    return NextResponse.json({
      orders: orders
        .map((order) => ({
          ...order,
          items: order.items.filter((item) => item.printKitchen !== false),
        }))
        .filter((order) => order.items.length > 0),
    });
  }

  return NextResponse.json({ orders });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Login required" }, { status: 401 });

  const body = await req.json();
  const { action } = body as { action: string };

  if (action === "create") {
    const {
      type,
      tableId,
      customerName,
      customerPhone,
      notes,
      items,
      discount = 0,
    } = body as {
      type: "DINE_IN" | "TAKEAWAY";
      tableId?: string;
      customerName?: string;
      customerPhone?: string;
      notes?: string;
      discount?: number;
      items: Array<{
        menuItemId: string;
        variantId?: string;
        quantity: number;
        notes?: string;
      }>;
    };

    if (!items?.length) {
      return NextResponse.json({ error: "Add at least one item" }, { status: 400 });
    }
    if (type === "DINE_IN" && !tableId) {
      return NextResponse.json({ error: "Select a table" }, { status: 400 });
    }

    const packagingFee =
      type === "TAKEAWAY"
        ? parseAmount(body.packagingFee) ?? (await getPackagingFee())
        : 0;

    const lineItems: Array<{
      menuItemId: string;
      variantId?: string;
      name: string;
      source: string;
      variantName?: string;
      unitPrice: number;
      quantity: number;
      notes?: string;
      lineTotal: number;
      printKitchen: boolean;
    }> = [];
    let subtotal = 0;

    for (const row of items) {
      const menuItem = await prisma.menuItem.findUnique({
        where: { id: row.menuItemId },
        include: { variants: true },
      });
      if (!menuItem || !menuItem.available) {
        return NextResponse.json({ error: "Item unavailable" }, { status: 400 });
      }
      const variant = row.variantId
        ? menuItem.variants.find((v) => v.id === row.variantId)
        : null;
      const unitPrice = menuItem.basePrice + (variant?.priceDelta || 0);
      const quantity = Math.max(1, row.quantity || 1);
      const lineTotal = Number((unitPrice * quantity).toFixed(2));
      subtotal += lineTotal;
      lineItems.push({
        menuItemId: menuItem.id,
        variantId: variant?.id,
        name: menuItem.name,
        source: menuItem.source,
        variantName: variant?.name,
        unitPrice,
        quantity,
        notes: row.notes,
        lineTotal,
        printKitchen: menuItem.printKitchen !== false,
      });
    }

    const { taxAmount, total } = recomputeTotals({
      subtotal,
      discount,
      packagingFee,
    });

    const orderNumber = await nextOrderNumber();
    const tokenNumber = type === "TAKEAWAY" ? await nextTokenNumber() : null;

    const order = await prisma.$transaction(async (tx) => {
      if (type === "DINE_IN" && tableId) {
        await tx.diningTable.update({
          where: { id: tableId },
          data: { status: "OCCUPIED" },
        });
      }

      return tx.order.create({
        data: {
          orderNumber,
          tokenNumber: tokenNumber ?? undefined,
          type,
          status: "KOT_SENT",
          tableId: type === "DINE_IN" ? tableId : null,
          customerName,
          customerPhone,
          notes,
          subtotal,
          discount,
          taxAmount,
          packagingFee,
          total,
          cashierId: session.id,
          kotPrintedAt: new Date(),
          businessDate: todayBusinessDate(),
          items: { create: lineItems },
        },
        include: { items: true, table: true },
      });
    });

    await prisma.auditLog.create({
      data: {
        userId: session.id,
        action: "ORDER_CREATE",
        entity: "Order",
        entityId: order.id,
        details: `#${order.orderNumber} ${order.type}`,
      },
    });

    return NextResponse.json({ order });
  }

  if (action === "addItems") {
    const { orderId, items } = body as {
      orderId: string;
      items: Array<{
        menuItemId: string;
        variantId?: string;
        quantity: number;
        notes?: string;
      }>;
    };

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || ["SETTLED", "CANCELLED"].includes(order.status)) {
      return NextResponse.json({ error: "Order not editable" }, { status: 400 });
    }

    let addSubtotal = 0;
    const lineItems: Array<{
      orderId: string;
      menuItemId: string;
      variantId?: string;
      name: string;
      source: string;
      variantName?: string;
      unitPrice: number;
      quantity: number;
      notes?: string;
      lineTotal: number;
      kotSent: boolean;
      printKitchen: boolean;
    }> = [];

    for (const row of items) {
      const menuItem = await prisma.menuItem.findUnique({
        where: { id: row.menuItemId },
        include: { variants: true },
      });
      if (!menuItem) continue;
      const variant = row.variantId
        ? menuItem.variants.find((v) => v.id === row.variantId)
        : null;
      const unitPrice = menuItem.basePrice + (variant?.priceDelta || 0);
      const quantity = Math.max(1, row.quantity || 1);
      const lineTotal = Number((unitPrice * quantity).toFixed(2));
      addSubtotal += lineTotal;
      lineItems.push({
        orderId,
        menuItemId: menuItem.id,
        variantId: variant?.id,
        name: menuItem.name,
        source: menuItem.source,
        variantName: variant?.name,
        unitPrice,
        quantity,
        notes: row.notes,
        lineTotal,
        kotSent: true,
        printKitchen: menuItem.printKitchen !== false,
      });
    }

    await prisma.orderItem.createMany({ data: lineItems });
    const subtotal = order.subtotal + addSubtotal;
    const packagingFee = parseAmount(body.packagingFee) ?? order.packagingFee;
    const discount = parseAmount(body.discount) ?? order.discount;
    const { taxAmount, total } = recomputeTotals({
      subtotal,
      discount,
      packagingFee,
    });

    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        subtotal,
        discount,
        taxAmount,
        packagingFee,
        total,
        status: "KOT_SENT",
        kotPrintedAt: new Date(),
      },
      include: { items: true, table: true },
    });

    return NextResponse.json({ order: updated });
  }

  if (action === "shiftTable") {
    const orderId = String(body.orderId || "");
    const fromTableId = String(body.fromTableId || "");
    const toTableId = String(body.toTableId || "");
    if (!orderId || !fromTableId || !toTableId || fromTableId === toTableId) {
      return NextResponse.json({ error: "Pick a different table" }, { status: 400 });
    }
    const open = ["OPEN", "KOT_SENT", "READY", "BILLED"];

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { table: { include: { area: true } } },
      });
      if (!order || order.type !== "DINE_IN" || !order.table || !open.includes(order.status)) {
        return { error: "This bill is already closed" };
      }
      if (order.tableId !== fromTableId) {
        return { error: `This order was already shifted to ${order.table.name}` };
      }
      const target = await tx.diningTable.findUnique({
        where: { id: toTableId },
        include: { area: true },
      });
      if (!target || !target.active || !target.area.active) {
        return { error: "That table is no longer available" };
      }
      if (target.area.floor !== order.table.area.floor) {
        return { error: "Orders cannot shift between Sama Mandi and Sama Palace tables" };
      }
      const running = await tx.order.count({
        where: { tableId: toTableId, type: "DINE_IN", status: { in: open } },
      });
      // Claiming only a FREE table means two shifts cannot land on the same one
      const claimed = running
        ? { count: 0 }
        : await tx.diningTable.updateMany({
            where: { id: toTableId, status: "FREE" },
            data: { status: "OCCUPIED" },
          });
      if (!claimed.count) {
        return { error: `${target.name} was just taken. Pick another table.` };
      }

      const moved = await tx.order.update({
        where: { id: orderId },
        data: { tableId: toTableId },
        include: { items: true, table: true },
      });
      const left = await tx.order.count({
        where: { tableId: fromTableId, type: "DINE_IN", status: { in: open } },
      });
      if (!left) {
        await tx.diningTable.update({
          where: { id: fromTableId },
          data: { status: "FREE" },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: session.id,
          action: "ORDER_SHIFT_TABLE",
          entity: "Order",
          entityId: orderId,
          details: `#${order.orderNumber} ${order.table.name} -> ${target.name}`,
        },
      });
      return { order: moved };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 409 });
    }
    return NextResponse.json({ order: result.order });
  }

  if (action === "markReady") {
    const { orderId, itemId } = body as { orderId: string; itemId?: string };
    const current = await prisma.order.findUnique({ where: { id: orderId } });
    if (!current || ["SETTLED", "CANCELLED"].includes(current.status)) {
      return NextResponse.json({ error: "This bill is already closed" }, { status: 400 });
    }
    if (itemId) {
      await prisma.orderItem.update({ where: { id: itemId }, data: { ready: true } });
    }
    const items = await prisma.orderItem.findMany({ where: { orderId } });
    const allReady = items.every((i) => i.ready);
    const order = await prisma.order.update({
      where: { id: orderId },
      data: {
        status:
          current.status === "BILLED" ? "BILLED" : allReady ? "READY" : "KOT_SENT",
      },
      include: { items: true, table: true },
    });
    return NextResponse.json({ order });
  }

  if (action === "printBill") {
    const orderId = String(body.orderId || "");
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true, table: true },
    });
    if (!order || ["SETTLED", "CANCELLED"].includes(order.status)) {
      return NextResponse.json({ error: "This bill is already closed" }, { status: 400 });
    }
    const packagingFee = parseAmount(body.packagingFee) ?? order.packagingFee;
    const discount = parseAmount(body.discount) ?? order.discount;
    const { taxAmount, total } = recomputeTotals({
      subtotal: order.subtotal,
      discount,
      packagingFee,
    });
    const billed = await prisma.order.update({
      where: { id: orderId },
      data: { discount, taxAmount, packagingFee, total, status: "BILLED" },
      include: { items: true, table: true },
    });
    return NextResponse.json({ order: billed });
  }

  if (action === "settle") {
    const { orderId, method, amount, reference, payments } = body as {
      orderId: string;
      method?: "CASH" | "UPI" | "CARD" | "SPLIT" | "PALACE";
      amount?: number;
      reference?: string;
      payments?: Array<{ method: "CASH" | "UPI" | "CARD"; amount: number; reference?: string }>;
    };

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { payments: true },
    });
    if (!order || order.status === "SETTLED") {
      return NextResponse.json({ error: "Invalid order" }, { status: 400 });
    }

    const packagingFee = parseAmount(body.packagingFee) ?? order.packagingFee;
    const discount = parseAmount(body.discount) ?? order.discount;
    const { taxAmount, total } = recomputeTotals({
      subtotal: order.subtotal,
      discount,
      packagingFee,
    });

    const payRows =
      payments && payments.length
        ? payments
        : [{ method: method || "CASH", amount: amount ?? total, reference }];

    await prisma.$transaction(async (tx) => {
      for (const p of payRows) {
        await tx.payment.create({
          data: {
            orderId,
            method: p.method,
            amount: p.amount,
            reference: p.reference,
          },
        });
      }
      await tx.order.update({
        where: { id: orderId },
        data: {
          discount,
          taxAmount,
          packagingFee,
          total,
          status: "SETTLED",
          settledAt: new Date(),
        },
      });
      if (order.tableId) {
        await tx.diningTable.update({
          where: { id: order.tableId },
          data: { status: "FREE" },
        });
      }
    });

    await deductStockForOrder(orderId);

    const settled = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true, payments: true, table: true },
    });

    return NextResponse.json({ order: settled });
  }

  if (action === "removeItem") {
    const { orderId, itemId } = body as { orderId: string; itemId: string };
    if (!orderId || !itemId) {
      return NextResponse.json({ error: "orderId and itemId required" }, { status: 400 });
    }

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || ["SETTLED", "CANCELLED"].includes(order.status)) {
      return NextResponse.json({ error: "Order not editable" }, { status: 400 });
    }

    const item = await prisma.orderItem.findFirst({
      where: { id: itemId, orderId },
    });
    if (!item) {
      return NextResponse.json({ error: "Item not found" }, { status: 404 });
    }

    await prisma.orderItem.delete({ where: { id: itemId } });

    const remaining = await prisma.orderItem.findMany({ where: { orderId } });
    if (remaining.length === 0) {
      await prisma.$transaction(async (tx) => {
        await tx.order.update({
          where: { id: orderId },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            cancelReason: "All items removed",
            subtotal: 0,
            taxAmount: 0,
            total: 0,
          },
        });
        if (order.tableId) {
          await tx.diningTable.update({
            where: { id: order.tableId },
            data: { status: "FREE" },
          });
        }
      });
      return NextResponse.json({ ok: true, cleared: true, order: null });
    }

    const subtotal = remaining.reduce((s, row) => s + row.lineTotal, 0);
    const { taxAmount, total } = recomputeTotals({
      subtotal,
      discount: order.discount,
      packagingFee: order.packagingFee,
    });

    const kitchenReady = remaining.every((row) => row.ready);
    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        subtotal,
        taxAmount,
        total,
        status:
          order.status === "BILLED"
            ? kitchenReady
              ? "READY"
              : "KOT_SENT"
            : order.status,
      },
      include: { items: true, table: true },
    });

    return NextResponse.json({ ok: true, order: updated });
  }

  if (action === "cancel") {
    const { orderId, reason } = body as { orderId: string; reason?: string };
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.status === "SETTLED") {
      return NextResponse.json({ error: "Cannot cancel" }, { status: 400 });
    }

    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: orderId },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelReason: reason || "Cancelled",
        },
      });
      if (order.tableId) {
        await tx.diningTable.update({
          where: { id: order.tableId },
          data: { status: "FREE" },
        });
      }
    });

    await prisma.auditLog.create({
      data: {
        userId: session.id,
        action: "ORDER_CANCEL",
        entity: "Order",
        entityId: orderId,
        details: reason,
      },
    });

    return NextResponse.json({ ok: true });
  }

  if (action === "deleteBill") {
    if (!canDeletePalaceBills(session.role, session.managerOutlet)) {
      return NextResponse.json({ error: "You are not allowed to delete bills" }, { status: 403 });
    }
    const { orderId } = body as { orderId: string };
    const palaceOnly = !canDeleteBills(session.role);
    if (palaceOnly) {
      const paid = await prisma.order.findFirst({
        where: { id: String(orderId || ""), payments: { some: { method: PALACE_PAY } } },
        select: { id: true },
      });
      if (!paid) {
        return NextResponse.json(
          { error: "You can only delete bills from Sama Palace tables" },
          { status: 403 }
        );
      }
    }
    // Matching on SETTLED means a bill can only be deleted once
    const { count } = await prisma.order.updateMany({
      where: {
        id: String(orderId || ""),
        status: "SETTLED",
        ...(palaceOnly ? { payments: { some: { method: PALACE_PAY } } } : {}),
      },
      data: { status: "DELETED", cancelledAt: new Date(), cancelReason: "Bill deleted" },
    });
    if (!count) {
      return NextResponse.json(
        { error: "This bill is no longer in settled bills" },
        { status: 400 }
      );
    }
    await restoreStockForOrder(orderId);
    await prisma.auditLog.create({
      data: {
        userId: session.id,
        action: "BILL_DELETE",
        entity: "Order",
        entityId: orderId,
      },
    });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
