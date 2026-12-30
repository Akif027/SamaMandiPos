import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { normalizePhone } from "../src/lib/roles";
import { replaceMenu } from "./menu";

const prisma = new PrismaClient();

async function main() {
  // Checked before anything is wiped. Kept out of the code so the PIN is not saved in git.
  const ownerPhone = normalizePhone(process.env.OWNER_PHONE || "");
  const ownerPin = process.env.OWNER_PIN || "";
  if (!ownerPhone || ownerPin.length < 4) {
    throw new Error("Set OWNER_PHONE and OWNER_PIN before seeding");
  }

  await prisma.payment.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.recipeIngredient.deleteMany();
  await prisma.recipe.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.purchaseItem.deleteMany();
  await prisma.purchase.deleteMany();
  await prisma.menuItemVariant.deleteMany();
  await prisma.menuItem.deleteMany();
  await prisma.category.deleteMany();
  await prisma.diningTable.deleteMany();
  await prisma.area.deleteMany();
  await prisma.rawMaterial.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.dayEnd.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.setting.deleteMany();
  await prisma.counter.deleteMany();
  await prisma.user.deleteMany();

  await prisma.user.create({
    data: {
      name: "Owner",
      phone: ownerPhone,
      pin: await bcrypt.hash(ownerPin, 10),
      role: "OWNER",
    },
  });

  await prisma.setting.createMany({
    data: [
      { key: "restaurantName", value: "Sama Mandi" },
      { key: "takeawayPackagingFee", value: "10" },
      { key: "currency", value: "INR" },
      { key: "kitchenStations", value: "1" },
    ],
  });

  await prisma.counter.createMany({
    data: [
      { name: "order", value: 0 },
    ],
  });

  const indoor = await prisma.area.create({
    data: { name: "Indoor", sortOrder: 1 },
  });
  const outdoor = await prisma.area.create({
    data: { name: "Family Hall", sortOrder: 2 },
  });

  const indoorTables = Array.from({ length: 8 }, (_, i) => ({
    name: `T${i + 1}`,
    capacity: i < 4 ? 4 : 6,
    sortOrder: i + 1,
    areaId: indoor.id,
  }));
  const familyTables = Array.from({ length: 4 }, (_, i) => ({
    name: `F${i + 1}`,
    capacity: 8,
    sortOrder: i + 1,
    areaId: outdoor.id,
  }));
  await prisma.diningTable.createMany({ data: [...indoorTables, ...familyTables] });

  await replaceMenu(prisma);

  // Inventory starts empty; the owner adds their own stock

  console.log("Sama Mandi POS seeded");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
