/** Takeaway guest details to print. Empty when this is not takeaway or a field is blank. */
export function takeawayGuest(input: {
  type?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
}) {
  if (input.type !== "TAKEAWAY") return { name: "", phone: "" };
  return {
    name: String(input.customerName || "").trim(),
    phone: String(input.customerPhone || "").trim(),
  };
}
