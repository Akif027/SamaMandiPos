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
];

export async function ensureSchema() {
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
