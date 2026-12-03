import { SheetModel, writeXlsx, ref, quoteSheet, type StyleDef, type ChartDef } from "./xlsx-writer";
import { ARCHETYPE_LABEL, validateSpec, type CustomTable, type WorkbookSpec } from "./workbook-spec";

// ---------- shared look
const INK = "1F2937";
const GREEN = "1F5F4F";
const SLATE = "475569";
const MONEY = '"$"#,##0.00';
const MONEY0 = '"$"#,##0';
const UNITCOST = '"$"#,##0.0000';
const PCT = "0.0%";
const INT = "#,##0";
const DEC = "#,##0.00";
const DATE = "yyyy-mm-dd";

const S = {
  title: { bold: true, size: 20, color: "FFFFFF", fill: GREEN, indent: 1 } as StyleDef,
  subtitle: { size: 11, color: "E6F2EE", fill: GREEN, indent: 1 } as StyleDef,
  notice: { bold: true, size: 10, color: "7A4B00", fill: "FFF3D6", indent: 1 } as StyleDef,
  h2: { bold: true, size: 13, color: GREEN, border: "bottom", borderColor: GREEN } as StyleDef,
  body: { wrap: true, v: "top" } as StyleDef,
  bodyBold: { bold: true, wrap: true, v: "top" } as StyleDef,
  muted: { color: "6B7280", italic: true, size: 10, wrap: true, v: "top" } as StyleDef,
  link: { color: "1D4ED8", underline: true, bold: true } as StyleDef,
  hdrIn: { bold: true, color: "FFFFFF", fill: GREEN, border: "box", wrap: true, h: "center" } as StyleDef,
  hdrCalc: { bold: true, color: "FFFFFF", fill: SLATE, border: "box", wrap: true, h: "center" } as StyleDef,
  legendIn: { fill: "FFF9E1", color: "1D4ED8", border: "box" } as StyleDef,
  legendCalc: { fill: "EEF1F5", border: "box" } as StyleDef,
};
const inCell = (fmt?: string, h?: StyleDef["h"]): StyleDef => ({ fill: "FFF9E1", color: "1D4ED8", border: "box", fmt, h });
const calcCell = (fmt?: string, h?: StyleDef["h"]): StyleDef => ({ fill: "EEF1F5", border: "box", fmt, h });

export const tr = (t: string, c: string) => `${t}[[#This Row],[${c}]]`;
export const tc = (t: string, c: string) => `${t}[${c}]`;

interface Col { name: string; calc?: string; fmt?: string; w?: number; h?: StyleDef["h"] }
interface TableOut { first: number; last: number; col: (name: string) => number; range: (name: string) => string }

function frame(sh: SheetModel, title: string, sub: string, span: number, sample: string | null, tab?: string) {
  sh.grid = false;
  sh.tabColor = tab ?? GREEN;
  sh.width(1, 2);
  sh.heights.set(1, 34);
  sh.heights.set(2, 22);
  for (let c = 1; c <= span + 1; c++) {
    sh.set(1, c, c === 2 ? title : null, S.title);
    sh.set(2, c, c === 2 ? sub : null, S.subtitle);
    sh.set(3, c, c === 2 ? sample : null, sample ? S.notice : undefined);
  }
  if (sample) sh.heights.set(3, 20);
}

function addTable(sh: SheetModel, name: string, headerRow: number, firstCol: number, cols: Col[], rows: (string | number | null)[][], opts: { freeze?: boolean } = {}): TableOut {
  const last = headerRow + Math.max(1, rows.length);
  cols.forEach((c, i) => {
    const col = firstCol + i;
    sh.set(headerRow, col, c.name, c.calc ? S.hdrCalc : S.hdrIn);
    if (c.w) sh.width(col, c.w);
    for (let r = headerRow + 1; r <= last; r++) {
      if (c.calc) sh.formula(r, col, c.calc, calcCell(c.fmt, c.h));
      else sh.set(r, col, rows[r - headerRow - 1]?.[i] ?? null, inCell(c.fmt, c.h));
    }
  });
  sh.heights.set(headerRow, 32);
  sh.tables.push({ name, headerRow, firstCol, lastRow: last, columns: cols.map((c) => ({ name: c.name, formula: c.calc })) });
  if (opts.freeze !== false) sh.freeze = { row: headerRow, col: 0 };
  const idx = (n: string) => {
    const i = cols.findIndex((c) => c.name === n);
    if (i < 0) throw new Error(`no column ${n} in ${name}`);
    return firstCol + i;
  };
  return {
    first: headerRow + 1,
    last,
    col: idx,
    range: (n) => `${quoteSheet(sh.name)}!$${colL(idx(n))}$${headerRow + 1}:$${colL(idx(n))}$${last}`,
  };
}
const colL = (n: number) => ref(1, n).replace(/\d+/g, "");
const DV_END = 2000;
const listDV = (sh: SheetModel, t: TableOut, col: string, source: string, label: string) =>
  sh.validations.push({ sqref: `${colL(t.col(col))}${t.first}:${colL(t.col(col))}${DV_END}`, type: "list", formula1: source, title: label, error: `Choose a value from the ${label} list (edit the list on the Settings sheet).`, prompt: `Pick from the ${label} list.` });
const numDV = (sh: SheetModel, t: TableOut, col: string, label: string, min = 0, max?: number) =>
  sh.validations.push({ sqref: `${colL(t.col(col))}${t.first}:${colL(t.col(col))}${DV_END}`, type: "decimal", operator: max === undefined ? "greaterThanOrEqual" : "between", formula1: String(min), formula2: max === undefined ? undefined : String(max), title: label, error: `${label} must be a number${max === undefined ? ` of ${min} or more` : ` between ${min} and ${max}`}.` });
const dateDV = (sh: SheetModel, t: TableOut, col: string) =>
  sh.validations.push({ sqref: `${colL(t.col(col))}${t.first}:${colL(t.col(col))}${DV_END}`, type: "date", operator: "greaterThanOrEqual", formula1: "36526", title: col, error: "Enter a valid date (for example 2026-03-31)." });
const cfText = (sh: SheetModel, t: TableOut, col: string, text: string, dxf: { color?: string; fill?: string; bold?: boolean }) => {
  const L = colL(t.col(col));
  sh.cfs.push({ sqref: `${L}${t.first}:${L}${DV_END}`, kind: "expr", formula: `${L}${t.first}="${text}"`, dxf });
};
const RED = { color: "9B1C1C", fill: "FDE2E1", bold: true };
const AMBER = { color: "8A5A00", fill: "FFF0CC", bold: true };
const GOOD = { color: "14532D", fill: "DCF3E4", bold: true };
const checkCF = (sh: SheetModel, t: TableOut, col: string) => {
  const L = colL(t.col(col));
  sh.cfs.push({ sqref: `${L}${t.first}:${L}${DV_END}`, kind: "expr", formula: `AND(${L}${t.first}<>"",${L}${t.first}<>"OK")`, dxf: RED });
  sh.cfs.push({ sqref: `${L}${t.first}:${L}${DV_END}`, kind: "expr", formula: `${L}${t.first}="OK"`, dxf: { color: "14532D" } });
};

