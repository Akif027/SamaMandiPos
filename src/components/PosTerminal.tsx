"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatCurrency } from "@/lib/utils";
import { OccupancyTimer } from "@/components/OccupancyTimer";
import {
  counterBillHtmlWithQr,
  kitchenTicketHtml,
  printHtml,
} from "@/lib/print";
import { isFirebaseConfigured } from "@/lib/firebase/client";
import {
  addItemsToCloudOrder,
  createCloudOrder,
  getCloudOrder,
  markCloudOrderBilled,
  removeCloudOrderItem,
  setCloudBillPrinted,
  settleCloudOrder,
  shiftCloudOrder,
  subscribeCloudFloor,
  type CloudOrder,
} from "@/lib/cloud/pos";
import Link from "next/link";
import { claimCloudKot } from "@/lib/cloud/pos";
import { subscribeCloudMenu } from "@/lib/cloud/menu";
import { kotStationFor } from "@/lib/printStation";
import { cloudError } from "@/lib/cloud/core";
import { LiveTakeaways } from "@/components/LiveTakeaways";
import { SourceTag } from "@/components/SourceTag";
import { ReprintBills } from "@/components/ReprintBills";
import { groupKitchenByOutlet, needsKitchenPrint } from "@/lib/kitchenPrint";
import { markBillPrinted, markKotItemsPrinted } from "@/lib/kotPrintSeen";
import { buildBillTicket, buildKitchenTicket } from "@/lib/escpos";
import { paymentQrRaster } from "@/lib/paymentQr";
import {
  OWN_SOURCE_ID,
  PALACE_PAY,
  isPalaceFloor,
  payMethodLabel,
} from "@/lib/sources";
import {
  Plus,
  Minus,
  Trash2,
  Search,
  ShoppingBag,
  ArrowLeft,
  ArrowRightLeft,
  X,
  UtensilsCrossed,
} from "lucide-react";

const useCloud = isFirebaseConfigured();

type Variant = { id: string; name: string; priceDelta: number };
type MenuItem = {
  id: string;
  name: string;
  basePrice: number;
  description?: string | null;
  isFavorite: boolean;
  variants: Variant[];
  categoryId?: string;
  source?: string | null;
  printKitchen?: boolean;
};
type Category = {
  id: string;
  name: string;
  color: string;
  items: MenuItem[];
};
type OrderItemRow = {
  id: string;
  menuItemId?: string | null;
  variantId?: string | null;
  name: string;
  source?: string | null;
  variantName?: string | null;
  unitPrice: number;
  quantity: number;
  lineTotal?: number;
  printKitchen?: boolean;
};
type Table = {
  id: string;
  name: string;
  capacity: number;
  status: string;
  orders: Array<{
    id: string;
    total: number;
    status: string;
    orderNumber?: number;
    tokenNumber?: number | null;
    type?: string;
    discount?: number;
    items: OrderItemRow[];
    packagingFee?: number;
    subtotal?: number;
    taxAmount?: number;
    billPrinted?: boolean;
    customerName?: string | null;
    customerPhone?: string | null;
    createdAt?: string | Date | null;
  }>;
};
type Area = { id: string; name: string; floor?: string; tables: Table[] };
type PayMethod = "CASH" | "UPI" | "CARD" | typeof PALACE_PAY;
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
  orderItemId?: string;
  sent?: boolean;
};

type Screen = "tables" | "order";

function isFreeTable(table: Table) {
  return !table.orders?.[0] && table.status === "FREE";
}

function linesFromOrderItems(items: OrderItemRow[]): CartLine[] {
  return (items || []).map((item) => ({
    key: `sent:${item.id}`,
    menuItemId: item.menuItemId || "",
    variantId: item.variantId || undefined,
    name: item.name,
    source: item.source,
    variantName: item.variantName || undefined,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    printKitchen: item.printKitchen,
    orderItemId: item.id,
    sent: true,
  }));
}

