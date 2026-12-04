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

describe("Start Here is professional", () => {
  async function readBook(bytes: Uint8Array) {
    const JSZip = (await import("jszip")).default;
    const z = await JSZip.loadAsync(bytes);
    const xml = async (p: string) => (await z.file(p)?.async("string")) ?? "";
    const strings = [...(await xml("xl/sharedStrings.xml")).matchAll(/<si><t xml:space="preserve">(.*?)<\/t><\/si>/g)].map((m) => m[1] ?? "");
    const sheetText = async (n: number) => {
      const s = await xml(`xl/worksheets/sheet${n}.xml`);
      return [...s.matchAll(/<c r="[A-Z]+\d+"[^>]*t="s"><v>(\d+)<\/v><\/c>/g)].map((m) => strings[Number(m[1])] ?? "").join("\n");
    };
    return { xml, strings, sheetText };
  }
  it("links show the tab name, never a cell address, and Start Here reads like a finished workbook", async () => {
    const cases: [Brief, unknown, string, string[]][] = [
      [cafe, cafeDraft, "custom", ["Weekly Stock", "Menu Margin", "Monthly Sales", "Dashboard", "Settings"]],
      [PRODUCT_SAMPLES.spreadsheet, null, "auto", ["Ingredients", "Menu", "Recipes", "Stock", "Monthly Sales", "Dashboard", "Settings"]],
      [plumbing, null, "auto", ["Jobs", "Dashboard", "Settings"]],
    ];
    for (const [b, p, mode, tabs] of cases) {
      const { spec, problems } = buildSpec(b, p as never, mode as never, new Date("2026-03-10T12:00:00Z"));
      expect(problems).toEqual([]);
      const { bytes } = await buildWorkbook(spec!);
      const book = await readBook(bytes);
      const startXml = await book.xml("xl/worksheets/sheet1.xml");
      // the bug Jones screenshotted: hyperlink display text was the cell address ("C5")
      expect(startXml).not.toMatch(/display="[A-Z]+\d+"/);
      expect(startXml).not.toContain("display=");
      const start = await book.sheetText(1);
      expect(start).not.toMatch(/\b[A-Z]{1,3}\d+\b/);
      expect(start).not.toMatch(/from your draft|Three steps, then it is yours/i);
      expect(start).toContain("What's inside");
      for (const t of tabs) {
        expect(start).toContain(`Open ${t} →`);
        expect(startXml).toContain(`location="'${t}'!A1"`);
      }
      // every tab is a real tab in the file, in order
      const wb = await book.xml("xl/workbook.xml");
      const tabNames = [...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
      expect(tabNames).toEqual(["Start Here", ...tabs]);
      expect(wb).toContain("_xlnm.Print_Titles");
    }
  });
  it("protects formula cells and leaves input cells editable", async () => {
    const { spec } = buildSpec(PRODUCT_SAMPLES.spreadsheet, null, "auto", new Date("2026-03-10T12:00:00Z"));
    const { bytes } = await buildWorkbook(spec!);
    const book = await readBook(bytes);
    const styles = await book.xml("xl/styles.xml");
    expect(styles).toContain('<protection locked="0"/>');
    for (let n = 2; n <= 8; n++) {
      const s = await book.xml(`xl/worksheets/sheet${n}.xml`);
      expect(s).toContain("<sheetProtection");
    }
    const start = await book.xml("xl/worksheets/sheet1.xml");
    expect(start).not.toContain("<sheetProtection");
  });
});

describe("usable workbooks", () => {
  it("custom mode with the café draft is a custom workbook of the draft's tabs, never jobs", async () => {
});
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
