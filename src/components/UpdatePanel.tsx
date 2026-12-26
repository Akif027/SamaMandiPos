"use client";

import { useEffect, useState } from "react";

type UpdateStatus = {
  state: string;
  version: string;
  availableVersion: string;
  message: string;
};

type UpdateBridge = {
  isDesktop?: boolean;
  getUpdateStatus?: () => Promise<UpdateStatus>;
  checkForUpdates?: () => Promise<UpdateStatus>;
  installUpdate?: () => Promise<{ ok: boolean; error?: string }>;
  onUpdateStatus?: (handler: (status: UpdateStatus) => void) => () => void;
};

function bridge(): UpdateBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { samaDesktop?: UpdateBridge }).samaDesktop;
}

export function UpdatePanel() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = bridge();

  useEffect(() => {
    const api = bridge();
    if (!api?.getUpdateStatus) return;
    void api.getUpdateStatus().then(setStatus).catch(() => undefined);
    return api.onUpdateStatus?.(setStatus);
  }, []);

  if (!desktop?.isDesktop) return null;

  return (
    <div className="card-surface space-y-3 p-4">
      <div>
        <h2 className="font-bold">App updates</h2>
        <p className="text-sm text-[var(--muted)]">
          This PC checks for a new version when the app opens. Bills and settings stay saved.
        </p>
      </div>
      <div className="text-sm">
        Version {status?.version || "…"}
        {status?.message ? ` · ${status.message}` : ""}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy}
          className="touch-btn border border-[var(--line)] bg-white px-4"
          onClick={() => {
            setBusy(true);
            void bridge()
              ?.checkForUpdates?.()
              .then((next) => next && setStatus(next))
              .finally(() => setBusy(false));
          }}
        >
          Check for updates
        </button>
        {status?.state === "ready" && (
          <button
            className="touch-btn bg-[var(--brand)] px-4 text-white"
            onClick={() => void bridge()?.installUpdate?.()}
          >
            Restart and update
          </button>
        )}
      </div>
    </div>
  );
}
