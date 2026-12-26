import { prisma } from "./db";

/**
 * Installed desktop apps keep their own database in the Windows user folder and
 * never run `prisma db push`, so columns added after install are created here.
 * Only additive changes — existing data is never touched.
 */
const ADDED_COLUMNS = [
  {
    table: "MenuItem",
    column: "source",
    definition: `TEXT NOT NULL DEFAULT 'SAMA_MANDI'`,
  },
  { table: "OrderItem", column: "source", definition: "TEXT" },
  {
    table: "MenuItem",
    column: "printKitchen",
    definition: "BOOLEAN NOT NULL DEFAULT true",
  },
  {
    table: "OrderItem",
    column: "printKitchen",
    definition: "BOOLEAN NOT NULL DEFAULT true",
  },
];

const ADDED_TABLES = [
  `CREATE TABLE IF NOT EXISTS "SalaryStaff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "dailyAmount" REAL,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS "SalaryPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "staffId" TEXT NOT NULL,
    "paidOn" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalaryPayment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "SalaryStaff" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "AppNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS "PendingPerson" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS "PendingEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "personId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "paidOn" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PendingEntry_personId_fkey" FOREIGN KEY ("personId") REFERENCES "PendingPerson" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
];

export async function ensureSchema() {
  for (const sql of ADDED_TABLES) {
    await prisma.$executeRawUnsafe(sql);
  }
  for (const { table, column, definition } of ADDED_COLUMNS) {
    const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      `PRAGMA table_info("${table}")`
    );
    // No columns means the table itself does not exist yet (run db:setup)
    if (!columns.length || columns.some((c) => c.name === column)) continue;
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "${table}" ADD COLUMN "${column}" ${definition}`
    );
  }
}
