import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const result = await prisma.menuItem.updateMany({
  where: { available: false, archived: false },
  data: { archived: true },
});
console.log(`Archived ${result.count} previously hidden item(s)`);
await prisma.$disconnect();
