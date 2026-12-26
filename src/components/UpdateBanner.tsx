"use client";

import { useEffect, useState } from "react";

type UpdateStatus = {
  state: string;
  version: string;
  availableVersion: string;
  message: string;
};

type UpdateBridge = {
  getUpdateStatus?: () => Promise<UpdateStatus>;
  installUpdate?: () => Promise<{ ok: boolean }>;
  onUpdateStatus?: (handler: (status: UpdateStatus) => void) => () => void;
};

function bridge(): UpdateBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { samaDesktop?: UpdateBridge }).samaDesktop;
}

export function UpdateBanner() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    const desktop = bridge();
    if (!desktop?.getUpdateStatus) return;
    void desktop.getUpdateStatus().then(setStatus).catch(() => undefined);
    return desktop.onUpdateStatus?.(setStatus);
  }, []);

  if (!status || (status.state !== "ready" && status.state !== "downloading")) return null;

  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[#e8f3f1] px-4 py-2 text-sm">
      <span>{status.message}</span>
      {status.state === "ready" && (
        <button
          className="touch-btn bg-[var(--brand)] px-3 text-white"
          onClick={() => void bridge()?.installUpdate?.()}
        >
          Restart and update
        </button>
      )}
    </div>
  );
}
