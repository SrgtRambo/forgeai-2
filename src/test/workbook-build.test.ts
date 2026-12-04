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

describe("formatting runs deep", () => {
  async function readBook(bytes: Uint8Array) {
    const JSZip = (await import("jszip")).default;
    const z = await JSZip.loadAsync(bytes);
    const xml = async (p: string) => (await z.file(p)?.async("string")) ?? "";
    const strings = [...(await xml("xl/sharedStrings.xml")).matchAll(/<si><t xml:space="preserve">(.*?)<\/t><\/si>/g)].map((m) => m[1] ?? "");
    const sheetText = async (n: number) => {
      const s = await xml(`xl/worksheets/sheet${n}.xml`);
      return [...s.matchAll(/<c r="[A-Z]+\d+"[^>]*t="s"><v>(\d+)<\/v><\/c>/g)].map((m) => strings[Number(m[1])] ?? "").join("\n");
    };
    return { xml, sheetText };
  }
  /** xf index -> fill rgb ("" = no fill), from styles.xml */
  function fillsOf(stylesXml: string): string[] {
    const fillsBlock = stylesXml.match(/<fills count="\d+">([\s\S]*?)<\/fills>/)?.[1] ?? "";
    const fills = [...fillsBlock.matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map(
      (m) => m[1]?.match(/fgColor rgb="FF([0-9A-F]{6})"/)?.[1] ?? "",
    );
    const xfsBlock = stylesXml.match(/<cellXfs count="\d+">([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
    return [...xfsBlock.matchAll(/<xf[^>]* fillId="(\d+)"/g)].map((m) => fills[Number(m[1])] ?? "");
  }
  const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const cellStyle = (sheetXml: string, ref: string) => {
    const m = sheetXml.match(new RegExp(`<c r="${ref}" s="(\\d+)"`));
    return m ? Number(m[1]) : null;
  };
  const cellFormula = (sheetXml: string, ref: string) => {
    const m = sheetXml.match(new RegExp(`<c r="${ref}"[^>]*><f>([\\s\\S]*?)<\\/f>`));
    return m ? unesc(m[1]!) : null;
  };

  it("data tables stay formatted and calculating to row 500", async () => {
    const cases: [Brief, unknown, string, { sheet: number; input: string; calc: string; formula: string }[]][] = [
      // cafe custom: Weekly Stock G = On Hand x Unit Cost; Menu Margin E = (Price - Cost) / Price
      [cafe, cafeDraft, "custom", [
        { sheet: 2, input: "B", calc: "G", formula: 'IF(COUNTA(B{ROW},C{ROW},D{ROW},E{ROW},F{ROW})=0,"",IFERROR(D{ROW}*F{ROW},""))' },
        { sheet: 3, input: "B", calc: "E", formula: 'IF(COUNTA(B{ROW},C{ROW},D{ROW})=0,"",IFERROR((C{ROW}-D{ROW})/C{ROW},""))' },
      ]],
      // recipe: Ingredients K = Cost per Base Unit
      [PRODUCT_SAMPLES.spreadsheet, null, "auto", [
        { sheet: 2, input: "B", calc: "K", formula: 'IF(COUNTA(B{ROW},C{ROW},D{ROW},E{ROW},F{ROW},G{ROW},H{ROW})=0,"",IF(J{ROW}>0,G{ROW}/J{ROW},0))' },
      ]],
      // jobs: Jobs N = Total Cost
      [plumbing, null, "auto", [
        { sheet: 2, input: "B", calc: "N", formula: 'IF(COUNTA(B{ROW},C{ROW},D{ROW},E{ROW},F{ROW},G{ROW},H{ROW},I{ROW},J{ROW},K{ROW})=0,"",M{ROW}+N(I{ROW}))' },
      ]],
    ];
    for (const [b, p, mode, checks] of cases) {
      const { spec, problems } = buildSpec(b, p as never, mode as never, new Date("2026-03-10T12:00:00Z"));
      expect(problems).toEqual([]);
      const { bytes } = await buildWorkbook(spec!);
      const book = await readBook(bytes);
      const fills = fillsOf(await book.xml("xl/styles.xml"));
      const fillOf = (sheetXml: string, ref: string) => {
        const s = cellStyle(sheetXml, ref);
        return s === null ? null : fills[s];
      };
      for (const c of checks) {
        const sheetXml = await book.xml(`xl/worksheets/sheet${c.sheet}.xml`);
        for (const row of [100, 500]) {
          expect(fillOf(sheetXml, `${c.input}${row}`)).toBe("FFF9E1");
          expect(fillOf(sheetXml, `${c.calc}${row}`)).toBe("EEF1F5");
          expect(cellFormula(sheetXml, `${c.calc}${row}`)).toBe(c.formula.replaceAll("{ROW}", String(row)));
        }
        // the example rows got the same treatment
        expect(cellFormula(sheetXml, `${c.calc}5`)).toBe(c.formula.replaceAll("{ROW}", "5"));
      }
      // No structured [#This Row] refs in any worksheet cell formula: Google Sheets drops the
      // table object on import, so cells must be plain A1. (The table parts keep the structured
      // form for Excel's calculated columns.)
      const wb = await book.xml("xl/workbook.xml");
      const sheetCount = [...wb.matchAll(/<sheet name="/g)].length;
      for (let n = 1; n <= sheetCount; n++) {
        expect(await book.xml(`xl/worksheets/sheet${n}.xml`)).not.toContain("[[#This Row]");
      }
    }
  });

  it("Start Here green runs all the way down the page", async () => {
    const { spec, problems } = buildSpec(cafe, cafeDraft, "custom", new Date("2026-03-10T12:00:00Z"));
    expect(problems).toEqual([]);
    const { bytes } = await buildWorkbook(spec!);
    const book = await readBook(bytes);
    const fills = fillsOf(await book.xml("xl/styles.xml"));
    const sheet1 = await book.xml("xl/worksheets/sheet1.xml");
    const fillOf = (ref: string) => {
      const s = cellStyle(sheet1, ref);
      return s === null ? null : fills[s];
    };
    const rows = [...sheet1.matchAll(/<row r="(\d+)"/g)].map((m) => Number(m[1]));
    const last = Math.max(...rows);
    expect(last).toBeGreaterThan(20);
    // spine: column A green from the title band to the footer band
    for (const r of [3, 10, last]) expect(fillOf(`A${r}`)).toBe("1F5F4F");
    // footer band: the last row is green across the page
    for (const c of ["A", "B", "C", "D"]) expect(fillOf(`${c}${last}`)).toBe("1F5F4F");
    expect(await book.sheetText(1)).toContain("Made with Forge AI");
  });

  it("Settings lists stay formatted to the end of their dropdown ranges", async () => {
    const { spec } = buildSpec(PRODUCT_SAMPLES.spreadsheet, null, "auto", new Date("2026-03-10T12:00:00Z"));
    const { bytes } = await buildWorkbook(spec!);
    const book = await readBook(bytes);
    const fills = fillsOf(await book.xml("xl/styles.xml"));
    const settings = await book.xml("xl/worksheets/sheet8.xml");
    const fillOf = (ref: string) => {
      const s = cellStyle(settings, ref);
      return s === null ? null : fills[s];
    };
    // tblUnits options end at row 17; the yellow input cells run to row 40, where the dropdown range ends
    expect(fillOf("B30")).toBe("FFF9E1");
    expect(fillOf("B40")).toBe("FFF9E1");
    expect(fillOf("B41")).toBeNull();
  });

  it("cross-table formulas resolve to plain A1 ranges that cover the deep block", async () => {
    const { spec } = buildSpec(PRODUCT_SAMPLES.spreadsheet, null, "auto", new Date("2026-03-10T12:00:00Z"));
    const { bytes, sheets } = await buildWorkbook(spec!);
    const book = await readBook(bytes);
    // every sheet including the Dashboard: no structured refs left in any cell formula — Google
    // Sheets drops the table object on import and converts structured refs to the example rows
    // only, which would silently break every lookup / duplicate check / SUMIFS below them
    for (let i = 0; i < sheets.length; i++) {
      const xml = await book.xml(`xl/worksheets/sheet${i + 1}.xml`);
      expect(xml).not.toContain("[[#This Row]");
      expect(xml).not.toMatch(/tbl[A-Za-z0-9_]+\[[^\]]+\]/);
    }
    // the Dashboard aggregates the deep block too: totals over $5:$500, and the checks KPI counts
    // flagged rows with SUMPRODUCT (blank rows are neither OK nor flagged) — no ROWS() anywhere
    const dash = await book.xml(`xl/worksheets/sheet${sheets.indexOf("Dashboard") + 1}.xml`);
    expect(dash).not.toContain("ROWS(");
    expect(cellFormula(dash, "B6")).toBe(
      `SUMIFS('Monthly Sales'!$G$5:$G$500,'Monthly Sales'!$J$5:$J$500,DATE(YEAR(SelectedMonth),MONTH(SelectedMonth),1))`,
    );
    expect(cellFormula(dash, "H14")).toBe(`SUM('Stock'!$N$5:$N$500)`);
    expect(cellFormula(dash, "K14")).toBe(
      `SUMPRODUCT(('Menu'!$N$5:$N$500<>"OK")*('Menu'!$N$5:$N$500<>""))` +
        `+SUMPRODUCT(('Ingredients'!$L$5:$L$500<>"OK")*('Ingredients'!$L$5:$L$500<>""))` +
        `+SUMPRODUCT(('Recipes'!$J$5:$J$500<>"OK")*('Recipes'!$J$5:$J$500<>""))` +
        `+SUMPRODUCT(('Monthly Sales'!$K$5:$K$500<>"OK")*('Monthly Sales'!$K$5:$K$500<>""))`,
    );

    const ing = await book.xml("xl/worksheets/sheet2.xml");
    // unit lookup: the Settings list range, not the example rows
    expect(cellFormula(ing, "I100")).toBe(
      `IF(COUNTA(B100,C100,D100,E100,F100,G100,H100)=0,"",IFERROR(INDEX('Settings'!$C$9:$C$17,MATCH(F100,'Settings'!$B$9:$B$17,0)),""))`,
    );
    // duplicate check: the whole pre-formatted block, so a duplicate added at row 100 is caught
    expect(cellFormula(ing, "L100")).toContain("COUNTIF('Ingredients'!$B$5:$B$500,B100)");
    const menu = await book.xml("xl/worksheets/sheet3.xml");
    // batch cost sums recipe lines across the whole block, not just the 2 examples
    expect(cellFormula(menu, "G100")).toBe(
      `IF(COUNTA(B100,C100,D100,E100,F100)=0,"",SUMIFS('Recipes'!$I$5:$I$500,'Recipes'!$B$5:$B$500,B100))`,
    );

    const { spec: jobsSpec } = buildSpec(plumbing, null, "auto", new Date("2026-03-10T12:00:00Z"));
    const jobsBook = await readBook((await buildWorkbook(jobsSpec!)).bytes);
    const jobs = await jobsBook.xml("xl/worksheets/sheet2.xml");
    expect(jobs).not.toMatch(/tbl[A-Za-z0-9_]+\[[^\]]+\]/);
    expect(cellFormula(jobs, "M100")).toBe(
      `IF(COUNTA(B100,C100,D100,E100,F100,G100,H100,I100,J100,K100)=0,"",IFERROR(N(H100)*INDEX('Settings'!$C$9:$C$11,MATCH(E100,'Settings'!$B$9:$B$11,0)),0))`,
    );
    expect(cellFormula(jobs, "S100")).toContain("COUNTIF('Jobs'!$B$5:$B$500,B100)");
    expect(cellFormula(jobs, "S100")).toContain("MATCH(E100,'Settings'!$B$9:$B$11,0)");
    expect(cellFormula(jobs, "S100")).toContain("MATCH(F100,'Settings'!$E$9:$E$14,0)");
    // jobs Dashboard: checks KPI is SUMPRODUCT over the deep Check range, no ROWS()
    const jobsDash = await jobsBook.xml("xl/worksheets/sheet3.xml");
    expect(jobsDash).not.toContain("ROWS(");
    expect(jobsDash).not.toMatch(/tbl[A-Za-z0-9_]+\[[^\]]+\]/);
    expect(cellFormula(jobsDash, "B14")).toBe(
      `SUMPRODUCT(('Jobs'!$S$5:$S$500<>"OK")*('Jobs'!$S$5:$S$500<>""))`,
    );
    expect(cellFormula(jobsDash, "B6")).toBe(`COUNTIF('Jobs'!$L$5:$L$500,"Yes")`);
    expect(cellFormula(jobsDash, "K6")).toBe(`SUMIFS('Jobs'!$G$5:$G$500,'Jobs'!$L$5:$L$500,"Yes")`);
  });

  it("custom Dashboard counts rows with data and totals the deep block", async () => {
    const { spec, problems } = buildSpec(cafe, cafeDraft, "custom", new Date("2026-03-10T12:00:00Z"));
    expect(problems).toEqual([]);
    const { bytes, sheets } = await buildWorkbook(spec!);
    const book = await readBook(bytes);
    const dash = await book.xml(`xl/worksheets/sheet${sheets.indexOf("Dashboard") + 1}.xml`);
    expect(dash).not.toMatch(/tbl[A-Za-z0-9_]+\[[^\]]+\]/);
    expect(dash).not.toContain("COUNTA(");
    // records = rows with anything typed in them (any input column), not COUNTA of one column —
    // a calc column would count all 496 deep rows, and a partially filled row still counts
    expect(cellFormula(dash, "B6")).toBe(
      `SUMPRODUCT(--((('Weekly Stock'!$B$5:$B$500<>"")+('Weekly Stock'!$C$5:$C$500<>"")+('Weekly Stock'!$D$5:$D$500<>"")+('Weekly Stock'!$E$5:$E$500<>"")+('Weekly Stock'!$F$5:$F$500<>""))>0))`,
    );
    expect(cellFormula(dash, "H10")).toBe(`SUM('Weekly Stock'!$G$5:$G$500)`);
  });
});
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
