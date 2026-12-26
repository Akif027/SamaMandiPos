"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";

type Note = { id: string; text: string; updatedAt: string };

export function NotesPanel() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/notes");
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Could not load notes");
      return;
    }
    setNotes(data.notes || []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(action: string, body: Record<string, string>) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...body }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "Could not save the note");
        return false;
      }
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[900px] space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Notes</h1>
        <p className="text-sm text-[var(--muted)]">
          Keep reminders here. Notes stay saved on this PC.
        </p>
      </div>

      {message && (
        <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">{message}</div>
      )}

      <div className="card-surface space-y-3 p-4">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Write a note"
          rows={3}
          className="w-full rounded-xl border border-[var(--line)] px-3 py-2"
        />
        <button
          disabled={busy}
          onClick={() => {
            void save("add", { text: draft }).then((ok) => {
              if (ok) setDraft("");
            });
          }}
          className="touch-btn bg-[var(--brand)] px-5 text-white"
        >
          Add note
        </button>
      </div>

      <div className="space-y-3">
        {notes.length === 0 ? (
          <div className="card-surface p-4 text-sm text-[var(--muted)]">No notes yet</div>
        ) : (
          notes.map((note) => {
            const text = editing[note.id] ?? note.text;
            return (
              <div key={note.id} className="card-surface space-y-2 p-4">
                <textarea
                  value={text}
                  onChange={(e) =>
                    setEditing((prev) => ({ ...prev, [note.id]: e.target.value }))
                  }
                  rows={3}
                  className="w-full rounded-xl border border-[var(--line)] px-3 py-2"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[var(--muted)]">
                    {new Date(note.updatedAt).toLocaleString("en-IN")}
                  </span>
                  <div className="flex gap-2">
                    <button
                      disabled={busy || text.trim() === note.text}
                      onClick={() => void save("update", { id: note.id, text })}
                      className="touch-btn border border-[var(--line)] bg-white px-4 text-sm"
                    >
                      Save
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm("Delete this note?")) {
                          void save("delete", { id: note.id });
                        }
                      }}
                      className="touch-btn flex items-center gap-1 bg-red-50 px-3 text-sm text-[var(--danger)]"
                    >
                      <Trash2 size={14} />
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