/** `floor` picks which tables to show: our own, or the ones inside Sama Palace. */
export function PosTerminal({
  floor = OWN_SOURCE_ID,
  canReprint = false,
}: {
  floor?: string;
  canReprint?: boolean;
}) {
  const palace = isPalaceFloor(floor);
  const [screen, setScreen] = useState<Screen>("tables");
  const [mode, setMode] = useState<"DINE_IN" | "TAKEAWAY">("DINE_IN");
  const [categories, setCategories] = useState<Category[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [takeaways, setTakeaways] = useState<CloudOrder[]>([]);
  const [paidTakeaways, setPaidTakeaways] = useState<CloudOrder[]>([]);
  const [offline, setOffline] = useState(false);
  const savedPackagingRef = useRef("");
  // Takeaway last seen in the live list, so its absence means it was closed
  const seenTakeawayRef = useRef("");
  // Blocks a second tap before the buttons re-render as disabled
  const sendingRef = useRef(false);
  const [categoryId, setCategoryId] = useState<string>("favorites");
  const [search, setSearch] = useState("");
  const [selectedTable, setSelectedTable] = useState<Table | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [activeOrderMeta, setActiveOrderMeta] = useState<{
    orderNumber?: number;
    tokenNumber?: number | null;
  } | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState(0);
  // Saved discount last copied into the box, so live updates from other tables
  // do not wipe a discount the cashier has typed but not sent yet
  const savedDiscountRef = useRef("");
  const [defaultPackaging, setDefaultPackaging] = useState("10");
  const [packagingInput, setPackagingInput] = useState("10");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<PayMethod>(
    palace ? PALACE_PAY : "UPI"
  );
  const [settleTarget, setSettleTarget] = useState<{
    orderId: string;
    label: string;
    total: number;
    itemIds: string[];
    discount: number;
    packagingFee: number;
    palaceBill: boolean;
    alreadyPrinted: boolean;
    type: string;
    tableName?: string | null;
  } | null>(null);
  const [variantPicker, setVariantPicker] = useState<MenuItem | null>(null);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [shiftTargetId, setShiftTargetId] = useState<string | null>(null);
  const [shiftError, setShiftError] = useState("");
  // Order open on screen, readable from the Firebase listener
  const openOrderRef = useRef<{ orderId: string; tableId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [printers, setPrinters] = useState({
    counter: "",
    kitchen: "",
    enabled: true,
    kotStation: "",
    stationChosen: true,
  });
  const [outlet, setOutlet] = useState({
    name: "Sama Mandi",
    address: "",
    contact: "",
  });
  const [syncError, setSyncError] = useState("");
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);

  const loadSettings = useCallback(async () => {
    const settingsRes = await fetch("/api/settings");
    const settings = await settingsRes.json();
    const s = settings.settings || {};
    setPrinters({
      counter: s["printer.counter"] || "",
      kitchen: s["printer.kitchen"] || "",
      enabled: s["printer.enabled"] !== "0",
      kotStation: kotStationFor(s),
      stationChosen: !!s["printer.station"],
    });
    setOutlet({
      name: s["outlet.name"] || "Sama Mandi",
      address: s["outlet.address"] || "",
      contact: s["outlet.contact"] || "",
    });
    setDefaultPackaging(s.takeawayPackagingFee || "10");
  }, []);

  const loadLocal = useCallback(async () => {
    const [menuRes, tableRes, orderRes] = await Promise.all([
      fetch("/api/menu"),
      fetch("/api/tables"),
      fetch("/api/orders?type=TAKEAWAY"),
    ]);
    const menu = await menuRes.json();
    const tables = await tableRes.json();
    const orders = await orderRes.json();
    setCategories(menu.categories || []);
    setAreas(tables.areas || []);
    setTakeaways(
      (orders.orders || []).filter((o: CloudOrder) =>
        ["OPEN", "KOT_SENT", "READY", "BILLED"].includes(o.status)
      )
    );
    await loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    void loadSettings();
    if (!useCloud) {
      void loadLocal();
      const t = setInterval(() => void loadLocal(), 8000);
      return () => clearInterval(t);
    }

    let alive = true;
    const reloadSettings = () => void loadSettings();
    window.addEventListener("sama-header-synced", reloadSettings);
    // A live listener, so price changes arrive at once without re-reading
    // the whole menu every few seconds
    const unsubMenu = subscribeCloudMenu(
      (cats) => {
          if (!alive) return;
          setCategories(
            cats.map((c) => ({
              id: c.id,
              name: c.name,
              color: c.color,
              items: c.items.map((i) => ({
                id: i.id,
                name: i.name,
                basePrice: i.basePrice,
                description: i.description,
                isFavorite: i.isFavorite,
                variants: i.variants,
                source: i.source,
                printKitchen: i.printKitchen,
                categoryId: c.id,
              })),
            }))
          );
      },
      (err) => {
        if (alive) setSyncError(err.message || "Could not load the menu");
      }
    );

    const unsub = subscribeCloudFloor(
      (nextAreas, meta) => {
        if (!alive) return;
        setSyncError("");
        setOffline(!meta.fromServer);
        if (meta.fromServer) setLastSyncAt(Date.now());
        setAreas(nextAreas as Area[]);
        // The open order was shifted to another table — keep it open there
        const open = openOrderRef.current;
        const holder = open
          ? nextAreas
              .flatMap((a) => a.tables)
              .find((t) => t.orders[0]?.id === open.orderId)
          : undefined;
        if (open && holder && holder.id !== open.tableId) {
          openOrderRef.current = { orderId: open.orderId, tableId: holder.id };
          setSelectedTable(holder as Table);
          setShiftOpen(false);
          return;
        }
        setSelectedTable((current) => {
          if (!current) return current;
          for (const area of nextAreas) {
            const match = area.tables.find((t) => t.id === current.id);
            if (match) return match as Table;
          }
          return current;
        });
      },
      (orders) => {
        if (alive) setTakeaways(orders);
      },
      (err) => {
        if (!alive) return;
        setSyncError(err.message || "Firebase floor sync failed");
      },
      (orders) => {
        if (alive) setPaidTakeaways(orders);
      }
    );

    return () => {
      alive = false;
      window.removeEventListener("sama-header-synced", reloadSettings);
      unsubMenu?.();
      unsub?.();
    };
  }, [loadLocal, loadSettings]);

  const selectedTableId = selectedTable?.id;
  useEffect(() => {
    openOrderRef.current =
      activeOrderId && selectedTableId
        ? { orderId: activeOrderId, tableId: selectedTableId }
        : null;
  }, [activeOrderId, selectedTableId]);

  // Keep open order cart in sync when Firebase pushes table/order changes
  useEffect(() => {
    // While this PC is saving, the result of that save updates the cart
    if (!useCloud || screen !== "order" || !selectedTable || busy) return;
    const running = selectedTable.orders?.[0];
    if (!running) {
      if (activeOrderId) {
        // Order settled/cancelled remotely — keep any pending lines only
        const pending = cart.filter((l) => !l.sent);
        setActiveOrderId(null);
        setActiveOrderMeta(null);
        setCart(pending);
        setDiscount(0);
        savedDiscountRef.current = "";
        setPayOpen(false);
        showToast(`The bill on ${selectedTable.name} was closed on another device`);
      }
      return;
    }
    setActiveOrderId(running.id);
    setActiveOrderMeta({
      orderNumber: running.orderNumber,
      tokenNumber: running.tokenNumber,
    });
    const savedDiscount = `${running.id}:${running.discount || 0}`;
    if (savedDiscountRef.current !== savedDiscount) {
      savedDiscountRef.current = savedDiscount;
      setDiscount(running.discount || 0);
    }
    setCart((prev) => {
      const pending = prev.filter((l) => !l.sent);
      return [...linesFromOrderItems(running.items || []), ...pending];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useCloud, screen, selectedTable, areas, busy]);

  // Same for an open takeaway
  useEffect(() => {
    if (!useCloud || screen !== "order" || mode !== "TAKEAWAY" || !activeOrderId || busy) return;
    const live = takeaways.find((o) => o.id === activeOrderId);
    if (!live) {
      // A takeaway created a moment ago may not have reached the list yet
      if (seenTakeawayRef.current !== activeOrderId) return;
      seenTakeawayRef.current = "";
      setActiveOrderId(null);
      setActiveOrderMeta(null);
      setCart((prev) => prev.filter((l) => !l.sent));
      setDiscount(0);
      savedDiscountRef.current = "";
      setPayOpen(false);
      showToast("This takeaway was closed on another device");
      return;
    }
    seenTakeawayRef.current = live.id;
    const savedDiscount = `${live.id}:${live.discount || 0}`;
    if (savedDiscountRef.current !== savedDiscount) {
      savedDiscountRef.current = savedDiscount;
      setDiscount(live.discount || 0);
    }
    const savedPackaging = `${live.id}:${live.packagingFee || 0}`;
    if (savedPackagingRef.current !== savedPackaging) {
      savedPackagingRef.current = savedPackaging;
      setPackagingInput(String(live.packagingFee || 0));
    }
    setCart((prev) => [
      ...linesFromOrderItems(live.items || []),
      ...prev.filter((l) => !l.sent),
    ]);
  }, [screen, mode, activeOrderId, takeaways, busy]);
  const floorAreas = useMemo(
    () => areas.filter((a) => (a.floor || OWN_SOURCE_ID) === floor),
    [areas, floor]
  );
  const freeAreas = useMemo(
    () =>
      floorAreas
        .map((area) => ({
          ...area,
          tables: area.tables.filter(
            (t) => t.id !== selectedTable?.id && isFreeTable(t)
          ),
        }))
        .filter((area) => area.tables.length > 0),
    [floorAreas, selectedTable?.id]
  );
  // Drops the pick if that table gets taken while the list is open
  const shiftTarget =
    freeAreas.flatMap((a) => a.tables).find((t) => t.id === shiftTargetId) ||
    null;
  const pendingLines = useMemo(() => cart.filter((l) => !l.sent), [cart]);
  const sentLines = useMemo(() => cart.filter((l) => l.sent), [cart]);

  const items = useMemo(() => {
    const all = categories.flatMap((c) =>
      c.items.map((i) => ({ ...i, categoryId: c.id }))
    );
    return all.filter((i) => {
      // A search looks through every category, the same as on the phone
      const q = search.trim().toLowerCase();
      if (q) return i.name.toLowerCase().includes(q);
      return (
        categoryId === "all" ||
        (categoryId === "favorites" && i.isFavorite) ||
        i.categoryId === categoryId
      );
    });
  }, [categories, categoryId, search]);

  // Open on favorites only when there are some, never on an empty list
  const startCategory = categories.some((c) => c.items.some((i) => i.isFavorite))
    ? "favorites"
    : "all";

  const subtotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const packaging =
    mode === "TAKEAWAY" && cart.length
      ? Math.max(0, Number(packagingInput) || 0)
      : 0;
  // Item rates already include GST, so nothing is added for tax
  const total = Number(
    (Math.max(0, subtotal - discount) + packaging).toFixed(2)
  );

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  }

  function resetCart() {
    setCart([]);
    setDiscount(0);
    savedDiscountRef.current = "";
    setPackagingInput(defaultPackaging);
    setCustomerName("");
    setCustomerPhone("");
    setActiveOrderId(null);
    setActiveOrderMeta(null);
    setShiftOpen(false);
  }

  function applyOrderToCart(order: {
    id: string;
    orderNumber?: number;
    tokenNumber?: number | null;
    discount?: number;
    packagingFee?: number;
    items?: OrderItemRow[];
  }) {
    setActiveOrderId(order.id);
    setActiveOrderMeta({
      orderNumber: order.orderNumber,
      tokenNumber: order.tokenNumber,
    });
    setDiscount(order.discount || 0);
    savedDiscountRef.current = `${order.id}:${order.discount || 0}`;
    setPackagingInput(String(order.packagingFee ?? 0));
    savedPackagingRef.current = `${order.id}:${order.packagingFee || 0}`;
    setCart(linesFromOrderItems(order.items || []));
  }

  function openTable(table: Table) {
    setMode("DINE_IN");
    setSelectedTable(table);
    const running = table.orders?.[0];
    setCustomerName("");
    setCustomerPhone("");
    setSearch("");
    setCategoryId(startCategory);
    if (running) {
      applyOrderToCart(running);
    } else {
      resetCart();
    }
    setScreen("order");
  }

  function openTakeaway() {
    setMode("TAKEAWAY");
    setSelectedTable(null);
    resetCart();
    setSearch("");
    setCategoryId(startCategory);
    setScreen("order");
  }

  function openTakeawayOrder(order: CloudOrder) {
    setMode("TAKEAWAY");
    setSelectedTable(null);
    setCustomerName(order.customerName || "");
    setCustomerPhone(order.customerPhone || "");
    setSearch("");
    setCategoryId(startCategory);
    seenTakeawayRef.current = order.id;
    applyOrderToCart(order);
    setScreen("order");
  }

  function backToTables() {
    setScreen("tables");
    setSelectedTable(null);
    resetCart();
    if (!useCloud) void loadLocal();
  }

  function openShift() {
    setShiftTargetId(null);
    setShiftError("");
    setShiftOpen(true);
    if (!useCloud) void loadLocal();
  }

  async function shiftTable() {
    if (!selectedTable || !shiftTarget || busy) return;
    const from = selectedTable;
    const to = shiftTarget;
    const done = `Order shifted from ${from.name} to ${to.name}`;

    if (!activeOrderId) {
      // Nothing sent yet, so only the cart moves
      setSelectedTable(to);
      setShiftOpen(false);
      showToast(done);
      return;
    }

    setBusy(true);
    setShiftError("");
    try {
      if (useCloud) {
        // The Firebase listener moves the screen to the new table
        await shiftCloudOrder(activeOrderId, from.id, to.id);
      } else {
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "shiftTable",
            orderId: activeOrderId,
            fromTableId: from.id,
            toTableId: to.id,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not shift the order");
        // Unsent items and a typed discount stay in the cart and move along
        setSelectedTable({ ...to, status: "OCCUPIED", orders: [data.order] });
        void loadLocal();
      }
      setShiftOpen(false);
      showToast(done);
    } catch (error) {
      setShiftTargetId(null);
      setShiftError(
        error instanceof Error ? error.message : "Could not shift the order"
      );
      if (!useCloud) void loadLocal();
    } finally {
      setBusy(false);
    }
  }

  function addItem(item: MenuItem, variant?: Variant) {
    const unitPrice = item.basePrice + (variant?.priceDelta || 0);
    const key = `pending:${item.id}:${variant?.id || "base"}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key && !l.sent);
      if (existing) {
        return prev.map((l) =>
          l.key === key && !l.sent ? { ...l, quantity: l.quantity + 1 } : l
        );
      }
      return [
        ...prev,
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
          sent: false,
        },
      ];
    });
    setVariantPicker(null);
    showToast(`Added ${item.name}`);
  }

  function onAddClick(item: MenuItem) {
    if (item.variants.length > 0) {
      setVariantPicker(item);
      return;
    }
    addItem(item);
  }

  function updateQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) =>
          l.key === key && !l.sent
            ? { ...l, quantity: l.quantity + delta }
            : l
        )
        .filter((l) => l.quantity > 0)
    );
  }

  async function removeLine(line: CartLine) {
    if (!line.sent || !line.orderItemId || !activeOrderId) {
      setCart((p) => p.filter((l) => l.key !== line.key));
      return;
    }

    setBusy(true);
    try {
      if (useCloud) {
        const data = await removeCloudOrderItem(activeOrderId, line.orderItemId);
        if (data.cleared || !data.order) {
          showToast("Order cleared");
          backToTables();
          return;
        }
        const pending = cart.filter((l) => !l.sent);
        setCart([...linesFromOrderItems(data.order.items || []), ...pending]);
        showToast("Item removed");
        return;
      }

      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "removeItem",
          orderId: activeOrderId,
          itemId: line.orderItemId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Could not remove item");
        return;
      }
      if (data.cleared || !data.order) {
        showToast("Order cleared");
        backToTables();
        return;
      }
      const pending = cart.filter((l) => !l.sent);
      setCart([...linesFromOrderItems(data.order.items || []), ...pending]);
      showToast("Item removed");
      await loadLocal();
    } catch (error) {
      showToast(cloudError(error, "Could not remove item"));
    } finally {
      setBusy(false);
    }
  }

  async function printKitchen(order: {
    id?: string;
    orderNumber: number;
    tokenNumber?: number | null;
    type: string;
    table?: { name?: string } | null;
    notes?: string | null;
    customerName?: string | null;
    customerPhone?: string | null;
    items: OrderItemRow[];
  }, onlyNew?: OrderItemRow[]) {
    const requested = onlyNew?.length ? onlyNew : order.items;
    let items = (requested || []).filter((item) => needsKitchenPrint(item));
    // Mark every line, including drinks, so auto-print does not send them later
    if (order.id && requested?.length) {
      markKotItemsPrinted(
        order.id,
        requested.map((i) => i.id)
      );
    }
    if (!items.length) return;
    if (useCloud && !printers.enabled) {
      // The PC with the printer prints this from Firebase. Give it a moment to
      // see the KOT, since a bill paid straight away leaves the kitchen list.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return;
    }
    if (useCloud && order.id) {
      // Reserve these lines so no other PC prints the same ticket. If that
      // fails, printing here is still better than losing the ticket.
      const won = await claimCloudKot(order.id, items.map((i) => i.id)).catch(() => null);
      if (won) {
        const ids = new Set(won.map((i) => i.id));
        items = items.filter((i) => ids.has(i.id));
        if (!items.length) return;
      }
    }
    const groups = groupKitchenByOutlet(items);
    let printed = 0;
    let lastError = "";
    for (const group of groups) {
      const html = kitchenTicketHtml({
        outlet,
        orderNumber: order.orderNumber,
        tokenNumber: order.tokenNumber,
        tableName: order.table?.name || selectedTable?.name,
        customerName: order.customerName || customerName,
        customerPhone: order.customerPhone || customerPhone,
        type: order.type,
        items: group.items,
        notes: order.notes,
        kitchenName: group.kitchenName,
      });
      const result = await printHtml(
        html,
        printers.kitchen || undefined,
        true,
        buildKitchenTicket({
          outlet,
          orderNumber: order.orderNumber,
          tokenNumber: order.tokenNumber,
          tableName: order.table?.name || selectedTable?.name,
          customerName: order.customerName || customerName,
          customerPhone: order.customerPhone || customerPhone,
          type: order.type,
          items: group.items,
          notes: order.notes,
          kitchenName: group.kitchenName,
        })
      );
      if (result.ok) printed += 1;
      else lastError = result.error || "Kitchen print failed — check Settings → kitchen printer";
    }
    if (printed) {
      showToast(
        printed > 1
          ? `Kitchen printed · ${printed} tickets · KOT #${order.orderNumber}`
          : `Kitchen printed · KOT #${order.orderNumber}`
      );
    } else if (lastError) {
      showToast(lastError);
    }
  }

  async function printBill(order: {
    id?: string;
    orderNumber: number;
    tokenNumber?: number | null;
    type: string;
    table?: { name?: string } | null;
    customerName?: string | null;
    customerPhone?: string | null;
    items: Array<OrderItemRow & { lineTotal?: number }>;
    subtotal: number;
    discount: number;
    taxAmount: number;
    packagingFee: number;
    total: number;
    payMethod?: string | null;
  }, method?: string | null) {
    if (useCloud && !printers.enabled) return false;
    // Remember this before the printer finishes, so auto-print does not print it again
    if (order.id) markBillPrinted(order.id);
    const paidBy = method === undefined ? order.payMethod : method;
    const html = await counterBillHtmlWithQr({
      outlet,
      orderNumber: order.orderNumber,
      tokenNumber: order.tokenNumber,
      tableName: order.table?.name || selectedTable?.name,
      customerName: order.customerName || customerName,
      customerPhone: order.customerPhone || customerPhone,
      type: order.type,
      items: order.items.map((i) => ({
        name: i.name,
        variantName: i.variantName,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal ?? i.unitPrice * i.quantity,
      })),
      subtotal: order.subtotal,
      discount: order.discount,
      taxAmount: order.taxAmount,
      packagingFee: order.packagingFee,
      total: order.total,
      payMethod: paidBy || undefined,
    });
    const result = await printHtml(
      html,
      printers.counter || undefined,
      true,
      buildBillTicket({
        outlet,
        orderNumber: order.orderNumber,
        tokenNumber: order.tokenNumber,
        tableName: order.table?.name || selectedTable?.name,
        customerName: order.customerName || customerName,
        customerPhone: order.customerPhone || customerPhone,
        type: order.type,
        items: order.items.map((i) => ({
          name: i.name,
          variantName: i.variantName,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.lineTotal ?? i.unitPrice * i.quantity,
        })),
        subtotal: order.subtotal,
        discount: order.discount,
        taxAmount: order.taxAmount,
        packagingFee: order.packagingFee,
        total: order.total,
        payMethod: paidBy || undefined,
        qrRaster: await paymentQrRaster(),
      })
    );
    if (!result.ok) {
      showToast(result.error || "Bill print failed");
      return false;
    }
    return true;
  }

  async function placeAndMaybePay(printBillNow: boolean) {
    if (sendingRef.current) return;
    const toSend = pendingLines;
    if (!toSend.length && !activeOrderId) {
      showToast("Add items first");
      return;
    }
    if (!toSend.length && !printBillNow) {
      showToast("Add new items for KOT");
      return;
    }
    if (mode === "DINE_IN" && !selectedTable) {
      showToast("Select a table");
      return;
    }

    sendingRef.current = true;
    setBusy(true);
    try {
      // ---- Firebase live path (phone + PC share same data) ----
      if (useCloud) {
        let order = null as Awaited<ReturnType<typeof createCloudOrder>> | null;
        const customer = { name: customerName, phone: customerPhone };
        // What the cashier saw, so items added elsewhere meanwhile are not charged unseen
        let seenIds = sentLines.map((l) => l.orderItemId || "");
        // Saved items leave the unsent list at once, so a retry never adds them twice
        const keepSaved = (saved: CloudOrder) => {
          applyOrderToCart(saved);
          if (mode === "DINE_IN") {
            setSelectedTable((current) =>
              current ? { ...current, status: "OCCUPIED", orders: [saved] } : current
            );
          }
        };

        if (activeOrderId && toSend.length) {
          const added = await addItemsToCloudOrder(
            activeOrderId,
            toSend.map((l) => ({
              menuItemId: l.menuItemId,
              variantId: l.variantId,
              name: l.name,
              source: l.source,
              printKitchen: l.printKitchen,
              kotStation: printers.kotStation,
              variantName: l.variantName,
              unitPrice: l.unitPrice,
              quantity: l.quantity,
            })),
            packaging,
            discount,
            true,
            customer
          );
          order = added.order;
          seenIds = [...seenIds, ...added.added.map((i) => i.id)];
          keepSaved(order);
          await printKitchen(
            {
              ...order,
              table: { name: order.tableName || selectedTable?.name },
            },
            added.added
          );
        } else if (!activeOrderId && toSend.length) {
          order = await createCloudOrder({
            type: mode,
            tableId: selectedTable?.id,
            tableName: selectedTable?.name,
            customerName: customerName || undefined,
            customerPhone: customerPhone || undefined,
            discount,
            packagingFee: packaging,
            items: toSend.map((l) => ({
              menuItemId: l.menuItemId,
              variantId: l.variantId,
              name: l.name,
              source: l.source,
              printKitchen: l.printKitchen,
              kotStation: printers.kotStation,
              variantName: l.variantName,
              unitPrice: l.unitPrice,
              quantity: l.quantity,
            })),
            sendKot: true,
          });
          seenIds = order.items.map((i) => i.id);
          keepSaved(order);
          await printKitchen({
            ...order,
            table: { name: order.tableName || selectedTable?.name },
          });
        }

        if (printBillNow) {
          const id = order?.id || activeOrderId;
          if (!id) {
            showToast("No order to print");
            return;
          }
          const billed = await markCloudOrderBilled(id, {
            discount,
            packagingFee: packaging,
            billPrinted: printers.enabled,
            customer,
            seenItemIds: seenIds.filter(Boolean),
          });
          const printed = await printBill(
            {
              ...billed,
              table: { name: billed.tableName || selectedTable?.name },
              customerName: billed.customerName,
              customerPhone: billed.customerPhone,
            },
            null
          );
          if (printers.enabled && !printed) {
            await setCloudBillPrinted(billed.id, false).catch(() => undefined);
          }
          showToast(`Bill printed #${billed.orderNumber}`);
          backToTables();
          return;
        }

        if (order) {
          applyOrderToCart(order);
          setPayOpen(false);
          showToast(
            mode === "TAKEAWAY"
              ? `KOT #${order.orderNumber} · Token ${order.tokenNumber}`
              : `KOT sent #${order.orderNumber}`
          );
        }
        return;
      }

      // ---- Local SQLite fallback ----
      const orderId = activeOrderId;
      let order: {
        id: string;
        orderNumber: number;
        tokenNumber?: number | null;
        type: string;
        table?: { name?: string } | null;
        notes?: string | null;
        items: OrderItemRow[];
        subtotal: number;
        discount: number;
        taxAmount: number;
        packagingFee: number;
        total: number;
      } | null = null;

      if (orderId && toSend.length) {
        const addRes = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "addItems",
            orderId,
            discount,
            packagingFee: packaging,
            items: toSend.map((l) => ({
              menuItemId: l.menuItemId,
              variantId: l.variantId,
              quantity: l.quantity,
            })),
          }),
        });
        const added = await addRes.json();
        if (!addRes.ok) {
          showToast(added.error || "Could not add items");
          return;
        }
        order = added.order;
        await printKitchen(
          order!,
          toSend.map((l) => ({
            id: l.key,
            name: l.name,
            source: l.source,
            variantName: l.variantName,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            printKitchen: l.printKitchen,
          }))
        );

        if (printBillNow) {
          const billedRes = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "printBill",
              orderId,
              discount,
              packagingFee: packaging,
            }),
          });
          const billed = await billedRes.json();
          if (!billedRes.ok) {
            showToast(billed.error || "Could not print the bill");
            return;
          }
          await printBill(billed.order, null);
          showToast(`Bill printed #${billed.order.orderNumber}`);
          backToTables();
          return;
        }

        applyOrderToCart(order!);
        setPayOpen(false);
        showToast(`KOT updated #${order!.orderNumber}`);
        await loadLocal();
        return;
      }

      if (orderId && printBillNow && !toSend.length) {
        const billedRes = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "printBill",
            orderId,
            discount,
            packagingFee: packaging,
          }),
        });
        const billed = await billedRes.json();
        if (!billedRes.ok) {
          showToast(billed.error || "Could not print the bill");
          return;
        }
        await printBill(billed.order, null);
        showToast(`Bill printed #${billed.order.orderNumber}`);
        backToTables();
        return;
      }

      const createRes = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          type: mode,
          tableId: selectedTable?.id,
          customerName: customerName || undefined,
          customerPhone: customerPhone || undefined,
          discount,
          packagingFee: packaging,
          items: toSend.map((l) => ({
            menuItemId: l.menuItemId,
            variantId: l.variantId,
            quantity: l.quantity,
          })),
        }),
      });
      const created = await createRes.json();
      if (!createRes.ok) {
        showToast(created.error || "Could not create order");
        return;
      }

      order = created.order;
      await printKitchen(order!);

      if (printBillNow) {
        const billedRes = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "printBill",
            orderId: order!.id,
            discount,
            packagingFee: packaging,
          }),
        });
        const billed = await billedRes.json();
        if (!billedRes.ok) {
          showToast(billed.error || "Could not print the bill");
          return;
        }
        await printBill(billed.order, null);
        showToast(`Bill printed #${billed.order.orderNumber}`);
        backToTables();
        return;
      }

      applyOrderToCart(order!);
      setPayOpen(false);
      showToast(
        mode === "TAKEAWAY"
          ? `KOT #${order!.orderNumber} · Token ${order!.tokenNumber}`
          : `KOT sent #${order!.orderNumber}`
      );
      await loadLocal();
    } catch (error) {
      showToast(useCloud ? cloudError(error, "Order failed") : error instanceof Error ? error.message : "Order failed");
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  }

  function tableTone(table: Table) {
    const running = table.orders?.[0];
    if (!running && table.status === "FREE") {
      return "bg-[#e8eaed] text-[#5f6368] border-[#dadce0]";
    }
    if (running?.status === "READY" || running?.status === "BILLED") {
      return "bg-[#d1fae5] text-[#065f46] border-[#6ee7b7]";
    }
    if (running?.status === "KOT_SENT" || table.status === "OCCUPIED") {
      return "bg-[#dbeafe] text-[#1e40af] border-[#93c5fd]";
    }
    return "bg-[#fef3c7] text-[#92400e] border-[#fcd34d]";
  }

  function openSettle(order: {
    id: string;
    total: number;
    status: string;
    items: Array<{ id: string }>;
    discount?: number;
    packagingFee?: number;
    billPrinted?: boolean;
    type?: string;
  }, label: string, palaceBill: boolean, tableName?: string | null) {
    setSettleTarget({
      orderId: order.id,
      label,
      total: order.total,
      itemIds: (order.items || []).map((item) => item.id),
      discount: order.discount || 0,
      packagingFee: order.packagingFee || 0,
      palaceBill,
      alreadyPrinted: order.status === "BILLED" || !!order.billPrinted,
      type: order.type || "DINE_IN",
      tableName,
    });
    setPayMethod(palaceBill ? PALACE_PAY : "UPI");
    setPayOpen(true);
  }

  async function confirmSettle() {
    if (!settleTarget || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      const method = settleTarget.palaceBill ? PALACE_PAY : payMethod;
      if (useCloud) {
        const live = await getCloudOrder(settleTarget.orderId);
        if (!live) throw new Error("This bill is already closed");
        const alreadyPrinted = live.status === "BILLED" || !!live.billPrinted;
        const settled = await settleCloudOrder(
          settleTarget.orderId,
          method,
          settleTarget.packagingFee,
          settleTarget.discount,
          alreadyPrinted || printers.enabled,
          undefined,
          (live.items || []).map((item) => item.id)
        );
        if (!alreadyPrinted) {
          const printed = await printBill(
            {
              ...settled,
              table: { name: settled.tableName || settleTarget.tableName || undefined },
              customerName: settled.customerName,
              customerPhone: settled.customerPhone || undefined,
            },
            method
          );
          if (printers.enabled && !printed) {
            await setCloudBillPrinted(settled.id, false).catch(() => undefined);
          }
        }
        showToast(`Bill settled #${settled.orderNumber}`);
      } else {
        const settleRes = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "settle",
            orderId: settleTarget.orderId,
            method,
            amount: settleTarget.total,
            discount: settleTarget.discount,
            packagingFee: settleTarget.packagingFee,
          }),
        });
        const settled = await settleRes.json();
        if (!settleRes.ok) {
          showToast(settled.error || "Payment failed");
          return;
        }
        if (!settleTarget.alreadyPrinted) {
          await printBill(settled.order, method);
        }
        showToast(`Bill settled #${settled.order.orderNumber}`);
        await loadLocal();
      }
      setPayOpen(false);
      setSettleTarget(null);
      if (screen === "order") backToTables();
    } catch (error) {
      showToast(useCloud ? cloudError(error, "Payment failed") : error instanceof Error ? error.message : "Payment failed");
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  }

  const payDialog = payOpen && settleTarget ? (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <div className="card-surface w-full max-w-md p-4">
        <div className="mb-1 text-lg font-bold">
          {settleTarget.palaceBill ? "Due from Sama Palace" : "Collect payment"}
        </div>
        <div className="mb-1 text-sm text-[var(--muted)]">{settleTarget.label}</div>
        <div className="mb-4 text-3xl font-bold text-[var(--brand-dark)]">
          {formatCurrency(settleTarget.total)}
        </div>
        {settleTarget.palaceBill ? (
          <p className="mb-4 text-sm text-[var(--muted)]">
            Sama Palace takes the money from the customer. This bill is
            saved in Reports so you can collect it from Sama Palace.
          </p>
        ) : (
          <div className="mb-4 grid grid-cols-3 gap-2">
            {(["CASH", "UPI", "CARD"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setPayMethod(m)}
                className={`touch-btn ${
                  payMethod === m
                    ? "bg-[var(--brand)] text-white"
                    : "border border-[var(--line)] bg-white"
                }`}
              >
                {payMethodLabel(m)}
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button
            className="touch-btn border border-[var(--line)]"
            onClick={() => {
              setPayOpen(false);
              setSettleTarget(null);
            }}
          >
            Cancel
          </button>
          <button
            disabled={busy}
            className="touch-btn bg-[var(--accent)] text-white"
            onClick={() => void confirmSettle()}
          >
            Settle
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // ---------- TABLE VIEW (PetPooja style) ----------
  if (screen === "tables") {
    return (
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[1600px] flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">
              {palace ? "Sama Palace tables" : "Table View"}
            </h1>
            {palace && (
              <p className="text-sm font-semibold text-[var(--brand-dark)]">
                Sama Palace takes the payment. Bills here go to Reports as
                &quot;Due from Sama Palace&quot;.
              </p>
            )}
            <p className="text-sm text-[var(--muted)]">
              {useCloud
                ? `Firebase live — phone & PC share tables/orders${
                    lastSyncAt
                      ? ` · synced ${new Date(lastSyncAt).toLocaleTimeString()}`
                      : " · connecting…"
                  }`
                : "Tap a table to open the order panel"}
            </p>
            {offline && (
              <p role="alert" className="mt-1 text-sm font-semibold text-[var(--danger)]">
                Offline. Tables may be out of date until the internet is back.
              </p>
            )}
            {syncError && (
              <p className="mt-1 text-sm text-[var(--danger)]">{syncError}</p>
            )}
            {useCloud && canReprint && printers.enabled && !printers.stationChosen && (
              <p className="mt-1 text-sm font-semibold text-amber-600">
                Choose which counter this PC prints for in{" "}
                <Link href="/settings" className="underline">
                  Settings
                </Link>
                , so phone bills print in the right place.
              </p>
            )}
          </div>
          {(!palace || canReprint) && (
            <div className="flex flex-wrap gap-2">
              {canReprint && <ReprintBills palace={palace} />}
              {!palace && (
                <button
                  onClick={openTakeaway}
                  className="touch-btn flex items-center gap-2 bg-[var(--accent)] px-5 text-white"
                >
                  <ShoppingBag size={18} />
                  Takeaway
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
          <span className="rounded-full bg-[#e8eaed] px-3 py-1 text-[#5f6368]">
            Free
          </span>
          <span className="rounded-full bg-[#dbeafe] px-3 py-1 text-[#1e40af]">
            Running
          </span>
          <span className="rounded-full bg-[#fef3c7] px-3 py-1 text-[#92400e]">
            KOT
          </span>
          <span className="rounded-full bg-[#d1fae5] px-3 py-1 text-[#065f46]">
            Ready / Printed
          </span>
        </div>

        <div className="pos-scroll flex-1 space-y-6 overflow-y-auto">
          {!palace && (
            <LiveTakeaways
              open={takeaways}
              paid={paidTakeaways}
              canReprint={canReprint}
              onOpen={openTakeawayOrder}
              onSettle={(order) =>
                openSettle(
                  order,
                  `Token ${order.tokenNumber || order.orderNumber}`,
                  false,
                  null
                )
              }
            />
          )}
          {palace && floorAreas.length === 0 && (!useCloud || lastSyncAt) && (
            <div className="card-surface p-6 text-sm text-[var(--muted)]">
              No Sama Palace tables yet. Go to Settings → Add dining area, pick
              &quot;Sama Palace&quot;, then add tables to it.
              {useCloud && " To bring back tables that were removed, open Deleted areas and tables in Settings."}
            </div>
          )}
          {floorAreas.map((area) => (
            <section key={area.id}>
              <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-[var(--muted)]">
                {area.name}
              </h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-3">
                {area.tables.map((table) => {
                  const running = table.orders?.[0];
                  return (
                    <div
                      key={table.id}
                      className={`flex min-h-[88px] flex-col items-center justify-center border-2 px-2 py-2 ${running ? "min-h-[118px]" : ""} ${tableTone(table)}`}
                    >
                      <button
                        onClick={() => openTable(table)}
                        className="flex w-full flex-1 flex-col items-center justify-center"
                      >
                        <div className="text-base font-bold">{table.name}</div>
                        {table.capacity > 0 && (
                          <div className="text-[11px] opacity-80">{table.capacity} seats</div>
                        )}
                        {running && (
                          <div className="mt-1 text-[10px] font-bold">
                            #{running.orderNumber || "—"} ·{" "}
                            {formatCurrency(running.total)}
                          </div>
                        )}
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
                          disabled={busy}
                          onClick={() =>
                            openSettle(
                              running,
                              `Table ${table.name}`,
                              palace,
                              table.name
                            )
                          }
                          className="table-settle-btn"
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

        {payDialog}

        {toast && (
          <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[var(--ink)] px-4 py-2 text-sm text-white md:bottom-6">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // ---------- ORDER PANEL (PetPooja style) ----------
  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1600px] flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={backToTables}
          className="touch-btn flex items-center gap-2 border border-[var(--line)] bg-white px-3"
        >
          <ArrowLeft size={18} />
          Tables
        </button>
        <div className="rounded-xl bg-[var(--brand)] px-4 py-2 text-sm font-bold text-white">
          {mode === "DINE_IN"
            ? `${palace ? "Sama Palace" : "Dine-in"} · ${selectedTable?.name || "Table"}`
            : "Takeaway"}
          {activeOrderMeta?.orderNumber
            ? ` · #${activeOrderMeta.orderNumber}`
            : activeOrderId
              ? " · Running order"
              : ""}
        </div>
        {mode === "DINE_IN" && selectedTable && cart.length > 0 && (
          <button
            disabled={busy}
            onClick={openShift}
            className="touch-btn ml-auto flex items-center gap-2 bg-[#e8f3f1] px-4 text-[var(--brand-dark)] disabled:opacity-50"
          >
            <ArrowRightLeft size={18} />
            Shift Table
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row">
        {/* LEFT: categories like PetPooja */}
        <aside className="pos-scroll hidden w-36 shrink-0 overflow-y-auto rounded-2xl bg-[#3a3f47] text-white lg:block xl:w-48">
          <button
            onClick={() => setCategoryId("favorites")}
            className={`flex w-full items-center gap-2 px-3 py-4 text-left text-sm font-semibold ${
              categoryId === "favorites" ? "bg-[var(--brand)]" : "hover:bg-white/10"
            }`}
          >
            <UtensilsCrossed size={16} />
            Favorite Items
          </button>
          <button
            onClick={() => setCategoryId("all")}
            className={`w-full px-3 py-3 text-left text-sm font-semibold ${
              categoryId === "all" ? "bg-[var(--brand)]" : "hover:bg-white/10"
            }`}
          >
            All Items
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategoryId(c.id)}
              className={`w-full break-words border-t border-white/10 px-3 py-3 text-left text-sm font-semibold leading-snug ${
                categoryId === c.id ? "bg-[var(--brand)]" : "hover:bg-white/10"
              }`}
            >
              {c.name}
            </button>
          ))}
        </aside>

        {/* CENTER: search + items */}
        <section className="flex min-h-[40%] min-w-0 flex-1 flex-col gap-2 lg:min-h-0">
          <div className="relative">
            <Search
              size={18}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item"
              className="h-12 w-full rounded-xl border border-[var(--line)] bg-white pl-10 pr-3 text-base outline-none focus:border-[var(--brand)]"
              autoFocus
            />
          </div>

          <div className="flex gap-2 overflow-x-auto lg:hidden">
            <button
              onClick={() => setCategoryId("favorites")}
              className={`touch-btn shrink-0 px-3 text-sm ${
                categoryId === "favorites"
                  ? "bg-[var(--brand)] text-white"
                  : "border border-[var(--line)] bg-white"
              }`}
            >
              Favorites
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setCategoryId(c.id)}
                className={`touch-btn shrink-0 px-3 text-sm ${
                  categoryId === c.id
                    ? "bg-[var(--brand)] text-white"
                    : "border border-[var(--line)] bg-white"
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>

          <div className="pos-scroll grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))] content-start gap-2 overflow-y-auto">
            {items.length === 0 ? (
              <div className="col-span-full flex h-40 items-center justify-center text-[var(--muted)]">
                No items found
              </div>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className="card-surface flex h-fit items-center justify-between gap-3 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="break-words text-sm font-semibold leading-snug">
                      {item.name}
                    </div>
                    <SourceTag source={item.source} />
                    {item.variants.length > 0 && (
                      <div className="mt-0.5 text-[11px] leading-snug text-[var(--muted)]">
                        {item.variants.map((v) => v.name).join(" · ")}
                      </div>
                    )}
                    <div className="mt-1 text-sm font-bold text-[var(--brand-dark)]">
                      {formatCurrency(item.basePrice)}
                      {item.variants.length > 0 ? "+" : ""}
                    </div>
                  </div>
                  <button
                    onClick={() => onAddClick(item)}
                    className="touch-btn flex h-10 shrink-0 items-center gap-1 bg-[var(--brand)] px-3 text-sm text-white"
                  >
                    <Plus size={16} />
                    Add
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* RIGHT: cart */}
        <aside className="card-surface flex max-h-[46%] w-full shrink-0 flex-col lg:max-h-none lg:w-[280px] xl:w-[340px]">
          <div className="border-b border-[var(--line)] p-3">
            <div className="flex gap-2">
              <div
                className={`flex-1 rounded-lg py-2 text-center text-xs font-bold ${
                  mode === "DINE_IN"
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[#f3f4f6] text-[var(--muted)]"
                }`}
              >
                DINE IN
              </div>
              <div
                className={`flex-1 rounded-lg py-2 text-center text-xs font-bold ${
                  mode === "TAKEAWAY"
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[#f3f4f6] text-[var(--muted)]"
                }`}
              >
                TAKEAWAY
              </div>
            </div>
            <div className="mt-2 text-sm text-[var(--muted)]">
              {mode === "DINE_IN"
                ? selectedTable
                  ? `Table ${selectedTable.name}`
                  : "No table"
                : "Parcel order"}
              {sentLines.length > 0 ? ` · ${sentLines.length} sent` : ""}
            </div>
          </div>

          <div className="pos-scroll flex-1 space-y-2 overflow-y-auto p-3">
            {cart.length === 0 ? (
              <div className="flex h-40 items-center justify-center px-4 text-center text-sm text-[var(--muted)]">
                No item selected. Please select item from left menu.
              </div>
            ) : (
              cart.map((line) => (
                <div
                  key={line.key}
                  className="rounded-xl border border-[var(--line)] bg-[#fbfcfb] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold">
                        {line.name}
                        {line.sent && (
                          <span className="ml-2 text-[10px] font-bold uppercase text-[var(--brand)]">
                            KOT
                          </span>
                        )}
                      </div>
                      <SourceTag source={line.source} />
                      {line.variantName && (
                        <div className="text-xs text-[var(--muted)]">
                          {line.variantName}
                        </div>
                      )}
                      <div className="mt-1 text-sm text-[var(--brand-dark)]">
                        {formatCurrency(line.unitPrice)}
                      </div>
                    </div>
                    <button
                      disabled={busy}
                      onClick={() => void removeLine(line)}
                      className="rounded-lg p-2 text-[var(--danger)] hover:bg-red-50"
                      title="Remove"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    {!line.sent ? (
                      <>
                        <button
                          className="touch-btn h-10 w-10 border border-[var(--line)] bg-white"
                          onClick={() => updateQty(line.key, -1)}
                        >
                          <Minus size={16} className="mx-auto" />
                        </button>
                        <div className="min-w-8 text-center font-bold">
                          {line.quantity}
                        </div>
                        <button
                          className="touch-btn h-10 w-10 border border-[var(--line)] bg-white"
                          onClick={() => updateQty(line.key, 1)}
                        >
                          <Plus size={16} className="mx-auto" />
                        </button>
                      </>
                    ) : (
                      <div className="text-sm text-[var(--muted)]">
                        Qty {line.quantity}
                      </div>
                    )}
                    <div className="ml-auto font-bold">
                      {formatCurrency(line.unitPrice * line.quantity)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2 border-t border-[var(--line)] p-3">
            {mode === "TAKEAWAY" && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Name"
                  className="h-10 rounded-xl border border-[var(--line)] px-3 text-sm"
                />
                <input
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="Phone"
                  className="h-10 rounded-xl border border-[var(--line)] px-3 text-sm"
                />
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-[var(--muted)]">Subtotal</span>
              <span>{formatCurrency(subtotal)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-[var(--muted)]">Discount</span>
              <input
                type="number"
                min={0}
                value={discount || ""}
                onChange={(e) =>
                  setDiscount(Math.max(0, Number(e.target.value) || 0))
                }
                className="h-9 w-24 rounded-lg border border-[var(--line)] px-2 text-right"
              />
            </div>
            {mode === "TAKEAWAY" && (
              <div className="flex items-center justify-between gap-2 text-sm">
                <label htmlFor="packaging-fee" className="text-[var(--muted)]">
                  Packaging
                </label>
                <input
                  id="packaging-fee"
                  type="number"
                  min={0}
                  value={packagingInput}
                  onChange={(e) => setPackagingInput(e.target.value)}
                  className="h-9 w-24 rounded-lg border border-[var(--line)] px-2 text-right"
                />
              </div>
            )}
            <div className="flex justify-between text-xl font-bold">
              <span>Total</span>
              <span>{formatCurrency(total)}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                disabled={busy}
                onClick={() => void placeAndMaybePay(false)}
                className="touch-btn bg-[#e8f3f1] text-[var(--brand-dark)]"
              >
                KOT
              </button>
              <button
                disabled={busy || cart.length === 0}
                onClick={() => void placeAndMaybePay(true)}
                className="touch-btn bg-[var(--accent)] text-white"
              >
                Print
              </button>
            </div>
          </div>
        </aside>
      </div>

      {variantPicker && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div className="card-surface w-full max-w-md p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-lg font-bold">{variantPicker.name}</h3>
              <button onClick={() => setVariantPicker(null)} className="p-2">
                <X size={20} />
              </button>
            </div>
            <div className="grid gap-2">
              {variantPicker.variants.map((v) => (
                <button
                  key={v.id}
                  onClick={() => addItem(variantPicker, v)}
                  className="touch-btn flex items-center justify-between border border-[var(--line)] bg-[#f8faf9] px-4"
                >
                  <span className="font-semibold">{v.name}</span>
                  <span className="flex items-center gap-3">
                    <span className="font-bold">
                      {formatCurrency(variantPicker.basePrice + v.priceDelta)}
                    </span>
                    <span className="rounded-lg bg-[var(--brand)] px-3 py-1 text-sm text-white">
                      Add
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {shiftOpen && selectedTable && cart.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shift-table-title"
            className="card-surface flex max-h-[90vh] w-full max-w-2xl flex-col p-4"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 id="shift-table-title" className="text-lg font-bold">
                  Shift order from {selectedTable.name}
                </h3>
                <p className="text-sm text-[var(--muted)]">
                  Pick a free table. All items move with the order.
                </p>
              </div>
              <button
                disabled={busy}
                onClick={() => setShiftOpen(false)}
                className="p-2"
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>

            <div className="pos-scroll min-h-0 flex-1 space-y-4 overflow-y-auto">
              {freeAreas.length === 0 ? (
                <div className="flex h-28 items-center justify-center text-center text-sm text-[var(--muted)]">
                  No free tables right now. A table shows up here once it is free.
                </div>
              ) : (
                freeAreas.map((area) => (
                  <section key={area.id}>
                    <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                      {area.name}
                    </h4>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
                      {area.tables.map((table) => {
                        const picked = table.id === shiftTarget?.id;
                        return (
                          <button
                            key={table.id}
                            disabled={busy}
                            aria-pressed={picked}
                            onClick={() => {
                              setShiftTargetId(table.id);
                              setShiftError("");
                            }}
                            className={`touch-btn flex min-h-[64px] flex-col items-center justify-center border-2 px-2 py-3 ${
                              picked
                                ? "bg-[var(--brand)] text-white"
                                : tableTone(table)
                            }`}
                          >
                            <span className="text-base font-bold">{table.name}</span>
                            <span className="text-[11px] opacity-80">
                              {table.capacity} seats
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
              <p role="alert" className="mt-3 text-sm font-semibold text-[var(--danger)]">
                {shiftError || "That table was just taken. Pick another table."}
              </p>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                disabled={busy}
                className="touch-btn border border-[var(--line)] bg-[#f3f4f6]"
                onClick={() => setShiftOpen(false)}
              >
                Cancel
              </button>
              <button
                disabled={busy || !shiftTarget}
                className="touch-btn bg-[var(--accent)] px-3 text-white disabled:opacity-50"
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

      {payDialog}

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[var(--ink)] px-4 py-2 text-sm text-white md:bottom-6">
          {toast}
        </div>
      )}
    </div>
  );
}
