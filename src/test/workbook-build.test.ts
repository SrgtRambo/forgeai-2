import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { buildSpec, detectArchetype, type Brief } from "@/lib/workbook/workbook-spec";
import { buildWorkbook } from "@/lib/workbook/workbook-build";
import { PRODUCT_SAMPLES } from "@/lib/product-samples";

const plumbing: Brief = { name: "Summit Plumbing Job Tracker", description: "Track customer jobs for a five-person plumbing company: quote, schedule a technician, parts and invoice. Jobs get missed.", audience: "Office manager", goals: "See overdue jobs and profit per technician", constraints: "" };
const library: Brief = { name: "Maple Library Loans", description: "Track books, members and loans for a tiny community library, including due dates and fines.", audience: "", goals: "", constraints: "" };
const aiDraft = { title: "Library workbook", summary: "Books and loans", instructions: ["Add books", "Add members", "Record loans", "Review overdue"], sheets: [
  { name: "Read Me", columns: [{ header: "Step" }, { header: "Text" }] },
  { name: "Books", purpose: "Catalogue", columns: [{ header: "Title", type: "text" }, { header: "Genre", type: "category" }, { header: "Replacement Cost", type: "currency" }, { header: "Copies", type: "number" }], sampleRows: [
    { Title: "=HYPERLINK(\"http://evil\",\"x\")", Genre: "Fiction", "Replacement Cost": 12.5, Copies: 3 }, { Title: "Atlas", Genre: "Reference", "Replacement Cost": "$30", Copies: 1 }, { Title: "Poems", Genre: "Fiction", "Replacement Cost": 9, Copies: 2 } ] },
  { name: "Loans", columns: [{ header: "Book" }, { header: "Member" }, { header: "Due Date", type: "date" }], sampleRows: [{ Book: "Atlas", Member: "A. Lee", "Due Date": "2026-03-01" }] },
], validations: [{ sheet: "Books", range: "B2:B100", rule: "list:Fiction,Reference,Kids" }] };

describe("workbook builder", () => {
  it("detects archetypes", () => {
    expect(detectArchetype(PRODUCT_SAMPLES.spreadsheet).archetype).toBe("recipe");
    expect(detectArchetype(plumbing).archetype).toBe("jobs");
    expect(detectArchetype(library).archetype).toBe("custom");
  });
  it("writes the files", async () => {
    mkdirSync("/tmp/wb", { recursive: true });
    const out: [string, Brief, unknown][] = [["cafe", PRODUCT_SAMPLES.spreadsheet, null], ["jobs", plumbing, null], ["custom", library, aiDraft]];
    for (const [n, b, p] of out) {
      const { spec, problems } = buildSpec(b, p as never, "auto", new Date("2026-03-10T12:00:00Z"));
      expect(problems).toEqual([]);
      const { bytes } = await buildWorkbook(spec!);
      writeFileSync(`/tmp/wb/${n}.xlsx`, bytes);
    }
  });
  it("refuses custom without a draft", () => {
    expect(buildSpec(library, null, "auto").problems[0]!.message).toMatch(/Generate first/);
  });
});

