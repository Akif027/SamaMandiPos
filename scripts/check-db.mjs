import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
try {
  const users = await prisma.user.count();
  const items = await prisma.menuItem.count();
  console.log(`OK users=${users} items=${items}`);
} catch (e) {
  console.error("FAIL", e.message);
  process.exit(1);
} finally {
  await prisma.$disconnect();
}
