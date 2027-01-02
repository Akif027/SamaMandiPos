import { useEffect, useMemo, useRef, useState } from "react";
import {
  addItemsToCloudOrder,
  allKitchenReady,
  cloudOutletReady,
  createCloudOrder,
  getCloudOrder,
  handOverCloudTakeaway,
  markCloudKotPrinted,
  markCloudOrderBilled,
  PAID_TAKEAWAY_MINUTES,
  removeCloudOrderItem,
  setCloudBillPrinted,
  settleCloudOrder,
  shiftCloudOrder,
  subscribeCloudFloor,
  subscribeCloudHeader,
  subscribeCloudMenu,
  type CloudCategory,
  type CloudMenuItem,
  type CloudOrder,
  type FloorArea,
} from "./lib/pos";
import { isFirebaseConfigured } from "./lib/firebase";
import { loginWithPhonePin, subscribeCloudStaff } from "./lib/staff";
import {
  clearSession,
  loadSession,
  saveSession,
  type MobileSession,
} from "./lib/session";
import {
  printBillFromPhone,
  printKitchenFromPhone,
} from "./lib/printService";
import {
  billCounterName,
  loadBillCounter,
  loadPrinterSettings,
  printerLabel,
  saveBillCounter,
  savePrinterSettings,
  type BillCounter,
} from "./lib/printerSettings";
import { OccupancyTimer } from "./OccupancyTimer";
import { BillCounterPicker } from "./BillCounterPicker";
import { PrinterSettings } from "./PrinterSettings";
import { applyTheme, readTheme, type ThemeName } from "./theme";
import {
  getSource,
  isPalaceFloor,
  OWN_SOURCE_ID,
  PALACE_FLOOR,
  PALACE_PAY,
} from "./lib/sources";
import "./App.css";

type CartLine = {
  key: string;
  menuItemId: string;
  variantId?: string;
  name: string;
  source?: string | null;
  variantName?: string;
  unitPrice: number;
  quantity: number;
  printKitchen?: boolean;
};

const DEFAULT_PACKAGING = "10";

type Screen =
  | { name: "login" }
  | { name: "floor" }
  | { name: "printers" }
  | {
      name: "order";
      tableId: string;
      tableName: string;
      orderId?: string;
    }
  | { name: "takeaway" };

function money(n: number) {
  return `₹${Number(n || 0).toFixed(0)}`;
}

function SourceTag({ source }: { source?: string | null }) {
  const { name, color } = getSource(source);
  return (
    <em className="source-tag" style={{ backgroundColor: color }}>
      {name}
    </em>
  );
}

function applyOrderToFloor(
  areas: FloorArea[],
  order: CloudOrder,
  tableId: string,
  tableName: string
): FloorArea[] {
  return areas.map((area) => ({
    ...area,
    tables: area.tables.map((table) => {
      if (table.id !== tableId) return table;
      return {
        ...table,
        name: tableName || table.name,
        status: "OCCUPIED",
        orders: [
          {
            id: order.id,
            total: order.total,
            status: order.status,
            orderNumber: order.orderNumber,
            tokenNumber: order.tokenNumber,
            type: order.type,
            discount: order.discount,
            customerName: order.customerName,
            customerPhone: order.customerPhone,
            createdAt: order.createdAt,
            items: order.items,
          },
        ],
      };
    }),
  }));
}

function clearTableOnFloor(areas: FloorArea[], tableId: string): FloorArea[] {
  return areas.map((area) => ({
    ...area,
    tables: area.tables.map((table) =>
      table.id === tableId
        ? { ...table, status: "FREE", orders: [] }
        : table
    ),
  }));
}

