"use client";

import { useState } from "react";
import { ReportsPanel } from "@/components/ReportsPanel";
import { StockReport } from "@/components/StockReport";
import { IncomeReport } from "@/components/IncomeReport";
import { Segmented } from "@/components/ReportCharts";

type Tab = "day" | "income" | "stock";

export function ReportsTabs({
  canViewStock,
  ...props
}: {
  userName: string;
  canDeleteBills: boolean;
  canCloseDay: boolean;
  canViewStock: boolean;
}) {
  const [tab, setTab] = useState<Tab>("day");
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "day", label: "Day-end" },
    { id: "income", label: "Income" },
    ...(canViewStock ? [{ id: "stock" as const, label: "Stock" }] : []),
  ];

  return (
    <div className="mx-auto max-w-[1100px] space-y-4">
      <Segmented options={tabs} value={tab} onChange={setTab} />
      {tab === "day" && <ReportsPanel {...props} />}
      {tab === "income" && (
        <>
          <h1 className="text-2xl font-bold">Income report</h1>
          <IncomeReport />
        </>
      )}
      {tab === "stock" && (
        <>
          <h1 className="text-2xl font-bold">Stock report</h1>
          <StockReport />
        </>
      )}
    </div>
  );
}
