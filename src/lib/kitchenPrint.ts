/** Missing flag means print, so older menu and bills still send a kitchen ticket. */
export function needsKitchenPrint(item: {
  printKitchen?: boolean | null;
  kotSent?: boolean;
}) {
  return item.kotSent !== false && item.printKitchen !== false;
}