export default function App() {
  const [session, setSession] = useState<MobileSession | null>(() =>
    loadSession()
  );
  const [screen, setScreen] = useState<Screen>(() =>
    loadSession() ? { name: "floor" } : { name: "login" }
  );
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [outletReady, setOutletReady] = useState<boolean | null>(null);
  const [areas, setAreas] = useState<FloorArea[]>([]);
  const [menu, setMenu] = useState<CloudCategory[]>([]);
  const [categoryId, setCategoryId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [order, setOrder] = useState<CloudOrder | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [packagingInput, setPackagingInput] = useState(DEFAULT_PACKAGING);
  const [message, setMessage] = useState("");
  const [floorSyncAt, setFloorSyncAt] = useState<number | null>(null);
  const [takeaways, setTakeaways] = useState<CloudOrder[]>([]);
  const [paidTakeaways, setPaidTakeaways] = useState<CloudOrder[]>([]);
  const [viewPaidId, setViewPaidId] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const savedPackagingRef = useRef("");
  const [phoneCounter, setPhoneCounter] = useState(loadBillCounter);
  // Sama Palace staff, managers included, get only the Sama Palace tables
  const palaceOnly =
    !!session && session.role !== "OWNER" && isPalaceFloor(session.outlet);
  const outletUnknown =
    !!session && session.role !== "OWNER" && session.outlet === undefined;
  const billCounter: BillCounter | "" = palaceOnly ? PALACE_FLOOR : phoneCounter;
  const [floorTab, setFloorTab] = useState<string>(() => loadBillCounter() || OWN_SOURCE_ID);
  const [lastAdded, setLastAdded] = useState("");
  const [theme, setTheme] = useState<ThemeName>(() => readTheme());
  const [shiftOpen, setShiftOpen] = useState(false);
  const [shiftTargetId, setShiftTargetId] = useState<string | null>(null);
  const [shiftError, setShiftError] = useState("");
  const [settleTarget, setSettleTarget] = useState<{
    orderId: string;
    label: string;
    total: number;
    palaceBill: boolean;
    tableId?: string | null;
    type: string;
  } | null>(null);
  const cartLinesRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);

  const sessionId = session?.id;
  useEffect(() => {
    if (!sessionId) return;
    return subscribeCloudStaff(sessionId, (staff) => {
      if (!staff) {
        clearSession();
        setSession(null);
        setCart([]);
        setOrder(null);
        setScreen({ name: "login" });
        setError("This login is no longer active");
        return;
      }
      const current = loadSession();
      if (
        current &&
        (current.role !== staff.role ||
          current.name !== staff.name ||
          current.outlet !== staff.outlet)
      ) {
        setSession(saveSession(staff));
      }
    });
  }, [sessionId]);

  useEffect(() => {
    if (!isFirebaseConfigured()) {
      setOutletReady(false);
      return;
    }
    void cloudOutletReady()
      .then(setOutletReady)
      .catch(() => setOutletReady(false));
  }, []);

  // Keep ONE floor listener for the whole session — do not tear down on screen changes
  useEffect(() => {
    const onBack = () => {
      const handled =
        !!viewPaidId ||
        screen.name === "order" ||
        screen.name === "takeaway" ||
        screen.name === "printers";
      (window as Window & { __samaBackHandled?: boolean }).__samaBackHandled = handled;
      if (!handled) return;
      if (viewPaidId) {
        setViewPaidId(null);
        return;
      }
      if (shiftOpen) {
        if (!busyRef.current) setShiftOpen(false);
        return;
      }
      if (cart.length && !window.confirm("Leave this order? Unsent items will be cleared.")) {
        return;
      }
      setCart([]);
      setLastAdded("");
      if (screen.name === "printers") {
        const chosen = loadBillCounter();
        if (chosen && chosen !== phoneCounter) {
          setPhoneCounter(chosen);
          setFloorTab(chosen);
        }
      }
      setScreen({ name: "floor" });
    };
    window.addEventListener("sama-back", onBack);
    return () => window.removeEventListener("sama-back", onBack);
  }, [screen.name, cart.length, shiftOpen, viewPaidId, phoneCounter]);

  useEffect(() => {
    if (!sessionId) return;
    const unsub = subscribeCloudFloor(
      (next, meta) => {
        setAreas(next);
        setOffline(!meta.fromServer);
        if (meta.fromServer) setFloorSyncAt(Date.now());
        setError((prev) =>
          prev.startsWith("Live sync") ||
          prev.toLowerCase().includes("firestore") ||
          prev.toLowerCase().includes("permission") ||
          prev.toLowerCase().includes("listener")
            ? ""
            : prev
        );
      },
      (orders) => setTakeaways(orders),
      (err) => setError(`Live sync: ${err.message}`),
      (orders) => setPaidTakeaways(orders)
    );
    if (!unsub) {
      setError("Could not start Firebase floor listener");
    }
    const unsubMenu = subscribeCloudMenu(
      (cats) => {
        setMenu(cats);
        setCategoryId((prev) =>
          cats.some((c) => c.id === prev) ? prev : cats[0]?.id || ""
        );
      },
      (err) => setError(`Live sync: ${err.message}`)
    );
    const unsubHeader = subscribeCloudHeader((header) => {
      savePrinterSettings({
        ...loadPrinterSettings(),
        outletName: header.name,
        outletAddress: header.address,
        outletContact: header.contact,
      });
    });
    return () => {
      unsub?.();
      unsubMenu?.();
      unsubHeader?.();
    };
  }, [sessionId]);

  const openTableId = screen.name === "order" ? screen.tableId : null;
  const openTableName = screen.name === "order" ? screen.tableName : "";
  const openOrderId = screen.name === "order" ? screen.orderId : undefined;

  // Keep an open takeaway in sync when another device changes or settles it
  useEffect(() => {
    // While this phone is saving, the result of that save updates the screen
    if (screen.name !== "takeaway" || !order?.id || busy) return;
    const live = takeaways.find((row) => row.id === order.id);
    if (live) {
      setOrder(live);
      const saved = `${live.id}:${live.packagingFee ?? DEFAULT_PACKAGING}`;
      if (savedPackagingRef.current !== saved) {
        savedPackagingRef.current = saved;
        setPackagingInput(String(live.packagingFee ?? DEFAULT_PACKAGING));
      }
      return;
    }
    let alive = true;
    getCloudOrder(order.id)
      .then((fresh) => {
        if (!alive || !fresh || busyRef.current) return;
        if (["SETTLED", "CANCELLED", "DELETED"].includes(fresh.status)) {
          setOrder(null);
          setCart([]);
          setScreen({ name: "floor" });
          setMessage("This takeaway was closed on another device");
          return;
        }
        setOrder(fresh);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [takeaways, screen.name, order?.id, busy]);

  // When Firebase floor updates, refresh the open order panel from live data
  useEffect(() => {
    if (!openTableId || busy) return;
    const allTables = areas.flatMap((a) => a.tables);
    const table = allTables.find((t) => t.id === openTableId);
    // Floor has not arrived yet — keep the screen the waiter already opened
    if (!allTables.length) return;
    const running = table?.orders?.[0];
    // The counter shifted this order to another table — follow it there
    if (openOrderId && running?.id !== openOrderId) {
      const movedTo = allTables.find(
        (t) => t.id !== openTableId && t.orders?.[0]?.id === openOrderId
      );
      if (movedTo) {
        setScreen({
          name: "order",
          tableId: movedTo.id,
          tableName: movedTo.name,
          orderId: openOrderId,
        });
        setShiftOpen(false);
        setMessage(`Order shifted from ${openTableName} to ${movedTo.name}`);
        return;
      }
    }
    if (!running) {
      if (!openOrderId) {
        if (!table) {
          setCart([]);
          setShiftOpen(false);
          setScreen({ name: "floor" });
          setMessage(`Table ${openTableName} was removed from the layout`);
        }
        return;
      }
      // The bill left this table. Confirm before dropping it from the screen.
      let alive = true;
      getCloudOrder(openOrderId)
        .then((fresh) => {
          if (!alive || busyRef.current) return;
          if (fresh && !["SETTLED", "CANCELLED", "DELETED"].includes(fresh.status)) return;
          // Unsent items stay, ready to start a new bill
          setOrder(null);
          setShiftOpen(false);
          setScreen({ name: "order", tableId: openTableId, tableName: openTableName });
          setMessage(`The bill on ${openTableName} was closed on another device`);
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }

    const tableName = table?.name || openTableName;
    setOrder({
      id: running.id,
      orderNumber: running.orderNumber,
      tokenNumber: running.tokenNumber,
      type: (running.type as "DINE_IN" | "TAKEAWAY") || "DINE_IN",
      status: running.status,
      tableId: openTableId,
      tableName,
      customerName: running.customerName,
      customerPhone: running.customerPhone,
      subtotal: running.items.reduce((s, i) => s + i.lineTotal, 0),
      discount: running.discount || 0,
      taxAmount: 0,
      packagingFee: 0,
      total: running.total,
      items: running.items,
      updatedAt: Date.now(),
    });

    if (openOrderId !== running.id || tableName !== openTableName) {
      setScreen({
        name: "order",
        tableId: openTableId,
        tableName,
        orderId: running.id,
      });
    }
  }, [areas, openTableId, openTableName, openOrderId, busy]);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    // A search looks through every category, so the item can be found by name
    if (q) {
      return menu
        .flatMap((cat) => cat.items)
        .filter((item) => item.name.toLowerCase().includes(q));
    }
    const cat = menu.find((c) => c.id === categoryId) || menu[0];
    return cat?.items || [];
  }, [menu, categoryId, search]);

  const cartTotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const packaging =
    screen.name === "takeaway" ? Math.max(0, Number(packagingInput) || 0) : 0;
  const billTotal =
    Math.max(0, (order?.subtotal || 0) + cartTotal - (order?.discount || 0)) +
    packaging;
  const hasPalaceFloor = areas.some((a) => isPalaceFloor(a.floor));
  const shownFloor = outletUnknown
    ? ""
    : palaceOnly
    ? PALACE_FLOOR
    : hasPalaceFloor
      ? floorTab
      : OWN_SOURCE_ID;
  const floorAreas = areas.filter((a) => (a.floor || OWN_SOURCE_ID) === shownFloor);
  const palaceTable =
    screen.name === "order" &&
    areas.some(
      (a) =>
        isPalaceFloor(a.floor) && a.tables.some((t) => t.id === screen.tableId)
    );
  // Orders stay on their own floor, since that decides who takes the payment
  const freeAreas = areas
    .filter((a) => isPalaceFloor(a.floor) === palaceTable)
    .map((a) => ({
      ...a,
      tables: a.tables.filter(
        (t) => t.id !== openTableId && !t.orders[0] && t.status === "FREE"
      ),
    }))
    .filter((a) => a.tables.length > 0);
  // Drops the pick if that table gets taken while the list is open
  const shiftTarget =
    freeAreas.flatMap((a) => a.tables).find((t) => t.id === shiftTargetId) ||
    null;
  const canShift = screen.name === "order" && (!!order || cart.length > 0);

  // The Owner moved this login to Sama Palace while a Sama Mandi order was open
  const outsidePalace =
    palaceOnly &&
    (screen.name === "takeaway" ||
      (screen.name === "order" &&
        areas.some(
          (a) => !isPalaceFloor(a.floor) && a.tables.some((t) => t.id === screen.tableId)
        )));
  useEffect(() => {
    if (!outsidePalace || busy) return;
    setCart([]);
    setOrder(null);
    setShiftOpen(false);
    setViewPaidId(null);
    setScreen({ name: "floor" });
    setMessage("Your login now shows only Sama Palace tables");
  }, [outsidePalace, busy]);

  async function onLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!isFirebaseConfigured()) {
        throw new Error("Firebase keys missing in this APK build");
      }
      const ready = await cloudOutletReady();
      setOutletReady(ready);
      if (!ready) {
        throw new Error(
          "Outlet not uploaded yet. On PC open Settings → Upload outlet to Firebase"
        );
      }
      const staff = await loginWithPhonePin(phone, pin);
      const next = saveSession(staff);
      setSession(next);
      setScreen({ name: "floor" });
      setPin("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    clearSession();
    setSession(null);
    setCart([]);
    setOrder(null);
    setAreas([]);
    setMessage("");
    setError("");
    setScreen({ name: "login" });
  }

  function openTakeawayOrder(next: CloudOrder) {
    setCart([]);
    setLastAdded("");
    setSearch("");
    setMessage("");
    setError("");
    setOrder(next);
    setCustomerName(next.customerName || "");
    setCustomerPhone(next.customerPhone || "");
    setPackagingInput(String(next.packagingFee ?? DEFAULT_PACKAGING));
    savedPackagingRef.current = `${next.id}:${next.packagingFee ?? DEFAULT_PACKAGING}`;
    setScreen({ name: "takeaway" });
  }

  async function handOver(id: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await handOverCloudTakeaway(id);
      setViewPaidId(null);
      setMessage("Takeaway handed over");
    } catch (err) {
      setViewPaidId(null);
      setError(err instanceof Error ? err.message : "Could not update the takeaway");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function openTable(table: FloorArea["tables"][number]) {
    setShiftOpen(false);
    // A name typed for an earlier takeaway must not land on this bill
    setCustomerName("");
    setCustomerPhone("");
    setCart([]);
    setLastAdded("");
    setSearch("");
    setMessage("");
    setError("");
    const running = table.orders[0];
    if (running) {
      setOrder({
        id: running.id,
        orderNumber: running.orderNumber,
        tokenNumber: running.tokenNumber,
        type: (running.type as "DINE_IN" | "TAKEAWAY") || "DINE_IN",
        status: running.status,
        tableId: table.id,
        tableName: table.name,
        customerName: running.customerName,
        customerPhone: running.customerPhone,
        subtotal: running.items.reduce((s, i) => s + i.lineTotal, 0),
        discount: running.discount || 0,
        taxAmount: 0,
        packagingFee: 0,
        total: running.total,
        items: running.items,
      });
    } else {
      setOrder(null);
    }
    setScreen({
      name: "order",
      tableId: table.id,
      tableName: table.name,
      orderId: running?.id,
    });
  }

  function openShift() {
    setShiftTargetId(null);
    setShiftError("");
    setShiftOpen(true);
  }

  async function shiftTable() {
    if (screen.name !== "order" || !shiftTarget || busyRef.current) return;
    const from = { id: screen.tableId, name: screen.tableName };
    const to = shiftTarget;
    const orderId = screen.orderId || order?.id;

    busyRef.current = true;
    setBusy(true);
    setShiftError("");
    try {
      if (orderId) {
        const moved = await shiftCloudOrder(orderId, from.id, to.id);
        setOrder(moved);
        setAreas((prev) =>
          applyOrderToFloor(clearTableOnFloor(prev, from.id), moved, to.id, to.name)
        );
      }
      // Unsent items stay in the cart and move along
      setScreen({ name: "order", tableId: to.id, tableName: to.name, orderId });
      setShiftOpen(false);
      setError("");
      setMessage(`Order shifted from ${from.name} to ${to.name}`);
    } catch (err) {
      setShiftTargetId(null);
      setShiftError(err instanceof Error ? err.message : "Could not shift the order");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function addItem(item: CloudMenuItem, variantId?: string) {
    // A sized item must be added from its size button, so the KOT is not the first size by mistake
    if (!variantId && item.variants.length > 1) {
      setMessage(`Choose a size for ${item.name}`);
      return;
    }
    const variant =
      item.variants.find((v) => v.id === variantId) || item.variants[0];
    const unitPrice = item.basePrice + (variant?.priceDelta || 0);
    const key = `${item.id}:${variant?.id || ""}`;
    const label = variant?.name ? `${item.name} (${variant.name})` : item.name;
    setLastAdded(label);
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) {
        return prev.map((l) =>
          l.key === key ? { ...l, quantity: l.quantity + 1 } : l
        );
      }
      return [
        {
          key,
          menuItemId: item.id,
          variantId: variant?.id,
          name: item.name,
          source: item.source,
          printKitchen: item.printKitchen,
          variantName: variant?.name,
          unitPrice,
          quantity: 1,
        },
        ...prev,
      ];
    });
    requestAnimationFrame(() => {
      cartLinesRef.current?.scrollTo({ top: 0 });
    });
  }

  function changeQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((line) =>
          line.key === key
            ? { ...line, quantity: line.quantity + delta }
            : line
        )
        .filter((line) => line.quantity > 0)
    );
  }

  async function sendKot() {
    if (!session || !cart.length || busyRef.current) return;
    if (!billCounter) {
      setError("Choose which counter this phone is for");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const payload = cart.map((l) => ({
        menuItemId: l.menuItemId,
        source: l.source,
        variantId: l.variantId || null,
        name: l.name,
        variantName: l.variantName || null,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        printKitchen: l.printKitchen,
        kotStation: billCounter,
      }));

      let nextOrder: CloudOrder | null = null;
      let kotItemIds: string[] = [];

      // Add to the open bill if there is one, so a second KOT never starts a new order
      const openId =
        screen.name === "order"
          ? screen.orderId
          : screen.name === "takeaway"
            ? order?.id
            : undefined;

      if (openId) {
        const result = await addItemsToCloudOrder(
          openId,
          payload.map((p) => ({
            menuItemId: p.menuItemId,
            source: p.source,
            variantId: p.variantId || undefined,
            name: p.name,
            variantName: p.variantName || undefined,
            unitPrice: p.unitPrice,
            quantity: p.quantity,
            printKitchen: p.printKitchen,
            kotStation: billCounter,
          })),
          screen.name === "takeaway" ? packaging : undefined,
          undefined,
          true,
          { name: customerName, phone: customerPhone }
        );
        nextOrder = result.order;
        kotItemIds = result.added.map((item) => item.id);
      } else if (screen.name === "order") {
        nextOrder = await createCloudOrder({
          type: "DINE_IN",
          tableId: screen.tableId,
          tableName: screen.tableName,
          cashierName: session.name,
          items: payload.map((p) => ({
            menuItemId: p.menuItemId,
            source: p.source,
            variantId: p.variantId || undefined,
            name: p.name,
            variantName: p.variantName || undefined,
            unitPrice: p.unitPrice,
            quantity: p.quantity,
            printKitchen: p.printKitchen,
            kotStation: billCounter,
          })),
        });
      } else if (screen.name === "takeaway") {
        nextOrder = await createCloudOrder({
          type: "TAKEAWAY",
          customerName: customerName || undefined,
          customerPhone: customerPhone || undefined,
          packagingFee: packaging,
          cashierName: session.name,
          items: payload.map((p) => ({
            menuItemId: p.menuItemId,
            source: p.source,
            variantId: p.variantId || undefined,
            name: p.name,
            variantName: p.variantName || undefined,
            unitPrice: p.unitPrice,
            quantity: p.quantity,
            printKitchen: p.printKitchen,
            kotStation: billCounter,
          })),
        });
      }

      if (!nextOrder) {
        throw new Error("KOT did not return an order");
      }
      if (!kotItemIds.length) {
        kotItemIds = nextOrder.items.map((item) => item.id);
      }

      // Optimistic local UI — don't wait for listener
      setOrder(nextOrder);
      setCart([]);
      setLastAdded("");
      if (screen.name === "order") {
        setAreas((prev) =>
          applyOrderToFloor(
            prev,
            nextOrder!,
            screen.tableId,
            screen.tableName
          )
        );
        setScreen({
          name: "order",
          tableId: screen.tableId,
          tableName: screen.tableName,
          orderId: nextOrder.id,
        });
      }

      let printNote = "";
      const kitchenLines = payload.filter((p) => p.printKitchen !== false);
      const quietIds = nextOrder.items
        .filter((item) => kotItemIds.includes(item.id) && item.printKitchen === false)
        .map((item) => item.id);
      if (quietIds.length) {
        await markCloudKotPrinted(nextOrder.id, quietIds).catch(() => undefined);
      }
      try {
        const printed = kitchenLines.length
          ? await printKitchenFromPhone({
              orderNumber: nextOrder.orderNumber,
              tokenNumber: nextOrder.tokenNumber,
              tableName: nextOrder.tableName,
              customerName: nextOrder.customerName,
              customerPhone: nextOrder.customerPhone,
              type: nextOrder.type,
              // Print only the lines just sent (not the whole bill)
              items: kitchenLines.map((p) => ({
                name: p.name,
                variantName: p.variantName,
                source: p.source,
                quantity: p.quantity,
              })),
              notes: nextOrder.notes,
              counter: billCounter,
            })
          : { printed: false as const, reason: "" };
        printNote = printed.printed
          ? " · kitchen printed"
          : printed.reason
            ? ` · ${printed.reason}`
            : "";
        if (printed.printed) {
          await markCloudKotPrinted(nextOrder.id, kotItemIds);
        }
      } catch (printErr) {
        printNote = ` · print failed: ${
          printErr instanceof Error ? printErr.message : "printer error"
        }`;
      }

      setMessage(
        screen.name === "takeaway"
          ? `Takeaway #${nextOrder.tokenNumber || nextOrder.orderNumber} sent${printNote}`
          : printNote.startsWith(" · KOT sent")
            ? `Order #${nextOrder.orderNumber}${printNote}`
            : `KOT sent · Order #${nextOrder.orderNumber}${printNote}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not send KOT";
      setError(msg);
      setMessage("");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function removeItem(itemId: string) {
    if (!order || busyRef.current) return;
    if (!window.confirm("Remove this item from the bill?")) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await removeCloudOrderItem(order.id, itemId);
      if (result.cleared) {
        setOrder(null);
        if (screen.name === "order") {
          setAreas((prev) => clearTableOnFloor(prev, screen.tableId));
        }
        setScreen({ name: "floor" });
        setMessage("Order cleared");
      } else if (result.order) {
        setOrder(result.order);
        if (screen.name === "order") {
          setAreas((prev) =>
            applyOrderToFloor(
              prev,
              result.order!,
              screen.tableId,
              screen.tableName
            )
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Remove failed");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function ensureOrderSent(
    sendKot: boolean,
    sentIds: string[]
  ): Promise<CloudOrder | null> {
    if (!session) return null;
    if (!cart.length) return order;

    const payload = cart.map((l) => ({
      menuItemId: l.menuItemId,
      source: l.source,
      variantId: l.variantId,
      name: l.name,
      variantName: l.variantName,
      unitPrice: l.unitPrice,
      quantity: l.quantity,
      printKitchen: l.printKitchen,
      kotStation: billCounter,
    }));

    let nextOrder: CloudOrder | null = null;

    if (screen.name === "order" && (screen.orderId || order?.id)) {
      const id = screen.orderId || order!.id;
      const result = await addItemsToCloudOrder(id, payload, undefined, undefined, sendKot);
      nextOrder = result.order;
      sentIds.push(...result.added.map((item) => item.id));
    } else if (screen.name === "order") {
      nextOrder = await createCloudOrder({
        type: "DINE_IN",
        tableId: screen.tableId,
        tableName: screen.tableName,
        cashierName: session.name,
        items: payload,
        sendKot,
      });
      sentIds.push(...nextOrder.items.map((item) => item.id));
      setAreas((prev) =>
        applyOrderToFloor(prev, nextOrder!, screen.tableId, screen.tableName)
      );
      setScreen({
        name: "order",
        tableId: screen.tableId,
        tableName: screen.tableName,
        orderId: nextOrder.id,
      });
    } else if (screen.name === "takeaway") {
      if (order?.id) {
        const result = await addItemsToCloudOrder(
          order.id,
          payload,
          packaging,
          undefined,
          sendKot
        );
        nextOrder = result.order;
        sentIds.push(...result.added.map((item) => item.id));
      } else {
        nextOrder = await createCloudOrder({
          type: "TAKEAWAY",
          customerName: customerName || undefined,
          customerPhone: customerPhone || undefined,
          packagingFee: packaging,
          cashierName: session.name,
          items: payload,
          sendKot,
        });
        sentIds.push(...nextOrder.items.map((item) => item.id));
      }
    }

    if (nextOrder) {
      setOrder(nextOrder);
      setCart([]);
    }
    return nextOrder || order;
  }

  /** Print the guest bill. Payment is collected later with Settle on the table. */
  async function printGuestBill() {
    if (!session || busyRef.current) return;
    if (!order && !cart.length) {
      setError("Add items first");
      return;
    }
    if (!billCounter) {
      setError("Choose which counter this phone is for");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const pendingKot = cart.map((line) => ({
        name: line.name,
        variantName: line.variantName,
        source: line.source,
        quantity: line.quantity,
        printKitchen: line.printKitchen,
      }));
      const seenIds = (order?.items || []).map((item) => item.id);
      const sentIds: string[] = [];
      const live = await ensureOrderSent(true, sentIds);
      if (!live?.id) throw new Error("No order to print");

      let kotNote = "";
      const kitchenPending = pendingKot.filter((line) => line.printKitchen !== false);
      if (kitchenPending.length) {
        try {
          const printed = await printKitchenFromPhone({
            orderNumber: live.orderNumber,
            tokenNumber: live.tokenNumber,
            tableName: live.tableName,
            customerName: live.customerName || customerName,
            customerPhone: live.customerPhone || customerPhone,
            type: live.type,
            items: kitchenPending,
            notes: live.notes,
            counter: billCounter,
          });
          kotNote = printed.printed
            ? " · kitchen printed"
            : printed.reason
              ? ` · ${printed.reason}`
              : "";
          if (printed.printed) {
            await markCloudKotPrinted(live.id, sentIds).catch(() => undefined);
          }
        } catch (printErr) {
          kotNote = ` · kitchen print failed: ${
            printErr instanceof Error ? printErr.message : "printer error"
          }`;
        }
      }

      const phonePrintsBill = loadPrinterSettings().counter.type !== "none";
      const billed = await markCloudOrderBilled(live.id, {
        packagingFee: screen.name === "takeaway" ? packaging : undefined,
        billPrinted: phonePrintsBill,
        printStation: billCounter,
        customer: { name: customerName, phone: customerPhone },
        seenItemIds: [...seenIds, ...sentIds],
      });

      let printNote = "";
      try {
        const printed = await printBillFromPhone({
          orderNumber: billed.orderNumber,
          tokenNumber: billed.tokenNumber,
          tableName: billed.tableName,
          customerName: billed.customerName,
          customerPhone: billed.customerPhone,
          type: billed.type,
          items: (billed.items || []).map((i) => ({
            name: i.name,
            variantName: i.variantName,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            lineTotal: i.lineTotal ?? i.unitPrice * i.quantity,
          })),
          subtotal: billed.subtotal,
          discount: billed.discount,
          taxAmount: billed.taxAmount,
          packagingFee: billed.packagingFee,
          total: billed.total,
          counter: billCounter,
        });
        printNote = printed.printed
          ? " · bill printed"
          : printed.reason
            ? ` · ${printed.reason}`
            : "";
        if (!printed.printed && phonePrintsBill) {
          await setCloudBillPrinted(billed.id, false);
        }
      } catch (printErr) {
        if (phonePrintsBill) {
          await setCloudBillPrinted(billed.id, false).catch(() => undefined);
        }
        printNote = ` · bill print failed: ${
          printErr instanceof Error ? printErr.message : "printer error"
        }`;
      }

      setOrder(null);
      setCart([]);
      setMessage(`Bill printed · Order #${billed.orderNumber}${kotNote}${printNote}`);
      setScreen({ name: "floor" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not print the bill");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function confirmSettle(method: string) {
    if (!session || !settleTarget || busyRef.current) return;
    if (!billCounter) {
      setError("Choose which counter this phone is for");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const live = await getCloudOrder(settleTarget.orderId);
      if (!live) throw new Error("This bill is already closed");
      const alreadyPrinted = live.status === "BILLED" || !!live.billPrinted;
      const phonePrintsBill = loadPrinterSettings().counter.type !== "none";
      const settled = await settleCloudOrder(
        live.id,
        method,
        live.packagingFee,
        live.discount,
        alreadyPrinted || phonePrintsBill,
        { name: live.customerName || "", phone: live.customerPhone || "" },
        (live.items || []).map((item) => item.id),
        billCounter
      );

      let printNote = "";
      if (!alreadyPrinted) {
        try {
          const printed = await printBillFromPhone({
            orderNumber: settled.orderNumber,
            tokenNumber: settled.tokenNumber,
            tableName: settled.tableName,
            customerName: settled.customerName,
            customerPhone: settled.customerPhone,
            type: settled.type,
            items: (settled.items || []).map((i) => ({
              name: i.name,
              variantName: i.variantName,
              quantity: i.quantity,
              unitPrice: i.unitPrice,
              lineTotal: i.lineTotal ?? i.unitPrice * i.quantity,
            })),
            subtotal: settled.subtotal,
            discount: settled.discount,
            taxAmount: settled.taxAmount,
            packagingFee: settled.packagingFee,
            total: settled.total,
            payMethod: method,
            counter: billCounter,
          });
          printNote = printed.printed
            ? " · bill printed"
            : printed.reason
              ? ` · ${printed.reason}`
              : "";
          if (!printed.printed && phonePrintsBill) {
            await setCloudBillPrinted(settled.id, false);
          }
        } catch (printErr) {
          if (phonePrintsBill) {
            await setCloudBillPrinted(settled.id, false).catch(() => undefined);
          }
          printNote = ` · bill print failed: ${
            printErr instanceof Error ? printErr.message : "printer error"
          }`;
        }
      }

      if (settleTarget.tableId) {
        setAreas((prev) => clearTableOnFloor(prev, settleTarget.tableId!));
      }
      setSettleTarget(null);
      setOrder(null);
      setCart([]);
      setMessage(`Settled (${method})${printNote}`);
      setScreen({ name: "floor" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Settle failed");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!session || screen.name === "login") {
    return (
      <div className="shell login-shell">
        <button
          type="button"
          className="ghost theme-float"
          onClick={() => {
            const next = theme === "dark" ? "light" : "dark";
            applyTheme(next);
            setTheme(next);
          }}
        >
          {theme === "dark" ? "Light" : "Dark"}
        </button>
        <div className="login-card">
          <div className="login-hero">
            <h1>
              <img src="logo.png" alt="Sama Mandi" />
            </h1>
            <p>Phone POS — Firebase live sync</p>
          </div>
          <form className="login-body" onSubmit={onLogin}>
            <label>
              Phone
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                placeholder="10-digit mobile"
                autoComplete="tel"
                required
              />
            </label>
            <label>
              PIN
              <input
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                type="password"
                inputMode="numeric"
                placeholder="PIN"
                autoComplete="current-password"
                required
              />
            </label>
            {outletReady === false && (
              <p className="hint warn">
                Upload outlet from Windows Settings before first phone login.
              </p>
            )}
            {error && <div className="err">{error}</div>}
            <button type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
            <p className="hint">
              No PC IP needed. Works on mobile data or any Wi‑Fi once Firebase
              outlet + staff are uploaded from the desktop app.
            </p>
          </form>
        </div>
      </div>
    );
  }

  function chooseCounter(counter: BillCounter) {
    saveBillCounter(counter);
    setPhoneCounter(counter);
    setFloorTab(counter);
    setError("");
  }

  if (screen.name === "printers") {
    return (
      <PrinterSettings
        palaceOnly={palaceOnly}
        onBack={() => {
          const chosen = loadBillCounter();
          if (chosen && chosen !== phoneCounter) chooseCounter(chosen);
          setScreen({ name: "floor" });
        }}
      />
    );
  }

  if (screen.name === "floor") {
    const viewingPaid = palaceOnly
      ? undefined
      : paidTakeaways.find((row) => row.id === viewPaidId);
    return (
      <div className="shell">
        <header className="topbar floor-top">
          <div className="floor-title">
            <strong>{palaceOnly ? "Sama Palace" : "Sama Mandi"}</strong>
            <span className="muted">
              {session.name} · {session.role}
              {floorSyncAt
                ? ` · live ${new Date(floorSyncAt).toLocaleTimeString()}`
                : " · connecting…"}
            </span>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="ghost"
              onClick={() => {
                const next = theme === "dark" ? "light" : "dark";
                applyTheme(next);
                setTheme(next);
              }}
            >
              {theme === "dark" ? "Light" : "Dark"}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => setScreen({ name: "printers" })}
            >
              Printers
            </button>
            {!palaceOnly && !outletUnknown && (
              <button
                type="button"
                className="ghost takeaway-btn"
                onClick={() => {
                  setCart([]);
                  setSearch("");
                  setCustomerName("");
                  setCustomerPhone("");
                  setPackagingInput(DEFAULT_PACKAGING);
                  setOrder(null);
                  setMessage("");
                  setError("");
                  setScreen({ name: "takeaway" });
                }}
              >
                Takeaway
              </button>
            )}
            <button type="button" className="ghost logout-btn" onClick={logout}>
              Logout
            </button>
          </div>
        </header>
        {message && <div className="banner ok">{message}</div>}
        {error && <div className="banner bad">{error}</div>}
        {offline && (
          <div className="banner bad">
            Offline. Tables may be out of date until the internet is back.
          </div>
        )}
        <div className="floor">
          {!billCounter ? (
            <BillCounterPicker value="" onChange={chooseCounter} />
          ) : (() => {
            const ps = loadPrinterSettings();
            return (
              <p className="hint">
                Kitchen:{" "}
                {ps.kitchen.type === "none"
                  ? `${billCounterName(billCounter)} counter`
                  : printerLabel(ps.kitchen)}{" "}
                · Bill:{" "}
                {ps.counter.type === "none"
                  ? `${billCounterName(billCounter)} counter`
                  : printerLabel(ps.counter)}
              </p>
            );
          })()}
          {(areas.length === 0 || outletUnknown) && (
            <p className="hint">Waiting for live tables from Firebase…</p>
          )}
          {palaceOnly && areas.length > 0 && !hasPalaceFloor && (
            <p className="hint">
              No Sama Palace tables yet. Add them in Settings on the PC.
            </p>
          )}
          {hasPalaceFloor && !palaceOnly && !outletUnknown && (
            <div className="floor-tabs">
              {[
                { id: OWN_SOURCE_ID, label: "Sama Mandi" },
                { id: PALACE_FLOOR, label: "Sama Palace" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={shownFloor === f.id ? "active" : ""}
                  onClick={() => setFloorTab(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
          {isPalaceFloor(shownFloor) && (
            <p className="hint">
              Sama Palace takes the payment. Bills here go to Reports as money to
              collect from Sama Palace.
            </p>
          )}
          {shownFloor === OWN_SOURCE_ID && (
            <section className="area">
              <h2>Live takeaways</h2>
              {takeaways.length + paidTakeaways.length === 0 ? (
                <p className="hint">No takeaways in progress</p>
              ) : (
                <div className="table-grid">
                  {[...takeaways, ...paidTakeaways].map((row) => {
                    const paid = row.status === "SETTLED";
                    const ready = row.status === "READY" || allKitchenReady(row);
                    return (
                      <div
                        key={row.id}
                        className={`table-tile ${ready ? "ready" : paid ? "paid" : "busy"}`}
                      >
                        <button
                          type="button"
                          className="table-open"
                          onClick={() => (paid ? setViewPaidId(row.id) : openTakeawayOrder(row))}
                        >
                          <span className="table-name">
                            Token {row.tokenNumber || row.orderNumber}
                          </span>
                          <span className="table-meta">
                            #{row.orderNumber} · {money(row.total)}
                          </span>
                          <span className="table-meta">
                            {paid ? "Paid" : "Unpaid"}
                            {ready ? " · Ready" : ""}
                          </span>
                        </button>
                        {!paid && row.status === "BILLED" && (
                          <button
                            type="button"
                            className="table-settle"
                            disabled={busy}
                            onClick={() =>
                              setSettleTarget({
                                orderId: row.id,
                                label: `Token ${row.tokenNumber || row.orderNumber}`,
                                total: row.total,
                                palaceBill: false,
                                type: "TAKEAWAY",
                              })
                            }
                          >
                            Settle
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
          {floorAreas.map((area) => (
            <section key={area.id} className="area">
              <h2>{area.name}</h2>
              <div className="table-grid">
                {area.tables.map((table) => {
                  const running = table.orders[0];
                  const occupied = table.status === "OCCUPIED" || !!running;
                  return (
                    <div
                      key={table.id}
                      className={`table-tile ${occupied ? "busy" : "free"}`}
                    >
                      <button
                        type="button"
                        className="table-open"
                        onClick={() => openTable(table)}
                      >
                        <span className="table-name">{table.name}</span>
                        <span className="table-meta">
                          {occupied
                            ? running
                              ? money(running.total)
                              : "Busy"
                            : "Free"}
                        </span>
                        {running && (
                          <OccupancyTimer
                            startedAt={running.createdAt}
                            itemCount={running.items?.length || 0}
                          />
                        )}
                      </button>
                      {running?.status === "BILLED" && (
                        <button
                          type="button"
                          className="table-settle"
                          disabled={busy}
                          onClick={() =>
                            setSettleTarget({
                              orderId: running.id,
                              label: `Table ${table.name}`,
                              total: running.total,
                              palaceBill: isPalaceFloor(shownFloor),
                              tableId: table.id,
                              type: "DINE_IN",
                            })
                          }
                        >
                          Settle
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        {settleTarget && (
          <div className="shift-overlay">
            <div className="shift-sheet" role="dialog" aria-modal="true" aria-labelledby="settle-title">
              <div>
                <h3 id="settle-title">Settle {settleTarget.label}</h3>
                <p className="hint">{money(settleTarget.total)}</p>
              </div>
              {settleTarget.palaceBill ? (
                <p className="hint">
                  Sama Palace takes the payment. This bill is saved as money to
                  collect from Sama Palace.
                </p>
              ) : (
                <div className="pay-row">
                  {(["CASH", "UPI", "CARD"] as const).map((method) => (
                    <button
                      key={method}
                      type="button"
                      className="settle"
                      disabled={busy}
                      onClick={() => void confirmSettle(method)}
                    >
                      {method === "CASH" ? "Cash" : method === "UPI" ? "UPI" : "Card"}
                    </button>
                  ))}
                </div>
              )}
              <div className="shift-actions">
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => setSettleTarget(null)}
                >
                  Cancel
                </button>
                {settleTarget.palaceBill && (
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => void confirmSettle(PALACE_PAY)}
                  >
                    Settle
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {viewingPaid && (
          <div className="shift-overlay">
            <div className="shift-sheet" role="dialog" aria-modal="true" aria-labelledby="paid-title">
              <div>
                <h3 id="paid-title">
                  Token {viewingPaid.tokenNumber || viewingPaid.orderNumber} · #{viewingPaid.orderNumber}
                </h3>
                <p className="hint">
                  Paid {money(viewingPaid.total)} by {viewingPaid.payMethod}
                  {viewingPaid.customerName ? ` · ${viewingPaid.customerName}` : ""}
                  {viewingPaid.customerPhone ? ` · ${viewingPaid.customerPhone}` : ""}
                </p>
              </div>
              <div className="shift-list">
                <ul className="lines">
                  {(viewingPaid.items || []).map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>
                          {item.quantity} × {item.name}
                          {item.variantName ? ` (${item.variantName})` : ""}
                        </strong>
                        {item.ready && item.printKitchen !== false && <span>Ready</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="hint">
                Paid takeaways leave this list on their own after {PAID_TAKEAWAY_MINUTES} minutes.
              </p>
              <div className="shift-actions">
                <button type="button" className="ghost" onClick={() => setViewPaidId(null)}>
                  Close
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void handOver(viewingPaid.id)}
                >
                  Handed over
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const title =
    screen.name === "takeaway"
      ? "Takeaway"
      : `${palaceTable ? "Sama Palace" : "Table"} ${screen.tableName}`;

  return (
    <div className="shell order-shell">
      <header className="topbar order-top">
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setCart([]);
            setSearch("");
            setMessage("");
            setError("");
            setScreen({ name: "floor" });
          }}
        >
          ← Floor
        </button>
        <strong>{title}</strong>
        <div className="topbar-actions">
          <button
            type="button"
            className="ghost"
            onClick={() => {
              const next = theme === "dark" ? "light" : "dark";
              applyTheme(next);
              setTheme(next);
            }}
          >
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          {canShift && (
            <button
              type="button"
              className="ghost shift-btn"
              disabled={busy}
              onClick={openShift}
            >
              Shift Table
            </button>
          )}
        </div>
      </header>

      {message && <div className="banner ok">{message}</div>}
      {error && <div className="banner bad">{error}</div>}

      {screen.name === "takeaway" && (
        <div className="customer-row">
          <input
            placeholder="Customer name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
          />
          <input
            placeholder="Phone"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            inputMode="tel"
          />
        </div>
      )}

      <div className="order-layout">
        <div className="menu-pane">
          <input
            className="item-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search item"
            autoComplete="off"
          />
          <div className="cats">
            {menu.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={cat.id === (categoryId || menu[0]?.id) ? "on" : ""}
                onClick={() => setCategoryId(cat.id)}
              >
                {cat.name}
              </button>
            ))}
          </div>
          {items.length === 0 && (
            <p className="hint">
              {search.trim() ? "No items match" : "No items in this category"}
            </p>
          )}
          <div className="item-grid">
            {items.map((item) => (
              <div key={item.id} className="item-card">
                <button type="button" onClick={() => addItem(item)}>
                  <strong>{item.name}</strong>
                  <SourceTag source={item.source} />
                  <span>{money(item.basePrice)}</span>
                </button>
                {item.variants.length > 0 && (
                  <div className="variants">
                    {item.variants.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => addItem(item, v.id)}
                      >
                        {v.name} {money(item.basePrice + v.priceDelta)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <aside className="cart-pane">
          <div className="cart-head">
            <h3>Added items</h3>
            {lastAdded ? (
              <p className="last-added">Just added · {lastAdded}</p>
            ) : (
              <p className="hint">Tap a menu item to add it here</p>
            )}
          </div>
          <div className="cart-lines" ref={cartLinesRef}>
          {cart.length === 0 && !order && (
            <p className="hint">Tap menu to add items</p>
          )}
          <ul className="lines">
            {cart.map((line) => (
              <li key={line.key}>
                <div>
                  <strong>
                    {line.name}
                    {line.variantName ? ` (${line.variantName})` : ""}
                  </strong>
                  <SourceTag source={line.source} />
                  <span>
                    {line.quantity} × {money(line.unitPrice)} · new
                  </span>
                </div>
                <div className="qty-row">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => changeQty(line.key, -1)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => changeQty(line.key, 1)}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() =>
                      setCart((prev) => prev.filter((l) => l.key !== line.key))
                    }
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {screen.name === "takeaway" && (
            <div className="totals">
              <label htmlFor="packaging-fee">Packaging ₹</label>
              <input
                id="packaging-fee"
                className="amount-input"
                type="number"
                inputMode="decimal"
                min={0}
                value={packagingInput}
                onChange={(e) => setPackagingInput(e.target.value)}
              />
            </div>
          )}

          {order && (
            <>
              <h4 className="order-label">
                Order #{order.orderNumber}
                {order.tokenNumber ? ` · T${order.tokenNumber}` : ""}
                {screen.name === "takeaway" ? " · Takeaway" : ""}
              </h4>
              <ul className="lines">
                {(order.items || []).map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>
                        {item.name}
                        {item.variantName ? ` (${item.variantName})` : ""}
                      </strong>
                      <SourceTag source={item.source} />
                      <span>
                        {item.quantity} × {money(item.unitPrice)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy}
                      onClick={() => void removeItem(item.id)}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          </div>

          <div className="cart-foot">
          {(order || cart.length > 0) && (
            <div className="totals">
              <span>Bill total</span>
              <strong>{money(billTotal)}</strong>
            </div>
          )}

          <div className="action-stack">
            <button
              type="button"
              className="primary"
              disabled={busy || !cart.length}
              onClick={() => void sendKot()}
            >
              {busy ? "Sending…" : "Send KOT"}
            </button>
            <div className="pay-block">
              <h3>Print bill</h3>
              {billCounter ? (
                <p className="hint">
                  Bill prints at:{" "}
                  {loadPrinterSettings().counter.type === "none"
                    ? `${billCounterName(billCounter)} counter`
                    : printerLabel(loadPrinterSettings().counter)}
                  . Settle the table after the customer pays.
                </p>
              ) : (
                <BillCounterPicker value="" onChange={chooseCounter} />
              )}
              <div className="pay-row single">
                <button
                  type="button"
                  className="settle"
                  disabled={busy || (!order && !cart.length)}
                  onClick={() => void printGuestBill()}
                >
                  Print
                  <small>Does not settle</small>
                </button>
              </div>
            </div>
          </div>
          </div>
        </aside>
      </div>

      {shiftOpen && canShift && (
        <div className="shift-overlay">
          <div
            className="shift-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shift-title"
          >
            <div>
              <h3 id="shift-title">Shift order from {openTableName}</h3>
              <p className="hint">Pick a free table. All items move with the order.</p>
            </div>
            <div className="shift-list">
              {freeAreas.length === 0 ? (
                <p className="hint shift-empty">
                  No free tables right now. A table shows up here once it is free.
                </p>
              ) : (
                freeAreas.map((area) => (
                  <section key={area.id} className="area">
                    <h2>{area.name}</h2>
                    <div className="table-grid">
                      {area.tables.map((table) => {
                        const picked = table.id === shiftTarget?.id;
                        return (
                          <button
                            key={table.id}
                            type="button"
                            disabled={busy}
                            aria-pressed={picked}
                            className={`table-tile ${picked ? "busy" : "free"}`}
                            onClick={() => {
                              setShiftTargetId(table.id);
                              setShiftError("");
                            }}
                          >
                            <span className="table-name">{table.name}</span>
                            <span className="table-meta">
                              {picked ? "Selected" : `${table.capacity} seats`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </div>
            {(shiftError || (shiftTargetId && !shiftTarget && !busy)) && (
              <div className="err" role="alert">
                {shiftError || "That table was just taken. Pick another table."}
              </div>
            )}
            <div className="shift-actions">
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={() => setShiftOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || !shiftTarget}
                onClick={() => void shiftTable()}
              >
                {busy
                  ? "Shifting…"
                  : shiftTarget
                    ? `Shift to ${shiftTarget.name}`
                    : "Pick a table"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