// ---------- guide + dashboard helpers
interface GuideInfo { sheets: { name: string; what: string }[]; steps: string[]; checks: string[]; sample: string }
function guideSheet(spec: WorkbookSpec, g: GuideInfo): SheetModel {
  const sh = new SheetModel("Guide");
  frame(sh, spec.title, `${ARCHETYPE_LABEL[spec.archetype]} · prepared for ${spec.businessName}`, 3, g.sample);
  sh.width(2, 26);
  sh.width(3, 92);
  sh.width(4, 4);
  let r = 5;
  const h2 = (t: string) => {
    sh.set(r, 2, t, S.h2);
    sh.set(r, 3, null, S.h2);
    r++;
  };
  const para = (label: string, text: string, style = S.body) => {
    if (!text) return;
    sh.set(r, 2, label, S.bodyBold);
    sh.set(r, 3, text, style);
    sh.heights.set(r, Math.max(18, Math.ceil(text.length / 95) * 16 + 4));
    r++;
  };
  h2("About this workbook");
  para("Summary", spec.summary);
  para("Used by", spec.audience);
  para("Goals", spec.goals);
  para("Requirements", spec.constraints);
  r++;
  h2("Sheets (click to jump)");
  for (const s of g.sheets) {
    sh.set(r, 2, s.name, S.link);
    sh.links.push({ ref: ref(r, 2), location: `${quoteSheet(s.name)}!A1` });
    sh.set(r, 3, s.what, S.body);
    sh.heights.set(r, Math.max(18, Math.ceil(s.what.length / 95) * 16 + 4));
    r++;
  }
  r++;
  h2("How to use it");
  g.steps.forEach((t, i) => para(`Step ${i + 1}`, t));
  r++;
  h2("Colour code");
  sh.set(r, 2, "Yellow, blue text", S.legendIn);
  sh.set(r, 3, "An input you can edit: type over it, choose from the dropdown, or add rows underneath the table (the table, formulas, validation and charts grow with it).", S.body);
  sh.heights.set(r++, 32);
  sh.set(r, 2, "Grey", S.legendCalc);
  sh.set(r, 3, "A calculated cell. Formulas fill in automatically for new rows; avoid typing over them.", S.body);
  sh.heights.set(r++, 20);
  r++;
  h2("Built-in checks");
  g.checks.forEach((t) => para("•", t));
  if (spec.notes.length) {
    r++;
    h2("Notes from the AI draft (text only, not applied as formulas)");
    spec.notes.forEach((t, i) => para(`Note ${i + 1}`, t, S.muted));
  }
  r++;
  sh.set(r, 2, `Built by Forge AI on ${spec.builtAt.slice(0, 10)}. Review all assumptions and sample data before relying on it for real decisions.`, S.muted);
  sh.merge(r, 2, r, 3);
  sh.heights.set(r, 30);
  return sh;
}

const KPI_COLS = 4;
function dash(spec: WorkbookSpec, sub: string, sample: string): SheetModel {
  const sh = new SheetModel("Dashboard");
  frame(sh, `${spec.businessName} · Dashboard`, sub, 12, sample, "E0A030");
  for (let c = 2; c <= 13; c++) sh.width(c, 13.5);
  return sh;
}
function kpi(sh: SheetModel, i: number, label: string, f: string, fmt: string | undefined, note: string) {
  const row = 5 + Math.floor(i / KPI_COLS) * 4;
  const c = 2 + (i % KPI_COLS) * 3;
  const cell = (r: number, st: StyleDef, v?: string) => {
    for (let k = 0; k < 3; k++) sh.set(r, c + k, k === 0 ? v : null, st);
    sh.merge(r, c, r, c + 2);
  };
  cell(row, { bold: true, size: 9, color: "6B7280", fill: "F3F6F9", indent: 1 }, label.toUpperCase());
  for (let k = 0; k < 3; k++) sh.formula(row + 1, c + k, k === 0 ? f : '""', { bold: true, size: 22, color: GREEN, fill: "F3F6F9", fmt, h: "left", indent: 1 });
  sh.merge(row + 1, c, row + 1, c + 2);
  sh.heights.set(row + 1, 36);
  cell(row + 2, { italic: true, size: 9, color: "6B7280", fill: "F3F6F9", indent: 1 }, note);
}
function listBlock(sh: SheetModel, row: number, col: number, title: string, heads: string[], span: number[], rows: string[][], fmts: (string | undefined)[]) {
  // heads occupy `span[i]` columns each
  let c = col;
  const total = span.reduce((a, b) => a + b, 0);
  for (let k = 0; k < total; k++) sh.set(row, col + k, k === 0 ? title : null, S.h2);
  c = col;
  heads.forEach((h, i) => {
    for (let k = 0; k < (span[i] ?? 1); k++) sh.set(row + 1, c + k, k === 0 ? h : null, { bold: true, color: "FFFFFF", fill: SLATE, size: 10, indent: 1 });
    if ((span[i] ?? 1) > 1) sh.merge(row + 1, c, row + 1, c + (span[i] ?? 1) - 1);
    c += span[i] ?? 1;
  });
  rows.forEach((fs, ri) => {
    c = col;
    fs.forEach((f, i) => {
      for (let k = 0; k < (span[i] ?? 1); k++) sh.formula(row + 2 + ri, c + k, k === 0 ? f : '""', { border: "bottom", fmt: fmts[i], size: 10, indent: 1, h: i === 0 ? "left" : "right" });
      if ((span[i] ?? 1) > 1) sh.merge(row + 2 + ri, c, row + 2 + ri, c + (span[i] ?? 1) - 1);
      c += span[i] ?? 1;
    });
  });
}
const serial = (iso: string, offset = 0) => Math.floor(Date.parse(iso.slice(0, 10) + "T00:00:00Z") / 86400000) + 25569 + offset;

