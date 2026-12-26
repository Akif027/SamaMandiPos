"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Delete, Phone } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { isFirebaseConfigured } from "@/lib/firebase/client";

export default function LoginPage() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const cloudReady = isFirebaseConfigured();

  function press(digit: string) {
    if (pin.length >= 6) return;
    setPin((p) => p + digit);
    setError("");
  }

  async function submit(nextPin?: string) {
    const value = nextPin ?? pin;
    if (!phone.trim()) {
      setError("Enter your phone number");
      return;
    }
    if (value.length < 4) {
      setError("Enter 4-digit PIN");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), pin: value }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Login failed");
        setPin("");
        return;
      }
      router.replace("/pos");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (pin.length === 4 && phone.trim()) void submit(pin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "OK"];

  return (
    <div className="relative flex min-h-full items-center justify-center bg-[linear-gradient(160deg,#ecf7f4_0%,#f7f3ea_55%,#fff_100%)] p-4">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="card-surface w-full max-w-md overflow-hidden shadow-sm">
        <div className="border-b border-[var(--line)] bg-white px-6 py-5 text-center">
          <h1>
            <BrandLogo className="mx-auto w-60" />
          </h1>
          <p className="mt-2 text-sm text-[var(--muted)]">Sign in with phone + PIN</p>
          <p className="mt-2 inline-flex rounded-full bg-[#e8f3f1] px-3 py-1 text-xs font-semibold text-[var(--brand-dark)]">
            {cloudReady ? "Cloud sync ready" : "Local + optional Firebase sync"}
          </p>
        </div>

        <div className="space-y-5 p-6">
          <div>
            <label className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--muted)]">
              <Phone size={14} />
              Phone number
            </label>
            <input
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setError("");
              }}
              placeholder="10-digit mobile / +91..."
              inputMode="tel"
              className="h-12 w-full rounded-xl border border-[var(--line)] px-3 text-base outline-none focus:border-[var(--brand)]"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold text-[var(--muted)]">
              Staff PIN
            </label>
            <div className="flex justify-center gap-3 py-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className={`h-4 w-4 rounded-full border-2 ${
                    pin.length > i
                      ? "border-[var(--brand)] bg-[var(--brand)]"
                      : "border-[var(--line)]"
                  }`}
                />
              ))}
            </div>
          </div>

          {error ? (
            <div className="rounded-xl bg-red-50 px-3 py-2 text-center text-sm text-[var(--danger)]">
              {error}
            </div>
          ) : (
            <div className="text-center text-xs text-[var(--muted)]">
              Owner adds staff phone + role + PIN in Settings
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            {keys.map((k) => (
              <button
                key={k}
                type="button"
                disabled={loading}
                onClick={() => {
                  if (k === "C") {
                    setPin("");
                    setError("");
                  } else if (k === "OK") {
                    void submit();
                  } else {
                    press(k);
                  }
                }}
                className={`touch-btn text-xl ${
                  k === "OK"
                    ? "bg-[var(--brand)] text-white"
                    : k === "C"
                      ? "bg-[#f3f4f6] text-[var(--danger)]"
                      : "bg-[#f8faf9]"
                }`}
              >
                {k === "C" ? <Delete className="mx-auto" size={22} /> : k}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
