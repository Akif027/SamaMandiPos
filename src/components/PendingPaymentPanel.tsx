"use client";

import { useCallback, useEffect, useState } from "react";
import { formatCurrency, todayBusinessDate } from "@/lib/utils";
import { Trash2 } from "lucide-react";

type Entry = {
  id: string;
  kind: string;
  paidOn: string;
  amount: number;
  note: string | null;
};

type PersonRow = {
  id: string;
  name: string;
  note: string | null;
  balance: number;
  paidToday: number;
  entries: Entry[];
};

export function PendingPaymentPanel() {
  const today = todayBusinessDate();
  const [locked, setLocked] = useState(true);
  const [pin, setPin] = useState("");
  const [date, setDate] = useState(today);
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDebt, setNewDebt] = useState("");
  const [newNote, setNewNote] = useState("");
  const [payAmount, setPayAmount] = useState<Record<string, string>>({});
  const [payNote, setPayNote] = useState<Record<string, string>>({});
  const [debtAmount, setDebtAmount] = useState<Record<string, string>>({});
  const [openHistory, setOpenHistory] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/pending-payment?date=${date}`);
    const data = await res.json();
    if (res.status === 401 && data.locked) {
      setLocked(true);
      setPeople([]);
      return;
    }
    if (!res.ok) {
      setMessage(data.error || "Could not load pending payment");
      return;
    }
    setLocked(false);
    setPeople(data.people || []);
    setMessage("");
  }, [date]);

  // Lock on every visit and when leaving, so the PIN is asked each time
  useEffect(() => {
    const lock = () =>
      fetch("/api/pending-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lock" }),
        keepalive: true,
      }).catch(() => undefined);
    void lock();
    return () => {
      void lock();
    };
  }, []);

  useEffect(() => {
    if (!locked) void load();
  }, [load, locked]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/pending-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.status === 401 && data.locked) {
        setLocked(true);
        setMessage(data.error || "Enter the PIN");
        return false;
      }
      if (!res.ok) {
        setMessage(data.error || "Could not save");
        return false;
      }
      if (body.action !== "unlock") await load();
      return true;
    } finally {
      setBusy(false);
    }
  }

  if (locked) {
    return (
      <div className="mx-auto max-w-md space-y-4">
        <div>
          <h1 className="text-2xl font-bold">Pending Payment</h1>
          <p className="text-sm text-[var(--muted)]">Enter the pending payment PIN to open this list.</p>
        </div>
        {message && (
          <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">{message}</div>
        )}
        <form
          className="card-surface space-y-3 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void post({ action: "unlock", pin }).then((ok) => {
              if (!ok) return;
              setPin("");
              setMessage("");
              setLocked(false);
            });
          }}
        >
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="PIN"
            className="h-12 w-full rounded-xl border border-[var(--line)] px-3"
          />
          <button disabled={busy || !pin.trim()} className="touch-btn w-full bg-[var(--brand)] px-4 text-white">
            Open
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1100px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Pending Payment</h1>
          <p className="text-sm text-[var(--muted)]">
            Write the person and how much they owe. When they pay, enter the amount and the balance comes down.
          </p>
        </div>
        <input
          type="date"
          value={date}
          max={today}
          onChange={(e) => {
            if (e.target.value) setDate(e.target.value);
          }}
          className="h-12 rounded-xl border border-[var(--line)] bg-white px-3"
        />
      </div>

      {message && (
        <div className="rounded-xl bg-[#e8f3f1] px-3 py-2 text-sm text-[var(--brand-dark)]">{message}</div>
      )}

      <div className="card-surface grid gap-2 p-4 md:grid-cols-[1fr_8rem_1fr_auto]">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Person name"
          className="h-12 rounded-xl border border-[var(--line)] px-3"
        />
        <input
          type="number"
          min={0}
          value={newDebt}
          onChange={(e) => setNewDebt(e.target.value)}
          placeholder="Total debt ₹"
          className="h-12 rounded-xl border border-[var(--line)] px-3"
        />
        <input
          value={newNote}
          onChange={(e) => setNewNote(e.target.value)}
          placeholder="Note (optional)"
          className="h-12 rounded-xl border border-[var(--line)] px-3"
        />
        <button
          disabled={busy}
          onClick={() => {
            void post({
              action: "addPerson",
              name: newName,
              totalDebt: Number(newDebt),
              paidOn: date,
              note: newNote,
            }).then((ok) => {
              if (!ok) return;
              setNewName("");
              setNewDebt("");
              setNewNote("");
            });
          }}
          className="touch-btn bg-[var(--brand)] px-5 text-white"
        >
          Add person
        </button>
      </div>

      <div className="space-y-3">
        {people.length === 0 ? (
          <div className="card-surface p-4 text-sm text-[var(--muted)]">
            No pending payments yet. Add the person and the amount they owe.
          </div>
        ) : (
          people.map((person) => (
            <div key={person.id} className="card-surface space-y-3 p-4">
              <div className="grid gap-2 md:grid-cols-[1fr_10rem]">
                <input
                  key={`${person.id}-name-${person.name}`}
                  defaultValue={person.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name && name !== person.name) {
                      void post({ action: "updatePerson", id: person.id, name });
                    }
                  }}
                  className="h-12 rounded-xl border border-[var(--line)] px-3 font-semibold"
                />
                <div className="flex h-12 items-center justify-end font-semibold">
                  Owes {formatCurrency(person.balance)}
                </div>
              </div>

              <div className="grid gap-2 md:grid-cols-[8rem_1fr_auto]">
                <input
                  type="number"
                  min={0}
                  value={payAmount[person.id] ?? ""}
                  onChange={(e) =>
                    setPayAmount((prev) => ({ ...prev, [person.id]: e.target.value }))
                  }
                  placeholder="Paid ₹"
                  className="h-12 rounded-xl border border-[var(--line)] px-3"
                />
                <input
                  value={payNote[person.id] ?? ""}
                  onChange={(e) =>
                    setPayNote((prev) => ({ ...prev, [person.id]: e.target.value }))
                  }
                  placeholder="Note for this payment"
                  className="h-12 rounded-xl border border-[var(--line)] px-3"
                />
                <button
                  disabled={busy}
                  onClick={() => {
                    void post({
                      action: "addPayment",
                      personId: person.id,
                      paidOn: date,
                      amount: Number(payAmount[person.id]),
                      note: payNote[person.id] || "",
                    }).then((ok) => {
                      if (!ok) return;
                      setPayAmount((prev) => ({ ...prev, [person.id]: "" }));
                      setPayNote((prev) => ({ ...prev, [person.id]: "" }));
                    });
                  }}
                  className="touch-btn bg-[var(--brand)] px-4 text-white"
                >
                  Paid
                </button>
              </div>

              <div className="grid gap-2 md:grid-cols-[8rem_1fr_auto_auto]">
                <input
                  type="number"
                  min={0}
                  value={debtAmount[person.id] ?? ""}
                  onChange={(e) =>
                    setDebtAmount((prev) => ({ ...prev, [person.id]: e.target.value }))
                  }
                  placeholder="Add debt ₹"
                  className="h-12 rounded-xl border border-[var(--line)] px-3"
                />
                <div className="flex h-12 items-center text-sm text-[var(--muted)]">
                  Use this if they take more on credit
                </div>
                <button
                  disabled={busy}
                  onClick={() => {
                    void post({
                      action: "addDebt",
                      personId: person.id,
                      paidOn: date,
                      amount: Number(debtAmount[person.id]),
                    }).then((ok) => {
                      if (!ok) return;
                      setDebtAmount((prev) => ({ ...prev, [person.id]: "" }));
                    });
                  }}
                  className="touch-btn border border-[var(--line)] bg-white px-4"
                >
                  Add debt
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Remove ${person.name} from pending payment? Past entries stay saved.`)) {
                      void post({ action: "removePerson", id: person.id });
                    }
                  }}
                  className="touch-btn flex items-center gap-1 bg-red-50 px-3 text-sm text-[var(--danger)]"
                >
                  <Trash2 size={14} />
                  Remove
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {person.paidToday > 0
                    ? `Paid on this date: ${formatCurrency(person.paidToday)}`
                    : "Not paid on this date"}
                  {person.note ? ` · ${person.note}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => setOpenHistory(openHistory === person.id ? "" : person.id)}
                  className="text-[var(--brand)]"
                >
                  {openHistory === person.id ? "Hide history" : "Show history"}
                </button>
              </div>

              {openHistory === person.id && (
                <div className="space-y-1 text-sm">
                  {person.entries.length === 0 ? (
                    <div className="text-[var(--muted)]">No entries this month</div>
                  ) : (
                    person.entries.map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between gap-2">
                        <span>
                          {entry.paidOn} · {entry.kind === "PAID" ? "Paid" : "Debt"}{" "}
                          {formatCurrency(entry.amount)}
                          {entry.note ? ` · ${entry.note}` : ""}
                        </span>
                        <button
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm("Delete this entry?")) {
                              void post({ action: "deleteEntry", id: entry.id });
                            }
                          }}
                          className="text-[var(--danger)]"
                        >
                          Delete
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