// =====================================================================
// RECIPE COSTING & STOCK
// =====================================================================
async function recipeWorkbook(spec: WorkbookSpec): Promise<Uint8Array> {
  const SAMPLE = "SAMPLE DATA: the items, prices and counts below are made-up examples. Replace them with your own; every formula and chart updates.";
  // ---- Settings
  const settings = new SheetModel("Settings");
  frame(settings, "Settings & lists", "Assumptions, unit conversions and dropdown lists used across the workbook", 9, null, "8A8F98");
  settings.set(5, 2, "Target gross margin", S.bodyBold);
  settings.set(5, 3, 0.75, inCell(PCT));
  settings.set(5, 4, "Menu items below this margin are flagged on the Menu sheet and Dashboard.", S.muted);
  settings.validations.push({ sqref: "C5", type: "decimal", operator: "between", formula1: "0", formula2: "0.99", title: "Target margin", error: "Enter a percentage between 0% and 99%.", prompt: "e.g. 75%" });
  [2, 3, 4, 5, 6, 7, 8, 9].forEach((c, i) => settings.width(c, [24, 14, 14, 3, 24, 3, 22, 3][i] ?? 10));
  settings.width(2, 24);
  const units = addTable(settings, "tblUnits", 8, 2, [{ name: "Unit", w: 24 }, { name: "Base Unit", w: 14 }, { name: "Factor", fmt: "0.0000", w: 14 }],
    [["g", "g", 1], ["kg", "g", 1000], ["oz", "g", 28.3495], ["lb", "g", 453.592], ["ml", "ml", 1], ["L", "ml", 1000], ["fl oz", "ml", 29.5735], ["each", "each", 1], ["dozen", "each", 12]], { freeze: false });
  const cats = addTable(settings, "tblCats", 8, 6, [{ name: "Ingredient Category", w: 24 }], [["Coffee"], ["Dairy"], ["Bakery"], ["Pantry"], ["Packaging"], ["Other"]], { freeze: false });
  const mcats = addTable(settings, "tblMenuCats", 8, 8, [{ name: "Menu Category", w: 22 }], [["Hot drinks"], ["Cold drinks"], ["Bakery"], ["Food"]], { freeze: false });
  settings.set(4, 2, "Add rows under any list to extend it. Factor = how many base units (g, ml or each) one of the unit contains.", S.muted);
  settings.merge(4, 2, 4, 8);
  settings.heights.set(4, 20);

  // ---- Ingredients
  const ing = new SheetModel("Ingredients");
  frame(ing, "Ingredients & purchase costs", "Enter what you pay per pack; the sheet converts everything to a cost per gram, millilitre or each", 11, SAMPLE);
  const I = "tblIngredients";
  const rowsI: (string | number | null)[][] = [
    ["I-001", "Espresso beans", "Coffee", 1, "kg", 24, "Local roaster"],
    ["I-002", "Whole milk", "Dairy", 4, "L", 5.6, "Dairy co-op"],
    ["I-003", "Oat milk", "Dairy", 1, "L", 2.8, "Wholesale club"],
    ["I-004", "Butter croissant (frozen)", "Bakery", 48, "each", 38.4, "Bakery supplier"],
    ["I-005", "Plain flour", "Bakery", 10, "kg", 9.5, "Wholesale club"],
    ["I-006", "Butter", "Dairy", 1, "lb", 4.9, "Dairy co-op"],
    ["I-007", "Sugar", "Pantry", 5, "kg", 6, "Wholesale club"],
    ["I-008", "Eggs", "Dairy", 30, "each", 9, "Dairy co-op"],
    ["I-009", "12 oz cups", "Packaging", 1000, "each", 85, "Packaging direct"],
    ["I-010", "Cup lids", "Packaging", 1000, "each", 42, "Packaging direct"],
    ["I-011", "Chocolate chips", "Pantry", 2, "kg", 16, "Wholesale club"],
    ["I-012", "Vanilla syrup", "Pantry", 750, "ml", 9.75, "Beverage supplier"],
  ];
  const ingT = addTable(ing, I, 4, 2, [
    { name: "Ingredient ID", w: 13 }, { name: "Ingredient", w: 28 }, { name: "Category", w: 14 }, { name: "Pack Size", fmt: DEC, w: 11 }, { name: "Pack Unit", w: 11 },
    { name: "Pack Cost", fmt: MONEY, w: 12 }, { name: "Supplier", w: 20 },
    { name: "Base Unit", calc: `IFERROR(INDEX(${tc("tblUnits", "Base Unit")},MATCH(${tr(I, "Pack Unit")},${tc("tblUnits", "Unit")},0)),"")`, w: 10, h: "center" },
    { name: "Base Units per Pack", calc: `IFERROR(${tr(I, "Pack Size")}*INDEX(${tc("tblUnits", "Factor")},MATCH(${tr(I, "Pack Unit")},${tc("tblUnits", "Unit")},0)),0)`, fmt: "#,##0.0", w: 14 },
    { name: "Cost per Base Unit", calc: `IF(${tr(I, "Base Units per Pack")}>0,${tr(I, "Pack Cost")}/${tr(I, "Base Units per Pack")},0)`, fmt: UNITCOST, w: 14 },
    { name: "Check", calc: `IF(${tr(I, "Ingredient ID")}="","Missing ID",IF(COUNTIF(${tc(I, "Ingredient ID")},${tr(I, "Ingredient ID")})>1,"Duplicate ID",IF(${tr(I, "Base Units per Pack")}<=0,"Check pack size/unit",IF(N(${tr(I, "Pack Cost")})<=0,"Missing cost","OK"))))`, w: 20 },
  ], rowsI);
  listDV(ing, ingT, "Category", "lstCategories", "category");
  listDV(ing, ingT, "Pack Unit", "lstUnits", "unit");
  numDV(ing, ingT, "Pack Size", "Pack size");
  numDV(ing, ingT, "Pack Cost", "Pack cost");
  checkCF(ing, ingT, "Check");
  ing.cfs.push({ sqref: `K${ingT.first}:K${ingT.last + 200}`, kind: "dataBar", color: "9CC9BB" });

  // ---- Menu
  const menu = new SheetModel("Menu");
  frame(menu, "Menu pricing & gross margin", "Cost per portion comes from the Recipes sheet; set yield and price to see margin", 13, SAMPLE);
  const M = "tblMenu";
  const rowsM: (string | number | null)[][] = [
    ["M-001", "Flat White", "Hot drinks", 1, 4.5],
    ["M-002", "Oat Latte", "Hot drinks", 1, 5.25],
    ["M-003", "Butter Croissant", "Bakery", 1, 3.75],
    ["M-004", "Chocolate Chip Cookie", "Bakery", 12, 2.75],
    ["M-005", "Iced Vanilla Latte", "Cold drinks", 1, 5.5],
    ["M-006", "Seasonal Special (draft, no recipe yet)", "Food", 0, 6],
  ];
  const ok = `${tr(M, "Check")}="OK"`;
  const menuT = addTable(menu, M, 4, 2, [
    { name: "Item ID", w: 11 }, { name: "Menu Item", w: 34 }, { name: "Category", w: 13 }, { name: "Batch Yield", fmt: INT, w: 11 }, { name: "Menu Price", fmt: MONEY, w: 12 },
    { name: "Batch Cost", calc: `SUMIFS(${tc("tblRecipes", "Line Cost")},${tc("tblRecipes", "Menu Item ID")},${tr(M, "Item ID")})`, fmt: MONEY, w: 12 },
    { name: "Cost per Portion", calc: `IF(${tr(M, "Batch Yield")}>0,${tr(M, "Batch Cost")}/${tr(M, "Batch Yield")},0)`, fmt: MONEY, w: 12 },
    { name: "Gross Profit", calc: `IF(${ok},${tr(M, "Menu Price")}-${tr(M, "Cost per Portion")},"")`, fmt: MONEY, w: 12 },
    { name: "Margin %", calc: `IF(${ok},${tr(M, "Gross Profit")}/${tr(M, "Menu Price")},"")`, fmt: PCT, w: 10 },
    { name: "Status", calc: `IF(${tr(M, "Check")}<>"OK","Check inputs",IF(${tr(M, "Margin %")}>=TargetMargin,"On target","Below target"))`, w: 13, h: "center" },
    { name: "Suggested Price", calc: `IF(AND(${ok},TargetMargin<1),${tr(M, "Cost per Portion")}/(1-TargetMargin),"")`, fmt: MONEY, w: 12 },
    { name: "Margin Rank", calc: `IF(${ok},COUNTIFS(${tc(M, "Check")},"OK",${tc(M, "Margin %")},"<"&${tr(M, "Margin %")})+COUNTIFS(INDEX(${tc(M, "Check")},1):${tr(M, "Check")},"OK",INDEX(${tc(M, "Margin %")},1):${tr(M, "Margin %")},${tr(M, "Margin %")}),"")`, fmt: INT, w: 9, h: "center" },
    { name: "Check", calc: `IF(${tr(M, "Item ID")}="","Missing ID",IF(COUNTIF(${tc(M, "Item ID")},${tr(M, "Item ID")})>1,"Duplicate ID",IF(N(${tr(M, "Batch Yield")})<=0,"Yield must be above 0",IF(N(${tr(M, "Menu Price")})<=0,"Enter a price",IF(${tr(M, "Batch Cost")}<=0,"No recipe lines","OK")))))`, w: 22 },
  ], rowsM);
  listDV(menu, menuT, "Category", "lstMenuCats", "menu category");
  numDV(menu, menuT, "Batch Yield", "Batch yield", 0);
  numDV(menu, menuT, "Menu Price", "Menu price", 0);
  cfText(menu, menuT, "Status", "Below target", AMBER);
  cfText(menu, menuT, "Status", "On target", GOOD);
  cfText(menu, menuT, "Status", "Check inputs", RED);
  checkCF(menu, menuT, "Check");
  menu.cfs.push({ sqref: `J${menuT.first}:J${menuT.last + 200}`, kind: "dataBar", color: "9CC9BB" });

  // ---- Recipes
  const rec = new SheetModel("Recipes");
  frame(rec, "Recipe lines", "One row per ingredient in a recipe. Quantities are for one whole batch (see Batch Yield on the Menu sheet)", 10, SAMPLE);
  const R = "tblRecipes";
  const rl = (m: string, i: string, q: number, u: string) => [m, i, q, u];
  const rowsR = [
    rl("M-001", "I-001", 18, "g"), rl("M-001", "I-002", 160, "ml"), rl("M-001", "I-009", 1, "each"), rl("M-001", "I-010", 1, "each"),
    rl("M-002", "I-001", 18, "g"), rl("M-002", "I-003", 200, "ml"), rl("M-002", "I-009", 1, "each"), rl("M-002", "I-010", 1, "each"),
    rl("M-003", "I-004", 1, "each"),
    rl("M-004", "I-005", 300, "g"), rl("M-004", "I-006", 8, "oz"), rl("M-004", "I-007", 200, "g"), rl("M-004", "I-008", 2, "each"), rl("M-004", "I-011", 250, "g"),
    rl("M-005", "I-001", 18, "g"), rl("M-005", "I-002", 150, "ml"), rl("M-005", "I-012", 30, "ml"), rl("M-005", "I-009", 1, "each"), rl("M-005", "I-010", 1, "each"),
  ];
  const mi = `MATCH(${tr(R, "Ingredient ID")},${tc("tblIngredients", "Ingredient ID")},0)`;
  const mu = `MATCH(${tr(R, "Unit")},${tc("tblUnits", "Unit")},0)`;
  const recT = addTable(rec, R, 4, 2, [
    { name: "Menu Item ID", w: 13 }, { name: "Ingredient ID", w: 13 }, { name: "Quantity", fmt: "#,##0.##", w: 11 }, { name: "Unit", w: 9 },
    { name: "Menu Item", calc: `IFERROR(INDEX(${tc(M, "Menu Item")},MATCH(${tr(R, "Menu Item ID")},${tc(M, "Item ID")},0)),"Unknown item")`, w: 32 },
    { name: "Ingredient", calc: `IFERROR(INDEX(${tc(I, "Ingredient")},${mi}),"Unknown ingredient")`, w: 26 },
    { name: "Base Quantity", calc: `IFERROR(${tr(R, "Quantity")}*INDEX(${tc("tblUnits", "Factor")},${mu}),0)`, fmt: "#,##0.0", w: 13 },
    { name: "Line Cost", calc: `IF(${tr(R, "Check")}="OK",${tr(R, "Base Quantity")}*INDEX(${tc(I, "Cost per Base Unit")},${mi}),0)`, fmt: UNITCOST, w: 12 },
    { name: "Check", calc: `IF(ISNA(${mi}),"Unknown ingredient ID",IF(ISNA(${mu}),"Unknown unit",IF(INDEX(${tc("tblUnits", "Base Unit")},${mu})<>INDEX(${tc(I, "Base Unit")},${mi}),"Unit type mismatch",IF(ISNA(MATCH(${tr(R, "Menu Item ID")},${tc(M, "Item ID")},0)),"Unknown menu item","OK"))))`, w: 22 },
  ], rowsR);
  listDV(rec, recT, "Unit", "lstUnits", "unit");
  numDV(rec, recT, "Quantity", "Quantity");
  checkCF(rec, recT, "Check");

  // ---- Stock
  const stock = new SheetModel("Stock");
  frame(stock, "Stock counts & reorder flags", "Count in base units (g, ml or each). A row flips to REORDER when On Hand reaches the Reorder Point", 14, SAMPLE);
  const K = "tblStock";
  const rowsK: (string | number | null)[][] = [
    ["I-001", 2400, 1500, 6000], ["I-002", 9000, 6000, 20000], ["I-003", 800, 2000, 8000], ["I-004", 36, 24, 96], ["I-005", 5000, 3000, 20000], ["I-006", 900, 1000, 4000],
    ["I-007", 3500, 1500, 10000], ["I-008", 18, 24, 90], ["I-009", 600, 300, 2000], ["I-010", 250, 300, 2000], ["I-011", 1200, 500, 4000], ["I-012", 150, 200, 1500],
  ].map((r) => [...r, serial(spec.builtAt, -1)]);
  const ks = `MATCH(${tr(K, "Ingredient ID")},${tc(I, "Ingredient ID")},0)`;
  const stockT = addTable(stock, K, 4, 2, [
    { name: "Ingredient ID", w: 13 }, { name: "On Hand", fmt: "#,##0.##", w: 11 }, { name: "Reorder Point", fmt: "#,##0.##", w: 12 }, { name: "Par Level", fmt: "#,##0.##", w: 11 }, { name: "Last Counted", fmt: DATE, w: 13 },
    { name: "Ingredient", calc: `IFERROR(INDEX(${tc(I, "Ingredient")},${ks}),"Unknown ingredient")`, w: 26 },
    { name: "Category", calc: `IFERROR(INDEX(${tc(I, "Category")},${ks}),"")`, w: 12 },
    { name: "Base Unit", calc: `IFERROR(INDEX(${tc(I, "Base Unit")},${ks}),"")`, w: 9, h: "center" },
    { name: "Reorder Flag", calc: `IF(ISNA(${ks}),"CHECK ID",IF(COUNTIF(${tc(K, "Ingredient ID")},${tr(K, "Ingredient ID")})>1,"DUPLICATE",IF(N(${tr(K, "On Hand")})<=N(${tr(K, "Reorder Point")}),"REORDER","OK")))`, w: 13, h: "center" },
    { name: "Order Qty", calc: `IF(${tr(K, "Reorder Flag")}="REORDER",MAX(0,N(${tr(K, "Par Level")})-N(${tr(K, "On Hand")})),0)`, fmt: "#,##0.##", w: 11 },
    { name: "Packs to Order", calc: `IFERROR(ROUNDUP(${tr(K, "Order Qty")}/INDEX(${tc(I, "Base Units per Pack")},${ks}),0),0)`, fmt: INT, w: 11 },
    { name: "Est Order Cost", calc: `IFERROR(${tr(K, "Packs to Order")}*INDEX(${tc(I, "Pack Cost")},${ks}),0)`, fmt: MONEY, w: 13 },
    { name: "Stock Value", calc: `IFERROR(N(${tr(K, "On Hand")})*INDEX(${tc(I, "Cost per Base Unit")},${ks}),0)`, fmt: MONEY, w: 12 },
    { name: "Reorder No", calc: `IF(${tr(K, "Reorder Flag")}="REORDER",COUNTIF(INDEX(${tc(K, "Reorder Flag")},1):${tr(K, "Reorder Flag")},"REORDER"),"")`, fmt: INT, w: 10, h: "center" },
  ], rowsK);
  numDV(stock, stockT, "On Hand", "On hand");
  numDV(stock, stockT, "Reorder Point", "Reorder point");
  numDV(stock, stockT, "Par Level", "Par level");
  dateDV(stock, stockT, "Last Counted");
  cfText(stock, stockT, "Reorder Flag", "REORDER", RED);
  cfText(stock, stockT, "Reorder Flag", "OK", GOOD);
  cfText(stock, stockT, "Reorder Flag", "CHECK ID", AMBER);
  cfText(stock, stockT, "Reorder Flag", "DUPLICATE", AMBER);
  stock.cfs.push({ sqref: `M${stockT.first}:M${stockT.last + 200}`, kind: "dataBar", color: "9CC9BB" });

  // ---- Dashboard
  const d = dash(spec, "Live summary of the Menu, Recipes, Ingredients and Stock sheets", SAMPLE);
  kpi(d, 0, "Menu items costed", `COUNTIF(${tc(M, "Check")},"OK")`, INT, "items with valid recipe, yield and price");
  kpi(d, 1, "Average gross margin", `IFERROR(AVERAGEIFS(${tc(M, "Margin %")},${tc(M, "Check")},"OK"),0)`, PCT, "simple average of costed items");
  kpi(d, 2, "Best margin item", `IFERROR(INDEX(${tc(M, "Menu Item")},MATCH(COUNT(${tc(M, "Margin Rank")}),${tc(M, "Margin Rank")},0)),"n/a")`, undefined, "highest gross margin %");
  kpi(d, 3, "Lowest margin item", `IFERROR(INDEX(${tc(M, "Menu Item")},MATCH(1,${tc(M, "Margin Rank")},0)),"n/a")`, undefined, "review price or recipe first");
  kpi(d, 4, "Items below target", `COUNTIF(${tc(M, "Status")},"Below target")`, INT, "vs target margin on Settings");
  kpi(d, 5, "Ingredients to reorder", `COUNTIF(${tc(K, "Reorder Flag")},"REORDER")`, INT, "at or under reorder point");
  kpi(d, 6, "Estimated reorder spend", `SUM(${tc(K, "Est Order Cost")})`, MONEY0, "whole packs, topping up to par");
  kpi(d, 7, "Stock value on hand", `SUM(${tc(K, "Stock Value")})`, MONEY0, "at current pack costs");
  kpi(d, 8, "Data checks to fix", `(ROWS(${tc(M, "Check")})-COUNTIF(${tc(M, "Check")},"OK"))+(ROWS(${tc(I, "Check")})-COUNTIF(${tc(I, "Check")},"OK"))+(ROWS(${tc(R, "Check")})-COUNTIF(${tc(R, "Check")},"OK"))`, INT, "rows flagged on Menu, Recipes or Ingredients");
  const reorderRows = [1, 2, 3, 4, 5].map((k) => [
    `IFERROR(INDEX(${tc(K, "Ingredient")},MATCH(${k},${tc(K, "Reorder No")},0)),"${k === 1 ? "Nothing to reorder" : ""}")`,
    `IFERROR(INDEX(${tc(K, "Packs to Order")},MATCH(${k},${tc(K, "Reorder No")},0)),"")`,
    `IFERROR(INDEX(${tc(K, "Est Order Cost")},MATCH(${k},${tc(K, "Reorder No")},0)),"")`,
  ]);
  listBlock(d, 18, 2, "Reorder now (first 5 flagged)", ["Ingredient", "Packs", "Est. cost"], [3, 1, 2], reorderRows, [undefined, INT, MONEY]);
  const lowRows = [1, 2, 3].map((k) => [
    `IFERROR(INDEX(${tc(M, "Menu Item")},MATCH(${k},${tc(M, "Margin Rank")},0)),"")`,
    `IFERROR(INDEX(${tc(M, "Margin %")},MATCH(${k},${tc(M, "Margin Rank")},0)),"")`,
    `IFERROR(INDEX(${tc(M, "Suggested Price")},MATCH(${k},${tc(M, "Margin Rank")},0)),"")`,
  ]);
  listBlock(d, 18, 8, "Lowest margins (3)", ["Menu item", "Margin", "Price for target"], [3, 1, 2], lowRows, [undefined, PCT, MONEY]);
  // supporting block for category chart
  const supportRow = 66;
  d.set(supportRow, 2, "Chart data (calculated, do not edit)", S.h2);
  for (let c = 3; c <= 4; c++) d.set(supportRow, c, null, S.h2);
  d.set(supportRow + 1, 2, "Category", { bold: true, size: 10 });
  d.set(supportRow + 1, 4, "Stock value", { bold: true, size: 10 });
  for (let k = 1; k <= 6; k++) {
    d.formula(supportRow + 1 + k, 2, `IFERROR(INDEX(${tc("tblCats", "Ingredient Category")},${k}),"")`, { size: 10 });
    d.formula(supportRow + 1 + k, 4, `IF(B${supportRow + 1 + k}="",0,SUMIFS(${tc(K, "Stock Value")},${tc(K, "Category")},B${supportRow + 1 + k}))`, { size: 10, fmt: MONEY });
  }
  const dn = quoteSheet("Dashboard");
  const charts: ChartDef[] = [
    { type: "bar", title: "Gross margin % by menu item", cat: menuT.range("Menu Item"), series: [{ name: "Margin %", val: menuT.range("Margin %"), color: "2E6F5E" }], fmt: "0%", labels: true, from: { col: 1, row: 26 }, to: { col: 7, row: 44 } },
    { type: "col", title: "Price vs cost per portion", cat: menuT.range("Menu Item"), series: [{ name: "Menu price", val: menuT.range("Menu Price"), color: "2E6F5E" }, { name: "Cost per portion", val: menuT.range("Cost per Portion"), color: "E0A030" }], fmt: '"$"0.00', from: { col: 7, row: 26 }, to: { col: 13, row: 44 } },
    { type: "doughnut", title: "Stock value by category", cat: `${dn}!$B$${supportRow + 2}:$B$${supportRow + 7}`, series: [{ name: "Stock value", val: `${dn}!$D$${supportRow + 2}:$D$${supportRow + 7}` }], points: 6, labels: true, from: { col: 1, row: 45 }, to: { col: 7, row: 63 } },
    { type: "bar", title: "Estimated reorder cost by ingredient", cat: stockT.range("Ingredient"), series: [{ name: "Est. reorder cost", val: stockT.range("Est Order Cost"), color: "C8553D" }], fmt: '"$"0', from: { col: 7, row: 45 }, to: { col: 13, row: 63 } },
  ];
  d.charts = charts;
  d.set(26, 2, "Charts", S.h2);
  for (let c = 3; c <= 13; c++) d.set(26, c, null, S.h2);

  const guide = guideSheet(spec, {
    sample: SAMPLE,
    sheets: [
      { name: "Dashboard", what: "KPIs, a reorder list, lowest margins and four charts, all live from the other sheets." },
      { name: "Menu", what: "Each item's yield, price, cost per portion, gross profit, margin %, status vs target and a suggested price." },
      { name: "Recipes", what: "Ingredient quantities per batch. Units are converted automatically (for example 8 oz of butter to grams)." },
      { name: "Ingredients", what: "Pack size, unit and cost per pack. Converted into a cost per gram, millilitre or each." },
      { name: "Stock", what: "Counts, reorder points and par levels. Flags REORDER and works out packs and cost to order." },
      { name: "Settings", what: "Target margin, unit conversion table and the dropdown lists." },
    ],
    steps: [
      "Settings: set your target gross margin and check the unit list covers every unit you buy and use.",
      "Ingredients: replace the sample rows with what you buy: ID, name, category, pack size, pack unit and pack cost. Add new ingredients on the next empty row.",
      "Menu: list each menu item with its batch yield (how many portions one batch makes) and your selling price.",
      "Recipes: for each menu item add one row per ingredient with the quantity for one batch and its unit.",
      "Stock: count what you have in base units (g, ml or each) and set a reorder point and par level for each ingredient.",
      "Dashboard: read the KPIs, the reorder list and the charts. Fix anything marked in the Check columns.",
    ],
    checks: [
      "Check columns flag missing or duplicate IDs, unknown ingredients or units, unit mismatches (for example grams used against an ingredient bought in millilitres) and missing costs.",
      "A menu item with a yield of 0, no price or no recipe lines shows Check inputs and is left out of margin averages instead of showing an error.",
      "Cost per portion = sum of recipe line costs for the batch ÷ batch yield. Gross margin % = (price − cost per portion) ÷ price.",
      "Reorder flag = On Hand is less than or equal to the Reorder Point. Order quantity tops the ingredient up to its par level in whole packs.",
    ],
  });
  const book = [guide, d, menu, rec, ing, stock, settings];
  return writeXlsx(book, {
    title: spec.title,
    names: [
      { name: "TargetMargin", ref: "Settings!$C$5" },
      { name: "lstUnits", ref: "Settings!$B$9:$B$40" },
      { name: "lstCategories", ref: "Settings!$F$9:$F$40" },
      { name: "lstMenuCats", ref: "Settings!$H$9:$H$40" },
    ],
  });
}

