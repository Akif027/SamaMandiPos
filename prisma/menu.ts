import type { PrismaClient } from "@prisma/client";

/**
 * The restaurant's menu. Ids are built from the names and are the same on every
 * PC and in Firebase, so all devices agree on what each item is.
 */
type Size = [name: string, price: number];
type Item = [name: string, price: number | Size[]];
type MenuCategory = { name: string; source: string; color: string; items: Item[] };

const pieces = (...prices: number[]): Size[] =>
  prices.map((price, i) => [`${i + 1} Pc`, price]);

export const MENU: MenuCategory[] = [
  {
    name: "Chicken Mandi",
    source: "SAMA_MANDI",
    color: "#0F766E",
    items: [
      ["Chicken Tandoori Mandi", pieces(260, 450, 700, 850)],
      ["Chicken Juicy Mandi", pieces(300, 500, 750, 950)],
      ["Chicken Afghani Mandi", pieces(300, 500, 750, 950)],
      ["Chicken Fry Mandi", pieces(260, 450, 700, 850)],
    ],
  },
  {
    name: "Mutton Mandi",
    source: "SAMA_MANDI",
    color: "#9F1239",
    items: [
      ["Mutton Arbi Afghani Mandi", pieces(400, 720, 950, 1350)],
      ["Mutton Charsi Mandi", pieces(400, 720, 950, 1350)],
      ["Mutton Juicy Mandi", pieces(400, 720, 950, 1350)],
      ["Mutton Fry Mandi", pieces(350, 650, 900, 1250)],
    ],
  },
  {
    name: "Fish Mandi",
    source: "SAMA_MANDI",
    color: "#0369A1",
    items: [
      ["Grill Fish Mandi", 550],
      ["Roasted Fish Mandi", 560],
    ],
  },
  {
    name: "Sama Mandi Special",
    source: "SAMA_MANDI",
    color: "#B45309",
    items: [["Sama Mandi Special", 1600]],
  },
  {
    name: "Hukkad Special",
    source: "SAMA_MANDI",
    color: "#7C2D12",
    items: [
      ["Chicken Hukkad", 180],
      ["Mutton Hukkad", 220],
    ],
  },
  {
    name: "Fish Starters",
    source: "SAMA_MANDI",
    color: "#0E7490",
    items: [
      ["Grill Fish", 300],
      ["Lemon Fish", 280],
      ["Dry Fish", 250],
      ["Roast Fish", 300],
    ],
  },
  {
    name: "Sweets & Desserts",
    source: "SAMA_MANDI",
    color: "#9D174D",
    items: [
      ["Apricot Delight", 180],
      ["Qubani Ka Meetha", 120],
      ["Gulab Jamun", 80],
      ["Shahi Tukda", 110],
      ["Kunafa", 250],
      ["Fruit Cocktail", 80],
    ],
  },
  {
    name: "Extras",
    source: "SAMA_MANDI",
    color: "#4B5563",
    items: [
      ["Chicken Fry Piece", 130],
      ["Chicken Juicy Piece", 180],
      ["Chicken Afghani (Al-Faham) Piece", 180],
      ["Mutton Fry Piece", 220],
      ["Mutton Juicy Piece", 230],
      ["Mayonnaise", 50],
    ],
  },
  {
    name: "Chicken Tandoori Starters",
    source: "SAMA_PALACE",
    color: "#C2410C",
    items: [
      ["Tandoori Leg Piece", 170],
      ["Chicken Tandoori", [["Half", 320], ["Full", 600]]],
      ["Banjara Kabab", 300],
      ["Pahadi Kabab", 300],
      ["Malai Kabab", 300],
      ["Chicken Tikka Kabab", 300],
      ["Sama Special Tandoori Platter", 1199],
    ],
  },
  {
    name: "Mutton Starters",
    source: "SAMA_PALACE",
    color: "#881337",
    items: [
      ["Mutton Fry", 240],
      ["Mutton Dry", 250],
      ["Mutton Soup", 150],
      ["Mutton Boti Kabab", 280],
    ],
  },
  {
    name: "Chicken Chinese Starters",
    source: "SAMA_PALACE",
    color: "#B91C1C",
    items: [
      ["Chicken Chilli", 230],
      ["Chicken Crispy Gravy", 230],
      ["Chicken Crispy Fry", 220],
      ["Chicken Lollipop Gravy", 210],
      ["Chicken Lollipop Fry", 200],
      ["Chicken 65 (Bone)", 180],
      ["Chicken 65 Gravy (Bone)", 190],
      ["Chicken 65 (Boneless)", 210],
      ["Chicken 65 Gravy (Boneless)", 220],
      ["Chicken Manchurian", 220],
      ["Chicken Kanteki", 210],
      ["Sama Special", 300],
      ["Chicken Crunchy", 300],
    ],
  },
  {
    name: "Cold Beverages",
    source: "SAMA_PALACE",
    color: "#1D4ED8",
    items: [
      ["Soft Drink", 15],
      ["Water Bottle", 20],
    ],
  },
  {
    name: "Mocktails",
    source: "LAZIZ_PIZZA",
    color: "#15803D",
    items: [
      ["Green Apple", 100],
      ["Masala Thumbs Up", 100],
      ["Lemonade", 100],
      ["Kiwi", 100],
      ["Mango", 100],
      ["Rose", 100],
      ["Black Currant", 100],
      ["Blue Currant", 100],
      ["Green Currant", 100],
      ["Strawberry", 100],
      ["Fruit Champagne", 120],
    ],
  },
];

const slug = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The menu in the shape the database and Firebase store it. */
export function menuRows() {
  return MENU.map((cat, ci) => ({
    id: `cat-${slug(cat.name)}`,
    name: cat.name,
    color: cat.color,
    sortOrder: ci + 1,
    active: true,
    items: cat.items.map(([name, price], i) => {
      const id = `item-${slug(name)}`;
      const sizes = Array.isArray(price) ? price : [];
      const basePrice = Array.isArray(price) ? price[0][1] : price;
      return {
        id,
        name,
        basePrice,
        available: true,
        archived: false,
        isFavorite: false,
        source: cat.source,
        sortOrder: i + 1,
        variants: sizes.map(([size, sizePrice], vi) => ({
          id: `${id}-${slug(size)}`,
          name: size,
          priceDelta: sizePrice - basePrice,
          sortOrder: vi + 1,
          active: true,
        })),
      };
    }),
  }));
}

/** Remove every menu item and category, then add the menu above. Past bills keep their printed names. */
export async function replaceMenu(prisma: PrismaClient) {
  await prisma.$transaction(
    async (tx) => {
      await tx.orderItem.updateMany({ data: { menuItemId: null, variantId: null } });
      await tx.recipeIngredient.deleteMany();
      await tx.recipe.deleteMany();
      await tx.menuItemVariant.deleteMany();
      await tx.menuItem.deleteMany();
      await tx.category.deleteMany();
      for (const { items, ...category } of menuRows()) {
        await tx.category.create({ data: category });
        for (const { variants, ...item } of items) {
          await tx.menuItem.create({
            data: { ...item, categoryId: category.id, variants: { create: variants } },
          });
        }
      }
    },
    { timeout: 30000 }
  );
}
