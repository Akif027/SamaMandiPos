import { BILL_COUNTERS, type BillCounter } from "./lib/printerSettings";

/** Choose which counter's printer this phone's bills come out of. */
export function BillCounterPicker({
  value,
  onChange,
}: {
  value: BillCounter | "";
  onChange: (counter: BillCounter) => void;
}) {
  return (
    <section className="printer-card">
      <h3>Which counter is this phone for?</h3>
      <div className="mode-row two" role="radiogroup" aria-label="Counter for this phone">
        {BILL_COUNTERS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={value === c.id}
            className={value === c.id ? "on" : ""}
            onClick={() => onChange(c.id)}
          >
            {c.name}
          </button>
        ))}
      </div>
      <p className="hint">
        Every bill settled on this phone prints at this counter, whichever table it is for.
        Kitchen tickets go to the Sama Mandi kitchen.
        {!value && " You can change this later in Printers."}
      </p>
    </section>
  );
}
