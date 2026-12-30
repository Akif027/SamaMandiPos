"use strict";exports.id=604,exports.ids=[604],exports.modules={50604:(a,b,c)=>{c.d(b,{ensureSchema:()=>h});var d=c(96330);let e=globalThis.prisma||new d.PrismaClient({log:["error"]}),f=[{table:"MenuItem",column:"source",definition:"TEXT NOT NULL DEFAULT 'SAMA_MANDI'"},{table:"OrderItem",column:"source",definition:"TEXT"},{table:"User",column:"managerOutlet",definition:"TEXT"},{table:"MenuItem",column:"printKitchen",definition:"BOOLEAN NOT NULL DEFAULT true"},{table:"OrderItem",column:"printKitchen",definition:"BOOLEAN NOT NULL DEFAULT true"},{table:"Area",column:"floor",definition:"TEXT NOT NULL DEFAULT 'SAMA_MANDI'"}],g=[`CREATE TABLE IF NOT EXISTS "SalaryStaff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "dailyAmount" REAL,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,`CREATE TABLE IF NOT EXISTS "SalaryPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "staffId" TEXT NOT NULL,
    "paidOn" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalaryPayment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "SalaryStaff" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,`CREATE TABLE IF NOT EXISTS "AppNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,`CREATE TABLE IF NOT EXISTS "PendingPerson" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,`CREATE TABLE IF NOT EXISTS "PendingEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "personId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "paidOn" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PendingEntry_personId_fkey" FOREIGN KEY ("personId") REFERENCES "PendingPerson" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`];async function h(){for(let a of g)await e.$executeRawUnsafe(a);for(let{table:a,column:b,definition:c}of f){let d=await e.$queryRawUnsafe(`PRAGMA table_info("${a}")`);!d.length||d.some(a=>a.name===b)||await e.$executeRawUnsafe(`ALTER TABLE "${a}" ADD COLUMN "${b}" ${c}`)}await (async function(){if(!(await e.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'Setting'")).length||await e.setting.findUnique({where:{key:j}}))return;let a=(await e.rawMaterial.findMany({where:{OR:i.map(([a,b,c,d])=>({name:a,unit:b,lowStockAlert:c,costPerUnit:d})),purchaseItems:{none:{}},movements:{none:{type:{notIn:["OPENING","SALE"]}}}},select:{id:!0}})).map(a=>a.id);await e.$transaction([e.recipeIngredient.deleteMany({where:{rawMaterialId:{in:a}}}),e.stockMovement.deleteMany({where:{rawMaterialId:{in:a}}}),e.rawMaterial.deleteMany({where:{id:{in:a}}}),e.supplier.deleteMany({where:{name:"City Meat Mart",phone:"9876543210",purchases:{none:{}}}}),e.setting.create({data:{key:j,value:"1"}})])})().catch(a=>console.error("Could not clear sample stock",a))}let i=[["Basmati Rice","kg",10,90],["Chicken","kg",8,180],["Mutton","kg",5,650],["Mandi Spice Mix","kg",1,400],["Takeaway Boxes","pcs",40,8]],j="inventory.samplesCleared"}};