export type Role = "OWNER" | "MANAGER" | "WAITER" | "CASHIER";
export type TableStatus = "FREE" | "OCCUPIED" | "BILLED";
export type OrderType = "DINE_IN" | "TAKEAWAY";
export type OrderStatus =
  | "OPEN"
  | "KOT_SENT"
  | "READY"
  | "BILLED"
  | "SETTLED"
  | "DELETED"
  | "CANCELLED";
export type PaymentMethod = "CASH" | "UPI" | "CARD" | "SPLIT";
export type StockMovementType =
  | "PURCHASE"
  | "SALE"
  | "WASTAGE"
  | "ADJUSTMENT"
  | "OPENING";