const cafe: Brief = { name: "Harbor Street café", description: "Weekly stock counts, menu item margins from recipe costs, and monthly sales with a month dashboard for our café.", audience: "Owner", goals: "Know reorders and margins", constraints: "" };
const cafeDraft = { title: "Harbor Street café workbook", summary: "Stock, margins, sales", instructions: ["a", "b", "c", "d"], sheets: [
  { name: "Instructions", columns: [{ header: "Step" }, { header: "Text" }] },
  { name: "Weekly Stock", purpose: "Count stock each week", columns: [{ header: "Item", type: "text" }, { header: "Category", type: "list" }, { header: "On Hand", type: "number" }, { header: "Reorder Level", type: "number" }, { header: "Unit Cost", type: "currency" }, { header: "Stock Value", type: "currency" }],
    sampleRows: [{ Item: "Espresso beans", Category: "Coffee", "On Hand": 4, "Reorder Level": 3, "Unit Cost": 24 }, { Item: "Milk", Category: "Dairy", "On Hand": 10, "Reorder Level": 12, "Unit Cost": 1.4 }, { Item: "Cups", Category: "Packaging", "On Hand": 500, "Reorder Level": 300, "Unit Cost": 0.08 }],
    formulas: [{ cell: "F2", formula: "=C2*E2" }, { cell: "F10", formula: "=SUM(F2:F9)" }] },
  { name: "Menu Margin", columns: [{ header: "Menu Item" }, { header: "Price", type: "currency" }, { header: "Ingredient Cost", type: "currency" }, { header: "Margin %", type: "percent" }],
    sampleRows: [{ "Menu Item": "Latte", Price: 5, "Ingredient Cost": 1.2 }], formulas: [{ cell: "D2", formula: "=(B2-C2)/B2" }] },
  { name: "Monthly Sales", columns: [{ header: "Month", type: "date" }, { header: "Revenue", type: "currency" }, { header: "Cost of Goods", type: "currency" }],
    sampleRows: [{ Month: "2026-11-01", Revenue: 18000, "Cost of Goods": 5400 }, { Month: "2026-12-01", Revenue: 19500, "Cost of Goods": 5600 }] },
  { name: "Dashboard", columns: [{ header: "Metric" }, { header: "Value" }] },
], validations: [{ sheet: "Weekly Stock", range: "B2:B100", rule: "list:Coffee,Dairy,Packaging,Bakery" }] };

describe("usable workbooks", () => {
  it("custom mode with the café draft is a custom workbook of the draft's tabs, never jobs", async () => {
    const { spec, problems } = buildSpec(cafe, cafeDraft, "custom");
    expect(problems).toEqual([]);
    expect(spec!.archetype).toBe("custom");
    const { bytes, sheets } = await buildWorkbook(spec!);
    expect(sheets).toEqual(["Start Here", "Weekly Stock", "Menu Margin", "Monthly Sales", "Dashboard", "Settings"]);
    expect(spec!.custom!.every((t) => t.rows.length === 2)).toBe(true);
    const ws = spec!.custom![0]!.columns.find((c) => c.header === "Stock Value")!;
    expect(ws.calc).toBe("[[2]]*[[4]]");
    expect(spec!.custom![1]!.columns.find((c) => c.header === "Margin %")!.calc).toBe("([[1]]-[[2]])/[[1]]");
    writeFileSync("/tmp/wb/cafe-custom.xlsx", bytes);
  });
  it("auto never turns a café brief into jobs, and each recipe input table has exactly two example rows", async () => {
    expect(detectArchetype({ ...cafe, description: cafe.description + " Schedule staff tasks, supplier quotes and invoices." }).archetype).toBe("recipe");
    const { spec } = buildSpec(PRODUCT_SAMPLES.spreadsheet, null, "auto", new Date("2026-12-03T12:00:00Z"));
    const { bytes, sheets } = await buildWorkbook(spec!);
    expect(sheets).toEqual(["Start Here", "Ingredients", "Menu", "Recipes", "Stock", "Monthly Sales", "Dashboard", "Settings"]);
    const JSZip = (await import("jszip")).default;
    const z = await JSZip.loadAsync(bytes);
    for (let i = 1; i <= 5; i++) {
      const t = await z.file(`xl/tables/table${i}.xml`)?.async("string");
      expect(t).toMatch(/ref="B4:[A-Z]+6"/);
    }
    writeFileSync("/tmp/wb/cafe.xlsx", bytes);
  });
  it("rejects unsafe draft formulas", async () => {
    const { rowFormula } = await import("@/lib/workbook/workbook-spec");
    expect(rowFormula('=HYPERLINK("x")', 2, 3, 5)).toBeNull();
    expect(rowFormula("=SUM(A2:A9)", 2, 3, 5)).toBeNull();
    expect(rowFormula("=Sheet2!A2*2", 2, 3, 5)).toBeNull();
    expect(rowFormula("=A3*2", 2, 3, 5)).toBeNull();
    expect(rowFormula("=ROUND(A2*B2,2)", 2, 3, 5)).toBe("ROUND([[0]]*[[1]],2)");
  });
});
