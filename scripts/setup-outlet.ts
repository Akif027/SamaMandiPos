/**
 * Puts the menu (prisma/menu.ts) and the owner login in place.
 *
 *   local  update the database in DATABASE_URL
 *   cloud  copy that menu and owner to Firebase
 *   ship   turn the database in DATABASE_URL into a clean one for the installer
 *
 * OWNER_PHONE and OWNER_PIN are read from the environment so the PIN is never
 * saved in the code.
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { collection, doc, getDocs, terminate, writeBatch } from "firebase/firestore";
import { menuRows, replaceMenu } from "../prisma/menu";
import { getFirebaseDb, OUTLET_ID } from "../src/lib/firebase/client";
import { normalizePhone } from "../src/lib/roles";

const prisma = new PrismaClient();

async function local() {
  const phone = normalizePhone(process.env.OWNER_PHONE || "");
  const pin = process.env.OWNER_PIN || "";
  if (!phone || pin.length < 4) throw new Error("Set OWNER_PHONE and OWNER_PIN");
  const owner = await prisma.user.findFirstOrThrow({ where: { role: "OWNER" } });
  const pinHash = await bcrypt.hash(pin, 10);

  await prisma.$transaction([
    // A phone number can only belong to one person
    prisma.user.updateMany({
      where: { phone, NOT: { id: owner.id } },
      data: { phone: null, active: false },
    }),
    prisma.user.update({
      where: { id: owner.id },
      data: { phone, pin: pinHash, active: true },
    }),
  ]);
  await replaceMenu(prisma);
  console.log("Local menu and owner updated");
}

async function cloud() {
  const db = getFirebaseDb();
  if (!db) throw new Error("Firebase is not configured");
  const owner = await prisma.user.findFirstOrThrow({ where: { role: "OWNER" } });
  const at = (name: string) => collection(db, "outlets", OUTLET_ID, name);
  const [oldCategories, oldItems, staff] = await Promise.all([
    getDocs(at("menuCategories")),
    getDocs(at("menuItems")),
    getDocs(at("staff")),
  ]);

  const batch = writeBatch(db);
  const keep = new Set<string>();
  for (const { items, id, ...category } of menuRows()) {
    keep.add(id);
    batch.set(doc(at("menuCategories"), id), category);
    for (const { id: itemId, ...item } of items) {
      keep.add(itemId);
      batch.set(doc(at("menuItems"), itemId), { ...item, description: null, categoryId: id });
    }
  }
  for (const d of oldCategories.docs) {
    if (!keep.has(d.id)) batch.set(d.ref, { active: false }, { merge: true });
  }
  for (const d of oldItems.docs) {
    if (!keep.has(d.id)) batch.set(d.ref, { archived: true, available: false }, { merge: true });
  }
  for (const d of staff.docs) {
    if (d.id !== owner.id && d.data().phone === owner.phone) {
      batch.set(d.ref, { phone: "", active: false }, { merge: true });
    }
  }
  batch.set(
    doc(at("staff"), owner.id),
    {
      id: owner.id,
      name: owner.name,
      phone: owner.phone,
      role: owner.role,
      active: true,
      pinHash: owner.pin,
    },
    { merge: true }
  );
  await batch.commit();
  await terminate(db);
  console.log("Firebase menu and owner updated");
}

async function ship() {
  await prisma.payment.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.purchaseItem.deleteMany();
  await prisma.purchase.deleteMany();
  await prisma.dayEnd.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.counter.updateMany({ data: { value: 0 } });
  await prisma.user.deleteMany({ where: { NOT: { role: "OWNER" } } });
  await prisma.diningTable.updateMany({ data: { status: "FREE" } });
  await prisma.rawMaterial.updateMany({ data: { currentStock: 0 } });
  // Each PC has its own printers, and only one PC should print
  for (const [key, value] of [
    ["printer.counter", ""],
    ["printer.kitchen", ""],
    ["printer.enabled", "0"],
  ]) {
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }
  // Really erase the deleted rows from the file
  await prisma.$executeRawUnsafe("VACUUM");
  console.log("Clean installer database ready");
}

const steps: Record<string, () => Promise<void>> = { local, cloud, ship };

async function main() {
  const step = steps[process.argv[2]];
  if (!step) throw new Error("Use: local, cloud or ship");
  await step();
}

main()
  .catch((e) => {
    console.error("FAILED", e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
