"use client";

import { useCallback, useEffect, useState } from "react";
import { formatCurrency, todayBusinessDate } from "@/lib/utils";
import { Trash2 } from "lucide-react";

type Payment = {
  id: string;
  paidOn: string;
  amount: number;
  note: string | null;
};

type StaffRow = {
  id: string;
  name: string;
  dailyAmount: number | null;
  note: string | null;
  paidToday: number;
  monthPaid: number;
  payments: Payment[];
};

export function SalaryPanel() {
  const today = todayBusinessDate();
  const [date, setDate] = useState(today);
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDaily, setNewDaily] = useState("");
  const [newNote, setNewNote] = useState("");
  const [payAmount, setPayAmount] = useState<Record<string, string>>({});
  const [payNote, setPayNote] = useState<Record<string, string>>({});
  const [openHistory, setOpenHistory] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/salary?date=${date}`);
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not load salary");
      return;
    }
    setStaff(data.staff || []);
    setMessage("");
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/salary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not save");
        return false;
      }
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1100px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Staff salary</h1>
          <p className="text-sm text-[var(--muted)]">
            Add each person, set a daily amount if they are paid every day, then fill the amount when you pay.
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
          placeholder="Staff name"
          className="h-12 rounded-xl border border-[var(--line)] px-3"
        />
        <input
          type="number"
          min={0}
          value={newDaily}
          onChange={(e) => setNewDaily(e.target.value)}
          placeholder="Daily ₹"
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
              action: "addStaff",
              name: newName,
              dailyAmount: newDaily === "" ? null : Number(newDaily),
              note: newNote,
            }).then((ok) => {
              if (!ok) return;
              setNewName("");
              setNewDaily("");
              setNewNote("");
            });
          }}
          className="touch-btn bg-[var(--brand)] px-5 text-white"
        >
          Add staff
        </button>
      </div>

      <div className="space-y-3">
        {staff.length === 0 ? (
          <div className="card-surface p-4 text-sm text-[var(--muted)]">
            No salary staff yet. Add the chef or anyone you pay.
          </div>
        ) : (
          staff.map((person) => {
            const amountValue =
              payAmount[person.id] ??
              (person.dailyAmount != null ? String(person.dailyAmount) : "");
            return (
              <div key={person.id} className="card-surface space-y-3 p-4">
                <div className="grid gap-2 md:grid-cols-[1fr_8rem_8rem]">
                  <input
                    key={`${person.id}-name-${person.name}`}
                    defaultValue={person.name}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name && name !== person.name) {
                        void post({ action: "updateStaff", id: person.id, name });
                      }
                    }}
                    className="h-12 rounded-xl border border-[var(--line)] px-3 font-semibold"
                  />
                  <input
                    type="number"
                    min={0}
                    key={`${person.id}-daily-${person.dailyAmount ?? ""}`}
                    defaultValue={person.dailyAmount ?? ""}
                    placeholder="Daily ₹"
                    onBlur={(e) => {
                      const raw = e.target.value.trim();
                      const next = raw === "" ? null : Number(raw);
                      if (next !== person.dailyAmount) {
                        void post({ action: "updateStaff", id: person.id, dailyAmount: next });
                      }
                    }}
                    className="h-12 rounded-xl border border-[var(--line)] px-3"
                  />
                  <div className="flex h-12 items-center justify-end text-sm text-[var(--muted)]">
                    This month {formatCurrency(person.monthPaid)}
                  </div>
                </div>

                <div className="grid gap-2 md:grid-cols-[8rem_1fr_auto_auto]">
                  <input
                    type="number"
                    min={0}
                    value={amountValue}
                    onChange={(e) =>
                      setPayAmount((prev) => ({ ...prev, [person.id]: e.target.value }))
                    }
                    placeholder="Amount paid"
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
                        staffId: person.id,
                        paidOn: date,
                        amount: Number(amountValue),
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
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Remove ${person.name} from the salary list? Past payments stay saved.`)) {
                        void post({ action: "removeStaff", id: person.id });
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
                    {openHistory === person.id ? "Hide payments" : "Show payments"}
                  </button>
                </div>

                {openHistory === person.id && (
                  <div className="space-y-1 text-sm">
                    {person.payments.length === 0 ? (
                      <div className="text-[var(--muted)]">No payments this month</div>
                    ) : (
                      person.payments.map((payment) => (
                        <div key={payment.id} className="flex items-center justify-between gap-2">
                          <span>
                            {payment.paidOn} · {formatCurrency(payment.amount)}
                            {payment.note ? ` · ${payment.note}` : ""}
                          </span>
                          <button
                            disabled={busy}
                            onClick={() => {
                              if (window.confirm("Delete this payment?")) {
                                void post({ action: "deletePayment", id: payment.id });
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
            );
          })
        )}
      </div>
    </div>
  );
}