// =====================================================================
// JOBS & PROJECTS
// =====================================================================
async function jobsWorkbook(spec: WorkbookSpec): Promise<Uint8Array> {
  const SAMPLE = "SAMPLE DATA: the jobs, clients, rates and dates below are made-up examples. Replace them with your own; every formula and chart updates.";
  const asOf = serial(spec.builtAt);
  const settings = new SheetModel("Settings");
  frame(settings, "Settings & lists", "Reporting date, team hourly costs, statuses and service types", 9, null, "8A8F98");
  settings.set(5, 2, "Report as-of date", S.bodyBold);
  settings.formula(5, 3, "TODAY()", inCell(DATE));
  settings.set(5, 4, "Defaults to today. Type a fixed date to review the workload as of another day.", S.muted);
  settings.validations.push({ sqref: "C5", type: "date", operator: "greaterThanOrEqual", formula1: "36526", title: "As-of date", error: "Enter a valid date or keep =TODAY()." });
  [2, 3, 4, 5, 6, 7, 8, 9].forEach((c, i) => settings.width(c, [24, 16, 3, 22, 3, 22, 3, 3][i] ?? 10));
  const team = addTable(settings, "tblTeam", 8, 2, [{ name: "Technician", w: 24 }, { name: "Hourly Cost", fmt: MONEY, w: 16 }], [["Alex Rivera", 38], ["Sam Okafor", 34], ["Jordan Lee", 42]], { freeze: false });
  numDV(settings, team, "Hourly Cost", "Hourly cost");
  const stat = addTable(settings, "tblStatus", 8, 5, [{ name: "Status", w: 22 }, { name: "Open", w: 10, h: "center" }], [["Quoted", "Yes"], ["Booked", "Yes"], ["In Progress", "Yes"], ["Completed", "No"], ["Invoiced", "No"], ["Cancelled", "No"]], { freeze: false });
  settings.validations.push({ sqref: `F${stat.first}:F40`, type: "list", formula1: '"Yes,No"', title: "Open", error: "Choose Yes or No." });
  const svc = addTable(settings, "tblServices", 8, 8, [{ name: "Service", w: 22 }], [["Repair call-out"], ["Installation"], ["Maintenance visit"], ["Inspection"], ["Project"]], { freeze: false });
  settings.set(4, 2, "Add rows under any list to extend it. 'Open = Yes' statuses count as active work on the dashboard.", S.muted);
  settings.merge(4, 2, 4, 8);

  const jobs = new SheetModel("Jobs");
  frame(jobs, "Jobs & projects", "One row per job. Costs, profit, margin and due-date flags calculate automatically", 18, SAMPLE);
  const J = "tblJobs";
  const rowsJ: (string | number | null)[][] = [
    ["J-1001", "Maple Dental", "Installation", "Alex Rivera", "In Progress", 2400, 14, 780, asOf + 3, "Phase 1 of 2"],
    ["J-1002", "Rivera Household", "Repair call-out", "Sam Okafor", "Booked", 380, 3, 45, asOf + 1, ""],
    ["J-1003", "Northside Bakery", "Maintenance visit", "Jordan Lee", "Invoiced", 650, 5, 80, asOf - 12, "Paid in 14 days"],
    ["J-1004", "Patel Residence", "Project", "Alex Rivera", "Quoted", 6800, 48, 2300, asOf + 21, "Awaiting approval"],
    ["J-1005", "Greenway Co-op", "Inspection", "Sam Okafor", "Completed", 320, 3.5, 0, asOf - 4, "Invoice not sent"],
    ["J-1006", "Hill Street Cafe", "Repair call-out", "Jordan Lee", "In Progress", 540, 6, 120, asOf - 2, "Waiting on part"],
    ["J-1007", "Okafor Residence", "Maintenance visit", "Sam Okafor", "Booked", 290, 2.5, 35, asOf + 6, ""],
    ["J-1008", "Lakeview Clinic", "Project", "Jordan Lee", "In Progress", 5200, 40, 1900, asOf - 5, "Behind schedule"],
    ["J-1009", "Chen Household", "Installation", "Alex Rivera", "Cancelled", 1800, 0, 0, asOf + 10, "Customer withdrew"],
    ["J-1010", "Union Hall", "Inspection", "Jordan Lee", "Quoted", 410, 4, 10, asOf + 9, ""],
  ];
  const AS = "AsOfDate";
  const jobsT = addTable(jobs, J, 4, 2, [
    { name: "Job ID", w: 10 }, { name: "Client", w: 22 }, { name: "Service", w: 18 }, { name: "Technician", w: 15 }, { name: "Status", w: 13 },
    { name: "Quote", fmt: MONEY, w: 11 }, { name: "Hours", fmt: "#,##0.0", w: 8 }, { name: "Parts Cost", fmt: MONEY, w: 11 }, { name: "Due Date", fmt: DATE, w: 12 }, { name: "Notes", w: 22 },
    { name: "Open", calc: `IFERROR(INDEX(${tc("tblStatus", "Open")},MATCH(${tr(J, "Status")},${tc("tblStatus", "Status")},0)),"")`, w: 8, h: "center" },
    { name: "Labour Cost", calc: `IFERROR(N(${tr(J, "Hours")})*INDEX(${tc("tblTeam", "Hourly Cost")},MATCH(${tr(J, "Technician")},${tc("tblTeam", "Technician")},0)),0)`, fmt: MONEY, w: 11 },
    { name: "Total Cost", calc: `${tr(J, "Labour Cost")}+N(${tr(J, "Parts Cost")})`, fmt: MONEY, w: 11 },
    { name: "Profit", calc: `IF(AND(${tr(J, "Check")}="OK",${tr(J, "Status")}<>"Cancelled"),${tr(J, "Quote")}-${tr(J, "Total Cost")},"")`, fmt: MONEY, w: 11 },
    { name: "Margin %", calc: `IF(ISNUMBER(${tr(J, "Profit")}),${tr(J, "Profit")}/${tr(J, "Quote")},"")`, fmt: PCT, w: 9 },
    { name: "Days to Due", calc: `IF(AND(${tr(J, "Open")}="Yes",ISNUMBER(${tr(J, "Due Date")})),${tr(J, "Due Date")}-${AS},"")`, fmt: "0", w: 9, h: "center" },
    { name: "Flag", calc: `IF(${tr(J, "Check")}<>"OK","Check inputs",IF(${tr(J, "Open")}<>"Yes","Closed",IF(${tr(J, "Days to Due")}="","No due date",IF(${tr(J, "Days to Due")}<0,"Overdue",IF(${tr(J, "Days to Due")}<=7,"Due soon","On track")))))`, w: 13, h: "center" },
    { name: "Check", calc: `IF(${tr(J, "Job ID")}="","Missing ID",IF(COUNTIF(${tc(J, "Job ID")},${tr(J, "Job ID")})>1,"Duplicate ID",IF(ISNA(MATCH(${tr(J, "Technician")},${tc("tblTeam", "Technician")},0)),"Unknown technician",IF(ISNA(MATCH(${tr(J, "Status")},${tc("tblStatus", "Status")},0)),"Unknown status",IF(N(${tr(J, "Quote")})<=0,"Enter a quote","OK")))))`, w: 20 },
    { name: "Overdue No", calc: `IF(${tr(J, "Flag")}="Overdue",COUNTIF(INDEX(${tc(J, "Flag")},1):${tr(J, "Flag")},"Overdue"),"")`, fmt: INT, w: 10, h: "center" },
  ], rowsJ);
  listDV(jobs, jobsT, "Service", "lstServices", "service");
  listDV(jobs, jobsT, "Technician", "lstTeam", "technician");
  listDV(jobs, jobsT, "Status", "lstStatus", "status");
  numDV(jobs, jobsT, "Quote", "Quote");
  numDV(jobs, jobsT, "Hours", "Hours");
  numDV(jobs, jobsT, "Parts Cost", "Parts cost");
  dateDV(jobs, jobsT, "Due Date");
  cfText(jobs, jobsT, "Flag", "Overdue", RED);
  cfText(jobs, jobsT, "Flag", "Due soon", AMBER);
  cfText(jobs, jobsT, "Flag", "On track", GOOD);
  cfText(jobs, jobsT, "Flag", "Check inputs", RED);
  checkCF(jobs, jobsT, "Check");
  jobs.cfs.push({ sqref: `P${jobsT.first}:P${jobsT.last + 200}`, kind: "expr", formula: `AND(ISNUMBER(P${jobsT.first}),P${jobsT.first}<0)`, dxf: { color: "9B1C1C", bold: true } });
  jobs.cfs.push({ sqref: `O${jobsT.first}:O${jobsT.last + 200}`, kind: "dataBar", color: "9CC9BB" });

  const d = dash(spec, "Live summary of the Jobs sheet and team workload", SAMPLE);
  kpi(d, 0, "Open jobs", `COUNTIF(${tc(J, "Open")},"Yes")`, INT, "quoted, booked or in progress");
  kpi(d, 1, "Overdue jobs", `COUNTIF(${tc(J, "Flag")},"Overdue")`, INT, "open and past due date");
  kpi(d, 2, "Due in 7 days", `COUNTIF(${tc(J, "Flag")},"Due soon")`, INT, "open, due within a week");
  kpi(d, 3, "Open pipeline value", `SUMIFS(${tc(J, "Quote")},${tc(J, "Open")},"Yes")`, MONEY0, "sum of open quotes");
  kpi(d, 4, "Invoiced revenue", `SUMIFS(${tc(J, "Quote")},${tc(J, "Status")},"Invoiced")`, MONEY0, "jobs marked Invoiced");
  kpi(d, 5, "Profit on finished jobs", `SUMIFS(${tc(J, "Profit")},${tc(J, "Status")},"Completed")+SUMIFS(${tc(J, "Profit")},${tc(J, "Status")},"Invoiced")`, MONEY0, "completed and invoiced");
  kpi(d, 6, "Average margin", `IFERROR(AVERAGEIFS(${tc(J, "Margin %")},${tc(J, "Check")},"OK",${tc(J, "Status")},"<>Cancelled"),0)`, PCT, "excludes cancelled jobs");
  kpi(d, 7, "Open labour hours", `SUMIFS(${tc(J, "Hours")},${tc(J, "Open")},"Yes")`, "#,##0.0", "estimated hours still to deliver");
  kpi(d, 8, "Data checks to fix", `ROWS(${tc(J, "Check")})-COUNTIF(${tc(J, "Check")},"OK")`, INT, "rows flagged in the Check column");
  const od = [1, 2, 3, 4, 5].map((k) => [
    `IFERROR(INDEX(${tc(J, "Job ID")},MATCH(${k},${tc(J, "Overdue No")},0)),"${k === 1 ? "Nothing overdue" : ""}")`,
    `IFERROR(INDEX(${tc(J, "Client")},MATCH(${k},${tc(J, "Overdue No")},0)),"")`,
    `IFERROR(-INDEX(${tc(J, "Days to Due")},MATCH(${k},${tc(J, "Overdue No")},0)),"")`,
  ]);
  listBlock(d, 18, 2, "Overdue jobs (first 5)", ["Job", "Client", "Days late"], [1, 3, 2], od, [undefined, undefined, INT]);
  const supportRow = 66;
  d.set(supportRow, 2, "Chart data (calculated, do not edit)", S.h2);
  for (let c = 3; c <= 11; c++) d.set(supportRow, c, null, S.h2);
  d.set(supportRow + 1, 2, "Status", { bold: true, size: 10 });
  d.set(supportRow + 1, 4, "Jobs", { bold: true, size: 10 });
  d.set(supportRow + 1, 6, "Technician", { bold: true, size: 10 });
  d.set(supportRow + 1, 8, "Open jobs", { bold: true, size: 10 });
  d.set(supportRow + 1, 10, "Profit", { bold: true, size: 10 });
  for (let k = 1; k <= 6; k++) {
    const r = supportRow + 1 + k;
    d.formula(r, 2, `IFERROR(INDEX(${tc("tblStatus", "Status")},${k}),"")`, { size: 10 });
    d.formula(r, 4, `IF(B${r}="",0,COUNTIF(${tc(J, "Status")},B${r}))`, { size: 10, fmt: INT });
    if (k <= 5) {
      d.formula(r, 6, `IFERROR(INDEX(${tc("tblTeam", "Technician")},${k}),"")`, { size: 10 });
      d.formula(r, 8, `IF(F${r}="",0,COUNTIFS(${tc(J, "Technician")},F${r},${tc(J, "Open")},"Yes"))`, { size: 10, fmt: INT });
      d.formula(r, 10, `IF(F${r}="",0,SUMIFS(${tc(J, "Profit")},${tc(J, "Technician")},F${r}))`, { size: 10, fmt: MONEY });
    }
  }
  const dn = quoteSheet("Dashboard");
  d.charts = [
    { type: "col", title: "Jobs by status", cat: `${dn}!$B$${supportRow + 2}:$B$${supportRow + 7}`, series: [{ name: "Jobs", val: `${dn}!$D$${supportRow + 2}:$D$${supportRow + 7}` }], labels: true, fmt: "0", from: { col: 1, row: 26 }, to: { col: 7, row: 44 } },
    { type: "col", title: "Profit by technician (excl. cancelled)", cat: `${dn}!$F$${supportRow + 2}:$F$${supportRow + 6}`, series: [{ name: "Profit", val: `${dn}!$J$${supportRow + 2}:$J$${supportRow + 6}`, color: "2E6F5E" }], labels: true, fmt: '"$"#,##0', from: { col: 7, row: 26 }, to: { col: 13, row: 44 } },
    { type: "bar", title: "Quote vs total cost by job", cat: jobsT.range("Job ID"), series: [{ name: "Quote", val: jobsT.range("Quote"), color: "2E6F5E" }, { name: "Total cost", val: jobsT.range("Total Cost"), color: "E0A030" }], fmt: '"$"#,##0', from: { col: 1, row: 45 }, to: { col: 7, row: 63 } },
    { type: "doughnut", title: "Open jobs by technician", cat: `${dn}!$F$${supportRow + 2}:$F$${supportRow + 6}`, series: [{ name: "Open jobs", val: `${dn}!$H$${supportRow + 2}:$H$${supportRow + 6}` }], points: 5, labels: true, from: { col: 7, row: 45 }, to: { col: 13, row: 63 } },
  ];
  d.set(26, 2, "Charts", S.h2);
  for (let c = 3; c <= 13; c++) d.set(26, c, null, S.h2);

  const guide = guideSheet(spec, {
    sample: SAMPLE,
    sheets: [
      { name: "Dashboard", what: "KPIs, overdue list and four charts, live from the Jobs sheet." },
      { name: "Jobs", what: "One row per job with quote, hours, parts, due date and status. Labour cost, profit, margin and due-date flags are calculated." },
      { name: "Settings", what: "Report date, technician hourly costs, status list (which statuses count as open) and service types." },
    ],
    steps: [
      "Settings: enter each team member with their hourly cost, and adjust the status and service lists to match how you work.",
      "Jobs: replace the sample rows with your own. Add new jobs on the next empty row under the table.",
      "Keep Status current: statuses marked Open = Yes on Settings count as active work, and only open jobs can be overdue.",
      "Dashboard: check overdue jobs, the open pipeline and profit by technician. Fix anything flagged in the Check column.",
    ],
    checks: [
      "Check flags missing or duplicate job IDs, technicians or statuses that are not on the Settings lists, and jobs with no quote.",
      "Labour cost = hours × the technician's hourly cost. Profit = quote − labour − parts. Margin % = profit ÷ quote.",
      "Days to Due uses the as-of date on Settings (today unless you type a date). Overdue means open and past due; Due soon means within 7 days.",
    ],
  });
  return writeXlsx([guide, d, jobs, settings], {
    title: spec.title,
    names: [
      { name: "AsOfDate", ref: "Settings!$C$5" },
      { name: "lstTeam", ref: "Settings!$B$9:$B$40" },
      { name: "lstStatus", ref: "Settings!$E$9:$E$40" },
      { name: "lstServices", ref: "Settings!$H$9:$H$40" },
    ],
  });
}

