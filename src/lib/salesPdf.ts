import type { SourceSales } from "./dayReport";
import { OWN_SOURCE_ID } from "./sources";

// The PDF's built-in fonts have no ₹ sign, so amounts are plain numbers and the
// column headings say Rs.
function amount(value: number) {
  return Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function clock(value?: string | null) {
  if (!value) return "-";
  return new Date(value)
    .toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
    .replace(/\s/g, " ");
}

function totalRows(sales: SourceSales): Array<[string, string]> {
  const own = sales.id === OWN_SOURCE_ID;
  const rows: Array<[string, string]> = [["Item sales", amount(sales.itemSales)]];
  if (sales.discount) rows.push(["Discount share", `-${amount(sales.discount)}`]);
  if (own && sales.packaging) rows.push(["Packaging", amount(sales.packaging)]);
  if (own && sales.tax) rows.push(["GST added", amount(sales.tax)]);
  rows.push(["TOTAL (Rs)", amount(own ? sales.total : sales.net)]);
  return rows;
}

/** One section per outlet, each starting on its own page. */
export async function buildSalesPdf(
  outlets: SourceSales[],
  businessDate: string
) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 14;
  const date = businessDate.split("-").reverse().join("-");
  const generated = `Generated ${new Date().toLocaleDateString("en-GB")} ${clock(
    new Date().toISOString()
  )}`;

  outlets.forEach((sales, index) => {
    if (index) doc.addPage();

    doc.setTextColor(20).setFont("helvetica", "bold").setFontSize(18);
    doc.text(sales.name, margin, 18);
    doc.setFont("helvetica", "normal").setFontSize(11);
    doc.text("Sales report", margin, 25);
    doc.text(`Date: ${date}`, width - margin, 18, { align: "right" });
    doc.text(`Items sold: ${sales.qty}`, width - margin, 25, { align: "right" });

    const rows = totalRows(sales);
    autoTable(doc, {
      startY: 31,
      margin: { left: margin, right: margin, bottom: 16 },
      theme: "grid",
      head: [["Time", "Bill", "Table", "Item", "Qty", "Price (Rs)", "Total (Rs)"]],
      body: sales.lines.length
        ? sales.lines.map((l) => [
            clock(l.time),
            l.orderNumber ? `#${l.orderNumber}` : "-",
            l.table,
            l.name,
            String(l.qty),
            amount(l.price),
            amount(l.amount),
          ])
        : [[{ content: "No items sold", colSpan: 7, styles: { halign: "center" } }]],
      foot: rows.map(([label, value], i) => {
        const fontSize = i === rows.length - 1 ? 11 : 9;
        return [
          { content: label, colSpan: 6, styles: { halign: "right", fontSize } },
          { content: value, styles: { halign: "right", fontSize } },
        ];
      }),
      showFoot: "lastPage",
      rowPageBreak: "avoid",
      styles: { fontSize: 9, cellPadding: 2, lineColor: 210, textColor: 20 },
      headStyles: { fillColor: [15, 118, 110], textColor: 255 },
      footStyles: { fillColor: [232, 243, 241], textColor: 20 },
      columnStyles: {
        0: { cellWidth: 20 },
        1: { cellWidth: 16 },
        2: { cellWidth: 24 },
        4: { cellWidth: 12, halign: "right" },
        5: { cellWidth: 25, halign: "right" },
        6: { cellWidth: 28, halign: "right" },
      },
      didParseCell: ({ section, column, cell }) => {
        if (section === "head" && column.index >= 4) cell.styles.halign = "right";
      },
    });
  });

  const pages = doc.getNumberOfPages();
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(110);
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.text(generated, margin, height - 8);
    doc.text(`Page ${page} of ${pages}`, width - margin, height - 8, {
      align: "right",
    });
  }
  return doc;
}

export async function downloadSalesPdf(
  outlets: SourceSales[],
  businessDate: string
) {
  const doc = await buildSalesPdf(outlets, businessDate);
  const name =
    outlets.length === 1 ? outlets[0].name.replace(/\s+/g, "-") : "All-outlets";
  doc.save(`${name}-sales-${businessDate}.pdf`);
}
