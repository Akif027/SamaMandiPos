"use client";

import { useLayoutEffect, useState } from "react";

const KEY = "sama_theme";

export function applyTheme(theme: "light" | "dark") {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(KEY, theme);
}

function readTheme(): "light" | "dark" {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useLayoutEffect(() => {
    const stored = localStorage.getItem(KEY);
    const next = stored === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }, []);

  return (
    <button
      type="button"
      className={`touch-btn border border-[var(--line)] bg-[var(--surface)] px-3 text-sm ${className}`}
      onClick={() => {
        const next = readTheme() === "dark" ? "light" : "dark";
        applyTheme(next);
        setTheme(next);
      }}
    >
      {theme === "dark" ? "Light mode" : "Dark mode"}
    </button>
  );
}