// =====================================================================
// CUSTOM (from the AI draft's sheets; every cell is literal data)
// =====================================================================
async function customWorkbook(spec: WorkbookSpec): Promise<Uint8Array> {
  const SAMPLE = "SAMPLE DATA: the rows below are made-up examples from the AI draft. Replace them with your own; totals and charts update.";
  const tables: CustomTable[] = spec.custom ?? [];
  const sheets: SheetModel[] = [];
  const outs: { t: CustomTable; out: TableOut; name: string; sh: SheetModel; tbl: string }[] = [];
  const usedTbl = new Set<string>();
  const settings = new SheetModel("Settings");
  frame(settings, "Settings & lists", "Dropdown lists used by the data sheets", 12, null, "8A8F98");
  let listCol = 2;
  const names: { name: string; ref: string }[] = [];
  const listFor = new Map<string, string>();
  tables.forEach((t, ti) => {
    t.columns.forEach((c) => {
      if (c.type !== "list" || !c.options?.length) return;
      const tblName = `tblList${ti + 1}x${listCol}`;
      const colHeader = `${t.name} ${c.header}`.slice(0, 34);
      const o = addTable(settings, tblName, 6, listCol, [{ name: colHeader, w: 24 }], c.options.map((x) => [x]), { freeze: false });
      const nm = `lst${ti + 1}x${listCol}`;
      names.push({ name: nm, ref: `Settings!$${colL(listCol)}$7:$${colL(listCol)}$40` });
      listFor.set(`${ti}:${c.header}`, nm);
      void o;
      listCol += 2;
    });
  });
  settings.set(4, 2, "Add rows under a list to add more dropdown choices.", S.muted);
  const hasLists = listCol > 2;
  tables.forEach((t, ti) => {
    const sh = new SheetModel(t.name);
    frame(sh, t.name, t.purpose || `Data for ${spec.businessName}`, Math.max(4, t.columns.length), SAMPLE);
    let base = "tbl" + (t.name.replace(/[^A-Za-z0-9]/g, "") || "Data").slice(0, 20);
    if (/^\d/.test(base)) base = "t" + base;
    let tn = base;
    let n = 2;
    while (usedTbl.has(tn.toLowerCase())) tn = `${base}${n++}`;
    usedTbl.add(tn.toLowerCase());
    const cols: Col[] = t.columns.map((c) => ({
      name: c.header,
      fmt: c.type === "currency" ? MONEY : c.type === "percent" ? PCT : c.type === "date" ? DATE : c.type === "number" ? "#,##0.##" : undefined,
      w: c.type === "text" ? 26 : c.type === "date" ? 13 : 15,
    }));
    const rowsDate = t.rows.map((r) => r.map((v, ci) => {
      if (t.columns[ci]?.type === "date" && typeof v === "string") {
        const ms = Date.parse(v);
        return Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2}/.test(v) ? Math.floor(ms / 86400000) + 25569 : v;
      }
      return v;
    }));
    const out = addTable(sh, tn, 4, 2, cols, rowsDate);
    t.columns.forEach((c) => {
      if (c.type === "list") {
        const nm = listFor.get(`${ti}:${c.header}`);
        if (nm) listDV(sh, out, c.header, nm, c.header);
      } else if (c.type === "currency" || c.type === "number") numDV(sh, out, c.header, c.header, 0 - 1e9);
      else if (c.type === "percent") numDV(sh, out, c.header, c.header, 0, 1);
      else if (c.type === "date") dateDV(sh, out, c.header);
    });
    // fix numeric validation lower bound for plain numbers (allow negatives only for numbers; currency >= 0)
    sh.validations.forEach((v) => {
      if (v.type === "decimal" && v.formula1 === String(-1e9)) v.formula1 = "0";
    });
    const numeric = t.columns.find((c) => c.type === "currency" || c.type === "number");
    if (numeric) {
      const L = colL(out.col(numeric.header));
      sh.cfs.push({ sqref: `${L}${out.first}:${L}${out.last + 200}`, kind: "dataBar", color: "9CC9BB" });
    }
    sheets.push(sh);
    outs.push({ t, out, name: t.name, sh, tbl: tn });
  });
  const d = dash(spec, "Live totals and charts from your data sheets", SAMPLE);
  let k = 0;
  const sumCols: { tbl: string; col: string; label: string; fmt: string | undefined; avg?: boolean }[] = [];
  for (const o of outs) {
    if (k >= 8) break;
    kpi(d, k++, `${o.t.name} records`.slice(0, 40), `COUNTA(${tc(o.tbl, o.t.columns[0]!.header)})`, INT, `rows in ${o.t.name}`);
  }
  for (const o of outs)
    for (const c of o.t.columns) {
      if ((c.type === "currency" || c.type === "number") && k < 9 && sumCols.length < 8) {
        sumCols.push({ tbl: o.tbl, col: c.header, label: c.header, fmt: c.type === "currency" ? MONEY0 : INT });
      }
    }
  for (const s of sumCols) {
    if (k >= 12) break;
    kpi(d, k++, `Total ${s.label}`.slice(0, 40), `SUM(${tc(s.tbl, s.col)})`, s.fmt, `sum of ${s.label}`);
  }
  if (k < 12 && sumCols[0]) kpi(d, k++, `Average ${sumCols[0].label}`.slice(0, 40), `IFERROR(AVERAGE(${tc(sumCols[0].tbl, sumCols[0].col)}),0)`, sumCols[0].fmt === INT ? "#,##0.0" : MONEY, "average per row");
  const used = Math.ceil(k / KPI_COLS) * 4;
  const chartTop = 5 + used + 1;
  d.set(chartTop, 2, "Charts", S.h2);
  for (let c = 3; c <= 13; c++) d.set(chartTop, c, null, S.h2);
  const charts: ChartDef[] = [];
  const first = outs[0]!;
  const catCol = first.t.columns.find((c) => c.type === "text" || c.type === "list") ?? first.t.columns[0]!;
  const numCols = first.t.columns.filter((c) => c.type === "currency" || c.type === "number");
  if (numCols[0])
    charts.push({ type: "bar", title: `${numCols[0].header} by ${catCol.header}`, cat: first.out.range(catCol.header), series: [{ name: numCols[0].header, val: first.out.range(numCols[0].header), color: "2E6F5E" }], labels: true, fmt: numCols[0].type === "currency" ? '"$"#,##0' : "#,##0", from: { col: 1, row: chartTop }, to: { col: 7, row: chartTop + 18 } });
  // category counts block for first list column across tables
  let supportRow = chartTop + 40;
  const listCols: { o: (typeof outs)[number]; c: CustomTable["columns"][number] }[] = [];
  for (const o of outs) for (const c of o.t.columns) if (c.type === "list" && c.options?.length) listCols.push({ o, c });
  d.set(supportRow, 2, "Chart data (calculated, do not edit)", S.h2);
  for (let c = 3; c <= 7; c++) d.set(supportRow, c, null, S.h2);
  let sr = supportRow + 1;
  const dn = quoteSheet("Dashboard");
  const slots = [{ col: 7, row: chartTop }, { col: 1, row: chartTop + 19 }, { col: 7, row: chartTop + 19 }];
  const colsAvail = charts.length ? slots.slice(1) : slots;
  listCols.slice(0, colsAvail.length).forEach((lc, li) => {
    const n = Math.min(lc.c.options!.length, 8);
    d.set(sr, 2, lc.c.header, { bold: true, size: 10 });
    d.set(sr, 4, "Count", { bold: true, size: 10 });
    for (let j = 0; j < n; j++) {
      const r = sr + 1 + j;
      d.set(r, 2, lc.c.options![j], { size: 10 });
      d.formula(r, 4, `COUNTIF(${tc(lc.o.tbl, lc.c.header)},B${r})`, { size: 10, fmt: INT });
    }
    const slot = colsAvail[li]!;
    charts.push({ type: li % 2 === 0 ? "doughnut" : "col", title: `${lc.o.t.name}: records by ${lc.c.header}`, cat: `${dn}!$B$${sr + 1}:$B$${sr + n}`, series: [{ name: "Records", val: `${dn}!$D$${sr + 1}:$D$${sr + n}` }], points: n, labels: true, fmt: "0", from: { col: slot.col, row: slot.row }, to: { col: slot.col + 6, row: slot.row + 18 } });
    sr += n + 2;
  });
  if (!charts.length) {
    // no numeric or list columns: chart record counts per sheet
    d.set(sr, 2, "Sheet", { bold: true, size: 10 });
    d.set(sr, 4, "Records", { bold: true, size: 10 });
    outs.forEach((o, j) => {
      d.set(sr + 1 + j, 2, o.t.name, { size: 10 });
      d.formula(sr + 1 + j, 4, `COUNTA(${tc(o.tbl, o.t.columns[0]!.header)})`, { size: 10, fmt: INT });
    });
    charts.push({ type: "col", title: "Records per sheet", cat: `${dn}!$B$${sr + 1}:$B$${sr + outs.length}`, series: [{ name: "Records", val: `${dn}!$D$${sr + 1}:$D$${sr + outs.length}` }], labels: true, fmt: "0", from: { col: 1, row: chartTop }, to: { col: 7, row: chartTop + 18 } });
  }
  d.charts = charts;
  const guide = guideSheet(spec, {
    sample: SAMPLE,
    sheets: [
      { name: "Dashboard", what: "Record counts, totals of every money/number column and charts, all live from your data sheets." },
      ...outs.map((o) => ({ name: o.name, what: o.t.purpose || `${o.t.columns.length} columns of data to maintain.` })),
      ...(hasLists ? [{ name: "Settings", what: "Dropdown lists used by the data sheets." }] : []),
    ],
    steps: [
      ...outs.map((o) => `${o.name}: replace the sample rows with your own. Add new records on the next empty row under the table.`),
      "Dashboard: totals, averages and charts update by themselves as you add or change rows.",
    ],
    checks: [
      "Dropdown columns only accept values from their list; number, money and percent columns reject text; date columns need real dates.",
      "Tables have filter buttons on every header and the header row stays visible while you scroll.",
      "Dashboard totals read whole table columns, so rows you add are included automatically.",
    ],
  });
  const all = [guide, d, ...sheets, ...(hasLists ? [settings] : [])];
  return writeXlsx(all, { title: spec.title, names });
}

export async function buildWorkbook(spec: WorkbookSpec): Promise<{ bytes: Uint8Array; sheets: string[] }> {
  const problems = validateSpec(spec);
  if (problems.length) throw new Error(problems.map((p) => p.message).join(" "));
  const bytes = spec.archetype === "recipe" ? await recipeWorkbook(spec) : spec.archetype === "jobs" ? await jobsWorkbook(spec) : await customWorkbook(spec);
  const JSZip = (await import("jszip")).default;
  const z = await JSZip.loadAsync(bytes);
  const wb = await z.file("xl/workbook.xml")!.async("string");
  const sheets = [...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => (m[1] ?? "").replace(/&amp;/g, "&"));
  return { bytes, sheets };
}
