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
  kindIn: { bold: true, size: 9, color: "7A4B00", fill: "FFE58A", border: "box", wrap: true, v: "top", h: "center" } as StyleDef,
  kindCalc: { bold: true, size: 9, color: "334155", fill: "D9DFE7", border: "box", wrap: true, v: "top", h: "center" } as StyleDef,
  example: { bold: true, size: 9, color: "FFFFFF", fill: "D9480F", border: "box", h: "center" } as StyleDef,
  step: { bold: true, size: 14, color: "FFFFFF", fill: GREEN, h: "center" } as StyleDef,
  stepText: { size: 12, wrap: true, v: "center" } as StyleDef,
  bigLink: { color: "1D4ED8", underline: true, bold: true, size: 12 } as StyleDef,
};
const inCell = (fmt?: string, h?: StyleDef["h"]): StyleDef => ({ fill: "FFF9E1", color: "1D4ED8", border: "box", fmt, h, locked: false });
const calcCell = (fmt?: string, h?: StyleDef["h"]): StyleDef => ({ fill: "EEF1F5", border: "box", fmt, h });

export const tr = (t: string, c: string) => `${t}[[#This Row],[${c}]]`;
export const tc = (t: string, c: string) => `${t}[${c}]`;
/** Rows in a Check column that actually have data and are flagged. Blank rows (whose guarded
 *  Check formula returns "") are neither OK nor flagged, so they must not count — ROWS() minus
 *  COUNTIF("OK") would count every blank row in the deep block as a problem. SUMPRODUCT with
 *  explicit comparisons is unambiguous in Excel, LibreOffice and Google Sheets: a cell holding
 *  "" (whether truly blank or a formula result) is not <>"", so it contributes 0. */
const flagged = (t: string) => `SUMPRODUCT((${tc(t, "Check")}<>"OK")*(${tc(t, "Check")}<>""))`;
/** Rows in a custom table that have anything typed in them. Blank rows count as nothing, and a
 *  partially filled row still counts — its values already flow into the SUM totals, so the
 *  record count must agree with them. */
const rowsWithData = (tbl: string, cols: CustomTable["columns"]) => {
  const inputs = cols.filter((c) => !c.calc).map((c) => tc(tbl, c.header));
  if (!inputs.length) return "0";
  // each comparison is parenthesised: <> binds looser than +, so bare `A<>""+B<>""` would
  // parse as chained comparisons instead of a sum of booleans
  return `SUMPRODUCT(--((${inputs.map((r) => `(${r}<>"")`).join("+")})>0))`;
};

interface Col { name: string; calc?: string; fmt?: string; w?: number; h?: StyleDef["h"]; hint?: string }
interface TableOut { first: number; last: number; col: (name: string) => number; range: (name: string) => string }

function frame(sh: SheetModel, title: string, sub: string, span: number, _sample: string | null, tab?: string) {
  sh.grid = false;
  sh.tabColor = tab ?? GREEN;
  sh.width(1, 2);
  sh.heights.set(1, 34);
  sh.heights.set(2, 22);
  for (let c = 1; c <= span + 1; c++) {
    sh.set(1, c, c === 2 ? title : null, S.title);
    sh.set(2, c, c === 2 ? sub : null, S.subtitle);
  }
}

/** A data table. Editable tables get: a "YOU TYPE / AUTOMATIC" label row with units and examples above the
 *  headers, EXAMPLE 1 / EXAMPLE 2 markers in column A beside the sample rows, and frozen headers.
 *  The formatting runs deep: every table is pre-formatted down to `deep` (default 500 rows), so the
 *  yellow inputs, grey formulas and borders do not end after the examples — a row the user adds
 *  underneath is already a working row. The table object itself still covers only the example rows
 *  (charts and whole-column totals are built on that), but the pre-formatted rows carry the same
 *  formulas as plain A1 formulas, guarded so they stay blank until the row has data. */
const DEEP_ROWS = 500;
function addTable(sh: SheetModel, name: string, headerRow: number, firstCol: number, cols: Col[], rows: (string | number | null)[][], opts: { freeze?: boolean; examples?: boolean; deep?: number; list?: boolean } = {}): TableOut {
  const examples = opts.examples !== false && opts.freeze !== false;
  const last = headerRow + Math.max(1, rows.length);
  const deep = Math.max(last, opts.deep ?? (examples ? DEEP_ROWS : 0));
  const letterOf = (colName: string) => {
    const i = cols.findIndex((c) => c.name === colName);
    return i < 0 ? null : colL(firstCol + i);
  };
  const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const thisRow = new RegExp(`${escRe(name)}\\[\\[#This Row\\],\\[([^\\]]+)\\]\\]`, "g");
  /** Plain A1 version of a calc formula for one row. Structured [#This Row] refs only work inside
   *  the table body, and Google Sheets drops the table object on import — A1 works everywhere. */
  const a1 = (formula: string, r: number) =>
    formula.replace(thisRow, (_m, colName: string) => {
      const L = letterOf(colName);
      return L ? `${L}${r}` : _m;
    });
  /** Blank until the row has data: the row's input cells, as A1 refs. */
  const inputCells = (r: number) => cols.flatMap((c, i) => (c.calc ? [] : [`${colL(firstCol + i)}${r}`])).join(",");
  const guard = (formula: string, r: number) => {
    const refs = inputCells(r);
    return refs ? `IF(COUNTA(${refs})=0,"",${formula})` : formula;
  };
  cols.forEach((c, i) => {
    const col = firstCol + i;
    sh.set(headerRow, col, c.name, c.calc ? S.hdrCalc : S.hdrIn);
    if (examples) sh.set(headerRow - 1, col, `${c.calc ? "AUTOMATIC" : "YOU TYPE"}${c.hint ? `\n${c.hint}` : ""}`, c.calc ? S.kindCalc : S.kindIn);
    if (c.w) sh.width(col, c.w);
    for (let r = headerRow + 1; r <= last; r++) {
      if (c.calc) sh.formula(r, col, guard(a1(c.calc, r), r), calcCell(c.fmt, c.h));
      else sh.set(r, col, rows[r - headerRow - 1]?.[i] ?? null, inCell(c.fmt, c.h));
    }
    // Pre-formatted rows below the examples: same yellow inputs, same grey formulas — blank until used.
    for (let r = last + 1; r <= deep; r++) {
      if (c.calc) sh.formula(r, col, guard(a1(c.calc, r), r), calcCell(c.fmt, c.h));
      else sh.set(r, col, null, inCell(c.fmt, c.h));
    }
  });
  sh.heights.set(headerRow, 32);
  if (examples) {
    sh.heights.set(headerRow - 1, 44);
    sh.width(firstCol - 1, 12);
    sh.set(headerRow - 1, firstCol - 1, null, S.kindCalc);
    sh.set(headerRow, firstCol - 1, "Row type", S.hdrCalc);
    for (let r = headerRow + 1; r <= last; r++) sh.set(r, firstCol - 1, `EXAMPLE ${r - headerRow}`, S.example);
  }
  sh.tables.push({ name, headerRow, firstCol, lastRow: last, deep, list: opts.list ?? false, columns: cols.map((c) => ({ name: c.name, formula: c.calc })) });
  sh.printTitleRows = { first: examples ? headerRow - 1 : headerRow, last: headerRow };
  sh.protected = true;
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
/** Rewrite every structured table reference in a sheet's cell formulas to a plain A1 range.
 *  `tblUnits[Unit]` becomes `'Settings'!$B$9:$B$17`; a data table becomes the whole pre-formatted
 *  block (`'Ingredients'!$B$5:$B$500`), so lookups, duplicate checks and SUMIFS keep working on
 *  rows the user adds below the examples. Plain A1 is what Google Sheets actually evaluates:
 *  Sheets drops the Excel Table object on import and converts structured refs to the example
 *  rows only, which silently breaks every cross-row formula below them. The table parts keep
 *  their structured `calculatedColumnFormula` (Excel metadata for the table object itself).
 *  The Dashboard is included: its KPIs aggregate the same deep ranges, and the "Data checks
 *  to fix" KPI counts flagged rows with SUMPRODUCT instead of ROWS(), so blank rows in the
 *  deep block contribute nothing. */
function resolveTableRefs(sheets: SheetModel[]): void {
  const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const registry = new Map<string, { sheet: string; cols: Map<string, string>; first: number; last: number }>();
  for (const sh of sheets) {
    for (const t of sh.tables) {
      const cols = new Map<string, string>();
      t.columns.forEach((c, i) => cols.set(c.name, colL(t.firstCol + i)));
      registry.set(t.name, { sheet: sh.name, cols, first: t.headerRow + 1, last: t.list ? t.lastRow : t.deep });
    }
  }
  const pattern = registry.size === 0 ? null : new RegExp(`(${[...registry.keys()].map(escRe).join("|")})\\[([^\\[\\]#][^\\]]*)\\]`, "g");
  if (!pattern) return;
  for (const sh of sheets) {
    for (const cell of sh.cells.values()) {
      if (!cell.f) continue;
      cell.f = cell.f.replace(pattern, (m, table: string, header: string) => {
        const t = registry.get(table);
        if (!t) throw new Error(`unknown table ${table} in formula on ${sh.name}`);
        const col = t.cols.get(header);
        if (!col) throw new Error(`unknown column ${header} in ${table} (formula on ${sh.name})`);
        return `${quoteSheet(t.sheet)}!$${col}$${t.first}:$${col}$${t.last}`;
      });
    }
  }
}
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

// ---------- Start Here + dashboard helpers
interface StartInfo { first: { name: string; what: string }; then: { name: string; what: string }[]; dashboard: string; settings?: string }
/** The workbook's purpose in plain words — the summary the owner wrote, never draft language. */
const purposeLine = (spec: WorkbookSpec): string => {
  const s = (spec.summary || spec.goals || "").replace(/\s+/g, " ").trim();
  if (!s) return ARCHETYPE_LABEL[spec.archetype];
  if (s.length <= 110) return s;
  const cut = s.slice(0, 110);
  return `${cut.slice(0, cut.lastIndexOf(" ")).trimEnd()}…`;
};
const sentence = (s: string) => (s.endsWith(".") || s.endsWith("!") || s.endsWith("?") ? s : `${s}.`);
const EXAMPLE_INSTRUCTION = "Type over the 2 orange EXAMPLE rows, then add rows below.";
const START = "Start Here";
function startSheet(spec: WorkbookSpec, g: StartInfo): SheetModel {
  const sh = new SheetModel(START);
  sh.fitOnePageTall = true;
  frame(sh, spec.title, purposeLine(spec), 3, null);
  sh.width(2, 10);
  sh.width(3, 30);
  sh.width(4, 70);
  let r = 4;
  const step = (n: number, label: string, targets: { name: string; what: string }[], first = false) => {
    sh.set(r, 2, `STEP ${n}`, S.step);
    sh.set(r, 3, label, { bold: true, size: 13, color: GREEN, v: "center" });
    sh.set(r, 4, null);
    sh.heights.set(r, 26);
    r++;
    for (const t of targets) {
      sh.set(r, 3, `Open ${t.name} →`, S.bigLink);
      sh.links.push({ ref: ref(r, 3), location: `${quoteSheet(t.name)}!A1` });
      const what = first && t === targets[0] ? `${sentence(t.what)} ${EXAMPLE_INSTRUCTION}` : t.what;
      sh.set(r, 4, what, S.stepText);
      sh.heights.set(r, Math.max(22, Math.ceil(what.length / 70) * 17 + 6));
      r++;
    }
    r++;
  };
  step(1, "Type your first records", [g.first], true);
  if (g.then.length) step(2, "Fill in the other input tabs", g.then);
  step(g.then.length ? 3 : 2, "Read your results", [{ name: "Dashboard", what: g.dashboard }]);
  // Contents: every tab in order, each a working link with one plain line about what it is for.
  sh.set(r, 2, "What's inside", S.h2);
  sh.set(r, 3, null, S.h2);
  sh.set(r, 4, null, S.h2);
  r++;
  const contents: { name: string; what: string }[] = [
    { name: g.first.name, what: g.first.what },
    ...g.then,
    { name: "Dashboard", what: g.dashboard },
    ...(g.settings ? [{ name: "Settings", what: g.settings }] : []),
  ];
  contents.forEach((t, i) => {
    sh.set(r, 2, String(i + 1), { color: SLATE, size: 11, h: "center", v: "center" });
    sh.set(r, 3, `Open ${t.name} →`, S.bigLink);
    sh.links.push({ ref: ref(r, 3), location: `${quoteSheet(t.name)}!A1` });
    sh.set(r, 4, sentence(t.what), S.stepText);
    sh.heights.set(r, Math.max(22, Math.ceil(t.what.length / 70) * 17 + 6));
    r++;
  });
  r++;
  sh.set(r, 2, "Key", S.h2);
  sh.set(r, 3, null, S.h2);
  sh.set(r, 4, null, S.h2);
  r++;
  sh.set(r, 3, "YOU TYPE (yellow)", { ...S.kindIn, size: 10 });
  sh.set(r++, 4, "Your inputs. Type over them or pick from the dropdown.", S.body);
  sh.set(r, 3, "AUTOMATIC (grey)", { ...S.kindCalc, size: 10 });
  sh.set(r++, 4, "Formulas. They fill in by themselves; don't type in them.", S.body);
  sh.set(r, 3, "EXAMPLE 1 / 2 (orange)", { ...S.example, size: 10 });
  sh.set(r++, 4, "Two made-up rows on each input tab showing where everything goes. Type your own data over them, then add more rows directly underneath.", S.body);
  sh.heights.set(r - 1, 34);
  r++;
  const built = new Date(spec.builtAt);
  const when = Number.isNaN(built.getTime()) ? "" : built.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  // The green runs all the way down the page: a spine down the left edge from the title band,
  // and the footer as a bottom green band in the same green — the tab never just stops mid-page.
  for (let rr = 3; rr <= r; rr++) sh.set(rr, 1, null, { fill: GREEN });
  for (let c = 1; c <= 4; c++) sh.set(r, c, null, { fill: GREEN });
  sh.set(r, 3, `Made with Forge AI${when ? ` · ${when}` : ""} · Your data stays in this file.`, { color: "FFFFFF", fill: GREEN, size: 10, italic: true, wrap: true, v: "top" });
  sh.merge(r, 3, r, 4);
  sh.heights.set(r, 22);
  return sh;
}

/** The order every workbook keeps: Start Here, the input tabs, Dashboard, then Settings. */
function ordered(start: SheetModel, inputs: SheetModel[], dashboard: SheetModel, settings?: SheetModel): SheetModel[] {
  return [start, ...inputs, dashboard, ...(settings ? [settings] : [])];
}

const KPI_COLS = 4;
function dash(spec: WorkbookSpec, sub: string, sample: string): SheetModel {
  const sh = new SheetModel("Dashboard");
  frame(sh, `${spec.businessName} · Dashboard`, sub, 12, sample, "E0A030");
  for (let c = 2; c <= 13; c++) sh.width(c, 13.5);
  sh.protected = true;
  sh.printTitleRows = { first: 1, last: 2 };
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
  const SAMPLE = "";
  const monthStart = (() => { const d = new Date(spec.builtAt); return serial(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString()); })();
  // ---- Settings (reference lists, kept whole)
  const settings = new SheetModel("Settings");
  frame(settings, "Settings & lists", "Target margin, unit conversions and dropdown lists used across the workbook", 9, null, "8A8F98");
  settings.set(5, 2, "Target gross margin", S.bodyBold);
  settings.set(5, 3, 0.75, inCell(PCT));
  settings.set(5, 4, "Menu items below this margin are flagged on the Menu tab and Dashboard.", S.muted);
  settings.validations.push({ sqref: "C5", type: "decimal", operator: "between", formula1: "0", formula2: "0.99", title: "Target margin", error: "Enter a percentage between 0% and 99%.", prompt: "e.g. 75%" });
  [2, 3, 4, 5, 6, 7, 8, 9].forEach((c, i) => settings.width(c, [24, 14, 14, 3, 24, 3, 22, 3][i] ?? 10));
  addTable(settings, "tblUnits", 8, 2, [{ name: "Unit", w: 24 }, { name: "Base Unit", w: 14 }, { name: "Factor", fmt: "0.0000", w: 14 }],
    [["g", "g", 1], ["kg", "g", 1000], ["oz", "g", 28.3495], ["lb", "g", 453.592], ["ml", "ml", 1], ["L", "ml", 1000], ["fl oz", "ml", 29.5735], ["each", "each", 1], ["dozen", "each", 12]], { freeze: false, deep: 40, list: true });
  addTable(settings, "tblCats", 8, 6, [{ name: "Ingredient Category", w: 24 }], [["Coffee"], ["Dairy"], ["Bakery"], ["Pantry"], ["Packaging"], ["Other"]], { freeze: false, deep: 40, list: true });
  addTable(settings, "tblMenuCats", 8, 8, [{ name: "Menu Category", w: 22 }], [["Hot drinks"], ["Cold drinks"], ["Bakery"], ["Food"]], { freeze: false, deep: 40, list: true });
  settings.set(4, 2, "Add rows under any list to extend it. Factor = how many base units (g, ml or each) one of the unit contains.", S.muted);
  settings.merge(4, 2, 4, 8);
  settings.heights.set(4, 20);

  const EX = "Example rows are made up — type your own data over them, then add more rows underneath.";
  // ---- Ingredients (first input tab)
  const ing = new SheetModel("Ingredients");
  frame(ing, "1 · Ingredients: what you buy", `One row per thing you buy, at the price per pack. ${EX}`, 11, SAMPLE);
  const I = "tblIngredients";
  const ingT = addTable(ing, I, 4, 2, [
    { name: "Ingredient ID", w: 13, hint: "short code, e.g. I-003" }, { name: "Ingredient", w: 26, hint: "name, e.g. Oat milk" }, { name: "Category", w: 14, hint: "dropdown" },
    { name: "Pack Size", fmt: DEC, w: 11, hint: "number, e.g. 1" }, { name: "Pack Unit", w: 11, hint: "dropdown: g, kg, ml, L, each" },
    { name: "Pack Cost", fmt: MONEY, w: 12, hint: "$ per pack, e.g. 24.00" }, { name: "Supplier", w: 18, hint: "optional" },
    { name: "Base Unit", calc: `IFERROR(INDEX(${tc("tblUnits", "Base Unit")},MATCH(${tr(I, "Pack Unit")},${tc("tblUnits", "Unit")},0)),"")`, w: 10, h: "center", hint: "g, ml or each" },
    { name: "Base Units per Pack", calc: `IFERROR(${tr(I, "Pack Size")}*INDEX(${tc("tblUnits", "Factor")},MATCH(${tr(I, "Pack Unit")},${tc("tblUnits", "Unit")},0)),0)`, fmt: "#,##0.0", w: 14, hint: "e.g. 1 kg = 1,000 g" },
    { name: "Cost per Base Unit", calc: `IF(${tr(I, "Base Units per Pack")}>0,${tr(I, "Pack Cost")}/${tr(I, "Base Units per Pack")},0)`, fmt: UNITCOST, w: 14, hint: "$ per g, ml or each" },
    { name: "Check", calc: `IF(${tr(I, "Ingredient ID")}="","Missing ID",IF(COUNTIF(${tc(I, "Ingredient ID")},${tr(I, "Ingredient ID")})>1,"Duplicate ID",IF(${tr(I, "Base Units per Pack")}<=0,"Check pack size/unit",IF(N(${tr(I, "Pack Cost")})<=0,"Missing cost","OK"))))`, w: 18, hint: "OK or what to fix" },
  ], [
    ["I-001", "Espresso beans", "Coffee", 1, "kg", 24, "Local roaster"],
    ["I-002", "Whole milk", "Dairy", 4, "L", 5.6, "Dairy co-op"],
  ]);
  listDV(ing, ingT, "Category", "lstCategories", "category");
  listDV(ing, ingT, "Pack Unit", "lstUnits", "unit");
  numDV(ing, ingT, "Pack Size", "Pack size");
  numDV(ing, ingT, "Pack Cost", "Pack cost");
  checkCF(ing, ingT, "Check");

  // ---- Menu
  const menu = new SheetModel("Menu");
  frame(menu, "2 · Menu: what you sell", `One row per menu item with its price. Cost and margin come from the Recipes tab. ${EX}`, 13, SAMPLE);
  const M = "tblMenu";
  const ok = `${tr(M, "Check")}="OK"`;
  const menuT = addTable(menu, M, 4, 2, [
    { name: "Item ID", w: 11, hint: "short code, e.g. M-003" }, { name: "Menu Item", w: 26, hint: "name, e.g. Oat Latte" }, { name: "Category", w: 13, hint: "dropdown" },
    { name: "Batch Yield", fmt: INT, w: 11, hint: "portions per recipe, e.g. 1" }, { name: "Menu Price", fmt: MONEY, w: 12, hint: "$ you charge, e.g. 4.50" },
    { name: "Batch Cost", calc: `SUMIFS(${tc("tblRecipes", "Line Cost")},${tc("tblRecipes", "Menu Item ID")},${tr(M, "Item ID")})`, fmt: MONEY, w: 12, hint: "$ from Recipes" },
    { name: "Cost per Portion", calc: `IF(${tr(M, "Batch Yield")}>0,${tr(M, "Batch Cost")}/${tr(M, "Batch Yield")},0)`, fmt: MONEY, w: 12, hint: "$" },
    { name: "Gross Profit", calc: `IF(${ok},${tr(M, "Menu Price")}-${tr(M, "Cost per Portion")},"")`, fmt: MONEY, w: 12, hint: "$ per portion" },
    { name: "Margin %", calc: `IF(${ok},${tr(M, "Gross Profit")}/${tr(M, "Menu Price")},"")`, fmt: PCT, w: 10, hint: "%" },
    { name: "Status", calc: `IF(${tr(M, "Check")}<>"OK","Check inputs",IF(${tr(M, "Margin %")}>=TargetMargin,"On target","Below target"))`, w: 13, h: "center", hint: "vs target on Settings" },
    { name: "Suggested Price", calc: `IF(AND(${ok},TargetMargin<1),${tr(M, "Cost per Portion")}/(1-TargetMargin),"")`, fmt: MONEY, w: 12, hint: "$ to hit target" },
    { name: "Margin Rank", calc: `IF(${ok},COUNTIFS(${tc(M, "Check")},"OK",${tc(M, "Margin %")},"<"&${tr(M, "Margin %")})+COUNTIFS(INDEX(${tc(M, "Check")},1):${tr(M, "Check")},"OK",INDEX(${tc(M, "Margin %")},1):${tr(M, "Margin %")},${tr(M, "Margin %")}),"")`, fmt: INT, w: 9, h: "center", hint: "1 = lowest" },
    { name: "Check", calc: `IF(${tr(M, "Item ID")}="","Missing ID",IF(COUNTIF(${tc(M, "Item ID")},${tr(M, "Item ID")})>1,"Duplicate ID",IF(N(${tr(M, "Batch Yield")})<=0,"Yield must be above 0",IF(N(${tr(M, "Menu Price")})<=0,"Enter a price",IF(${tr(M, "Batch Cost")}<=0,"No recipe lines","OK")))))`, w: 20, hint: "OK or what to fix" },
  ], [
    ["M-001", "Double Espresso", "Hot drinks", 1, 3.5],
    ["M-002", "Kids Steamed Milk", "Hot drinks", 1, 2.5],
  ]);
  listDV(menu, menuT, "Category", "lstMenuCats", "menu category");
  numDV(menu, menuT, "Batch Yield", "Batch yield", 0);
  numDV(menu, menuT, "Menu Price", "Menu price", 0);
  cfText(menu, menuT, "Status", "Below target", AMBER);
  cfText(menu, menuT, "Status", "On target", GOOD);
  cfText(menu, menuT, "Status", "Check inputs", RED);
  checkCF(menu, menuT, "Check");

  // ---- Recipes
  const rec = new SheetModel("Recipes");
  frame(rec, "3 · Recipes: what goes into each item", `One row per ingredient in a menu item, using the IDs from the Menu and Ingredients tabs. ${EX}`, 10, SAMPLE);
  const R = "tblRecipes";
  const mi = `MATCH(${tr(R, "Ingredient ID")},${tc("tblIngredients", "Ingredient ID")},0)`;
  const mu = `MATCH(${tr(R, "Unit")},${tc("tblUnits", "Unit")},0)`;
  const recT = addTable(rec, R, 4, 2, [
    { name: "Menu Item ID", w: 13, hint: "from Menu, e.g. M-001" }, { name: "Ingredient ID", w: 13, hint: "from Ingredients, e.g. I-001" },
    { name: "Quantity", fmt: "#,##0.##", w: 11, hint: "per batch, e.g. 18" }, { name: "Unit", w: 9, hint: "dropdown, e.g. g" },
    { name: "Menu Item", calc: `IFERROR(INDEX(${tc(M, "Menu Item")},MATCH(${tr(R, "Menu Item ID")},${tc(M, "Item ID")},0)),"Unknown item")`, w: 24, hint: "looked up" },
    { name: "Ingredient", calc: `IFERROR(INDEX(${tc(I, "Ingredient")},${mi}),"Unknown ingredient")`, w: 22, hint: "looked up" },
    { name: "Base Quantity", calc: `IFERROR(${tr(R, "Quantity")}*INDEX(${tc("tblUnits", "Factor")},${mu}),0)`, fmt: "#,##0.0", w: 13, hint: "g, ml or each" },
    { name: "Line Cost", calc: `IF(${tr(R, "Check")}="OK",${tr(R, "Base Quantity")}*INDEX(${tc(I, "Cost per Base Unit")},${mi}),0)`, fmt: UNITCOST, w: 12, hint: "$" },
    { name: "Check", calc: `IF(ISNA(${mi}),"Unknown ingredient ID",IF(ISNA(${mu}),"Unknown unit",IF(INDEX(${tc("tblUnits", "Base Unit")},${mu})<>INDEX(${tc(I, "Base Unit")},${mi}),"Unit type mismatch",IF(ISNA(MATCH(${tr(R, "Menu Item ID")},${tc(M, "Item ID")},0)),"Unknown menu item","OK"))))`, w: 20, hint: "OK or what to fix" },
  ], [
    ["M-001", "I-001", 18, "g"],
    ["M-002", "I-002", 240, "ml"],
  ]);
  listDV(rec, recT, "Unit", "lstUnits", "unit");
  listDV(rec, recT, "Menu Item ID", "lstMenuIds", "menu item ID");
  listDV(rec, recT, "Ingredient ID", "lstIngredientIds", "ingredient ID");
  numDV(rec, recT, "Quantity", "Quantity");
  checkCF(rec, recT, "Check");

  // ---- Stock
  const stock = new SheetModel("Stock");
  frame(stock, "4 · Weekly stock count", `Count what is on the shelf in g, ml or each. A row flips to REORDER at or under its reorder point. ${EX}`, 14, SAMPLE);
  const K = "tblStock";
  const ks = `MATCH(${tr(K, "Ingredient ID")},${tc(I, "Ingredient ID")},0)`;
  const stockT = addTable(stock, K, 4, 2, [
    { name: "Ingredient ID", w: 13, hint: "from Ingredients, e.g. I-001" }, { name: "On Hand", fmt: "#,##0.##", w: 11, hint: "g, ml or each, e.g. 2400" },
    { name: "Reorder Point", fmt: "#,##0.##", w: 12, hint: "same unit, e.g. 3000" }, { name: "Par Level", fmt: "#,##0.##", w: 11, hint: "full stock, e.g. 6000" },
    { name: "Last Counted", fmt: DATE, w: 13, hint: "date, e.g. 2026-12-01" },
    { name: "Ingredient", calc: `IFERROR(INDEX(${tc(I, "Ingredient")},${ks}),"Unknown ingredient")`, w: 22, hint: "looked up" },
    { name: "Category", calc: `IFERROR(INDEX(${tc(I, "Category")},${ks}),"")`, w: 12, hint: "looked up" },
    { name: "Base Unit", calc: `IFERROR(INDEX(${tc(I, "Base Unit")},${ks}),"")`, w: 9, h: "center", hint: "unit to count in" },
    { name: "Reorder Flag", calc: `IF(ISNA(${ks}),"CHECK ID",IF(COUNTIF(${tc(K, "Ingredient ID")},${tr(K, "Ingredient ID")})>1,"DUPLICATE",IF(N(${tr(K, "On Hand")})<=N(${tr(K, "Reorder Point")}),"REORDER","OK")))`, w: 13, h: "center", hint: "REORDER or OK" },
    { name: "Order Qty", calc: `IF(${tr(K, "Reorder Flag")}="REORDER",MAX(0,N(${tr(K, "Par Level")})-N(${tr(K, "On Hand")})),0)`, fmt: "#,##0.##", w: 11, hint: "up to par" },
    { name: "Packs to Order", calc: `IFERROR(ROUNDUP(${tr(K, "Order Qty")}/INDEX(${tc(I, "Base Units per Pack")},${ks}),0),0)`, fmt: INT, w: 11, hint: "whole packs" },
    { name: "Est Order Cost", calc: `IFERROR(${tr(K, "Packs to Order")}*INDEX(${tc(I, "Pack Cost")},${ks}),0)`, fmt: MONEY, w: 13, hint: "$" },
    { name: "Stock Value", calc: `IFERROR(N(${tr(K, "On Hand")})*INDEX(${tc(I, "Cost per Base Unit")},${ks}),0)`, fmt: MONEY, w: 12, hint: "$ on the shelf" },
    { name: "Reorder No", calc: `IF(${tr(K, "Reorder Flag")}="REORDER",COUNTIF(INDEX(${tc(K, "Reorder Flag")},1):${tr(K, "Reorder Flag")},"REORDER"),"")`, fmt: INT, w: 10, h: "center", hint: "for Dashboard list" },
  ], [
    ["I-001", 2400, 3000, 6000, serial(spec.builtAt, -1)],
    ["I-002", 9000, 6000, 20000, serial(spec.builtAt, -1)],
  ]);
  listDV(stock, stockT, "Ingredient ID", "lstIngredientIds", "ingredient ID");
  numDV(stock, stockT, "On Hand", "On hand");
  numDV(stock, stockT, "Reorder Point", "Reorder point");
  numDV(stock, stockT, "Par Level", "Par level");
  dateDV(stock, stockT, "Last Counted");
  cfText(stock, stockT, "Reorder Flag", "REORDER", RED);
  cfText(stock, stockT, "Reorder Flag", "OK", GOOD);
  cfText(stock, stockT, "Reorder Flag", "CHECK ID", AMBER);
  cfText(stock, stockT, "Reorder Flag", "DUPLICATE", AMBER);

  // ---- Monthly Sales
  const sales = new SheetModel("Monthly Sales");
  frame(sales, "5 · Monthly sales", `One row per menu item per month: how many you sold. Revenue, food cost and profit calculate from the Menu tab. ${EX}`, 11, SAMPLE);
  const Z = "tblSales";
  const zm = `MATCH(${tr(Z, "Item ID")},${tc(M, "Item ID")},0)`;
  const salesT = addTable(sales, Z, 4, 2, [
    { name: "Month", fmt: "mmm yyyy", w: 12, hint: "any date in the month, e.g. 2026-12-01" }, { name: "Item ID", w: 11, hint: "from Menu, e.g. M-001" },
    { name: "Units Sold", fmt: INT, w: 11, hint: "count, e.g. 420" },
    { name: "Menu Item", calc: `IFERROR(INDEX(${tc(M, "Menu Item")},${zm}),"Unknown item")`, w: 22, hint: "looked up" },
    { name: "Menu Price", calc: `IFERROR(INDEX(${tc(M, "Menu Price")},${zm}),0)`, fmt: MONEY, w: 12, hint: "$ from Menu" },
    { name: "Revenue", calc: `N(${tr(Z, "Units Sold")})*${tr(Z, "Menu Price")}`, fmt: MONEY, w: 12, hint: "$ units × price" },
    { name: "Food Cost", calc: `IFERROR(N(${tr(Z, "Units Sold")})*INDEX(${tc(M, "Cost per Portion")},${zm}),0)`, fmt: MONEY, w: 12, hint: "$ units × cost" },
    { name: "Gross Profit", calc: `${tr(Z, "Revenue")}-${tr(Z, "Food Cost")}`, fmt: MONEY, w: 12, hint: "$" },
    { name: "Month Start", calc: `IF(ISNUMBER(${tr(Z, "Month")}),DATE(YEAR(${tr(Z, "Month")}),MONTH(${tr(Z, "Month")}),1),"")`, fmt: "mmm yyyy", w: 11, hint: "for Dashboard" },
    { name: "Check", calc: `IF(NOT(ISNUMBER(${tr(Z, "Month")})),"Enter a date",IF(ISNA(${zm}),"Unknown item ID",IF(N(${tr(Z, "Units Sold")})<0,"Units below 0","OK")))`, w: 16, hint: "OK or what to fix" },
  ], [
    [monthStart, "M-001", 420],
    [monthStart, "M-002", 85],
  ]);
  dateDV(sales, salesT, "Month");
  listDV(sales, salesT, "Item ID", "lstMenuIds", "menu item ID");
  numDV(sales, salesT, "Units Sold", "Units sold");
  checkCF(sales, salesT, "Check");

  // ---- Dashboard
  const d = dash(spec, "Live summary of your Ingredients, Menu, Recipes, Stock and Monthly Sales tabs", SAMPLE);
  d.set(3, 2, "Month to show", { bold: true, color: GREEN, h: "right" });
  d.merge(3, 2, 3, 4);
  d.set(3, 5, monthStart, { ...inCell("mmm yyyy", "center"), bold: true });
  d.merge(3, 5, 3, 6);
  d.set(3, 7, "YOU TYPE: any date in the month, e.g. 2026-11-01", S.muted);
  d.merge(3, 7, 3, 12);
  d.heights.set(3, 24);
  d.validations.push({ sqref: "E3", type: "date", operator: "greaterThanOrEqual", formula1: "36526", title: "Month to show", error: "Enter a date in the month you want to see, e.g. 2026-11-01.", prompt: "Type any date in the month to show." });
  const SM = "DATE(YEAR(SelectedMonth),MONTH(SelectedMonth),1)";
  const mRev = `SUMIFS(${tc(Z, "Revenue")},${tc(Z, "Month Start")},${SM})`;
  kpi(d, 0, "Sales revenue (month)", mRev, MONEY0, "Monthly Sales, month above");
  kpi(d, 1, "Gross profit (month)", `SUMIFS(${tc(Z, "Gross Profit")},${tc(Z, "Month Start")},${SM})`, MONEY0, "revenue minus food cost");
  kpi(d, 2, "Units sold (month)", `SUMIFS(${tc(Z, "Units Sold")},${tc(Z, "Month Start")},${SM})`, INT, "all menu items");
  kpi(d, 3, "Food cost % (month)", `IFERROR(SUMIFS(${tc(Z, "Food Cost")},${tc(Z, "Month Start")},${SM})/${mRev},0)`, PCT, "food cost ÷ revenue");
  kpi(d, 4, "Menu items costed", `COUNTIF(${tc(M, "Check")},"OK")`, INT, "items with recipe, yield and price");
  kpi(d, 5, "Average gross margin", `IFERROR(AVERAGEIFS(${tc(M, "Margin %")},${tc(M, "Check")},"OK"),0)`, PCT, "simple average of costed items");
  kpi(d, 6, "Best margin item", `IFERROR(INDEX(${tc(M, "Menu Item")},MATCH(COUNT(${tc(M, "Margin Rank")}),${tc(M, "Margin Rank")},0)),"n/a")`, undefined, "highest gross margin %");
  kpi(d, 7, "Items below target", `COUNTIF(${tc(M, "Status")},"Below target")`, INT, "vs target margin on Settings");
  kpi(d, 8, "Ingredients to reorder", `COUNTIF(${tc(K, "Reorder Flag")},"REORDER")`, INT, "at or under reorder point");
  kpi(d, 9, "Estimated reorder spend", `SUM(${tc(K, "Est Order Cost")})`, MONEY0, "whole packs, topping up to par");
  kpi(d, 10, "Stock value on hand", `SUM(${tc(K, "Stock Value")})`, MONEY0, "at current pack costs");
  kpi(d, 11, "Data checks to fix", `${flagged(M)}+${flagged(I)}+${flagged(R)}+${flagged(Z)}`, INT, "rows flagged in a Check column");
  const LR = 18;
  const reorderRows = [1, 2, 3, 4, 5].map((k) => [
    `IFERROR(INDEX(${tc(K, "Ingredient")},MATCH(${k},${tc(K, "Reorder No")},0)),"${k === 1 ? "Nothing to reorder" : ""}")`,
    `IFERROR(INDEX(${tc(K, "Packs to Order")},MATCH(${k},${tc(K, "Reorder No")},0)),"")`,
    `IFERROR(INDEX(${tc(K, "Est Order Cost")},MATCH(${k},${tc(K, "Reorder No")},0)),"")`,
  ]);
  listBlock(d, LR, 2, "Reorder now (first 5 flagged)", ["Ingredient", "Packs", "Est. cost"], [3, 1, 2], reorderRows, [undefined, INT, MONEY]);
  const lowRows = [1, 2, 3].map((k) => [
    `IFERROR(INDEX(${tc(M, "Menu Item")},MATCH(${k},${tc(M, "Margin Rank")},0)),"")`,
    `IFERROR(INDEX(${tc(M, "Margin %")},MATCH(${k},${tc(M, "Margin Rank")},0)),"")`,
    `IFERROR(INDEX(${tc(M, "Suggested Price")},MATCH(${k},${tc(M, "Margin Rank")},0)),"")`,
  ]);
  listBlock(d, LR, 8, "Lowest margins (3)", ["Menu item", "Margin", "Price for target"], [3, 1, 2], lowRows, [undefined, PCT, MONEY]);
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
  d.charts = [
    { type: "bar", title: "Gross margin % by menu item", cat: menuT.range("Menu Item"), series: [{ name: "Margin %", val: menuT.range("Margin %"), color: "2E6F5E" }], fmt: "0%", labels: true, from: { col: 1, row: 26 }, to: { col: 7, row: 44 } },
    { type: "col", title: "Revenue vs food cost by sales row", cat: salesT.range("Menu Item"), series: [{ name: "Revenue", val: salesT.range("Revenue"), color: "2E6F5E" }, { name: "Food cost", val: salesT.range("Food Cost"), color: "E0A030" }], fmt: '"$"#,##0', from: { col: 7, row: 26 }, to: { col: 13, row: 44 } },
    { type: "doughnut", title: "Stock value by category", cat: `${dn}!$B$${supportRow + 2}:$B$${supportRow + 7}`, series: [{ name: "Stock value", val: `${dn}!$D$${supportRow + 2}:$D$${supportRow + 7}` }], points: 6, labels: true, from: { col: 1, row: 45 }, to: { col: 7, row: 63 } },
    { type: "bar", title: "Estimated reorder cost by ingredient", cat: stockT.range("Ingredient"), series: [{ name: "Est. reorder cost", val: stockT.range("Est Order Cost"), color: "C8553D" }], fmt: '"$"0', from: { col: 7, row: 45 }, to: { col: 13, row: 63 } },
  ];
  d.set(25, 2, "Charts", S.h2);
  for (let c = 3; c <= 13; c++) d.set(25, c, null, S.h2);

  const start = startSheet(spec, {
    first: { name: "Ingredients", what: "List what you buy and what each pack costs." },
    then: [
      { name: "Menu", what: "Each menu item and its price." },
      { name: "Recipes", what: "How much of each ingredient goes into each item (use the IDs, e.g. M-001 + I-001)." },
      { name: "Stock", what: "This week's count, reorder point and par level for each ingredient." },
      { name: "Monthly Sales", what: "Units sold per item per month." },
    ],
    dashboard: "Pick the month at the top. Sales, profit, margins, what to reorder and charts update by themselves.",
    settings: "Target margin, units and dropdown lists. Change only if you need to.",
  });
  const all = ordered(start, [ing, menu, rec, stock, sales], d, settings);
  resolveTableRefs(all);
  return writeXlsx(all, {
    title: spec.title,
    names: [
      { name: "TargetMargin", ref: "Settings!$C$5" },
      { name: "SelectedMonth", ref: "Dashboard!$E$3" },
      { name: "lstUnits", ref: "Settings!$B$9:$B$40" },
      { name: "lstCategories", ref: "Settings!$F$9:$F$40" },
      { name: "lstMenuCats", ref: "Settings!$H$9:$H$40" },
      { name: "lstMenuIds", ref: "Menu!$B$5:$B$500" },
      { name: "lstIngredientIds", ref: "Ingredients!$B$5:$B$500" },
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
  const team = addTable(settings, "tblTeam", 8, 2, [{ name: "Technician", w: 24 }, { name: "Hourly Cost", fmt: MONEY, w: 16 }], [["Alex Rivera", 38], ["Sam Okafor", 34], ["Jordan Lee", 42]], { freeze: false, deep: 40, list: true });
  numDV(settings, team, "Hourly Cost", "Hourly cost");
  const stat = addTable(settings, "tblStatus", 8, 5, [{ name: "Status", w: 22 }, { name: "Open", w: 10, h: "center" }], [["Quoted", "Yes"], ["Booked", "Yes"], ["In Progress", "Yes"], ["Completed", "No"], ["Invoiced", "No"], ["Cancelled", "No"]], { freeze: false, deep: 40, list: true });
  settings.validations.push({ sqref: `F${stat.first}:F40`, type: "list", formula1: '"Yes,No"', title: "Open", error: "Choose Yes or No." });
  const svc = addTable(settings, "tblServices", 8, 8, [{ name: "Service", w: 22 }], [["Repair call-out"], ["Installation"], ["Maintenance visit"], ["Inspection"], ["Project"]], { freeze: false, deep: 40, list: true });
  settings.set(4, 2, "Add rows under any list to extend it. 'Open = Yes' statuses count as active work on the dashboard.", S.muted);
  settings.merge(4, 2, 4, 8);

  const jobs = new SheetModel("Jobs");
  frame(jobs, "1 · Jobs: one row per job", "Type each job in a row. Costs, profit, margin and due-date flags calculate by themselves. Example rows are made up — type your own data over them, then add more rows underneath.", 18, SAMPLE);
  const J = "tblJobs";
  const rowsJ: (string | number | null)[][] = [
    ["J-1001", "Maple Dental", "Installation", "Alex Rivera", "In Progress", 2400, 14, 780, asOf + 3, "Phase 1 of 2"],
    ["J-1002", "Rivera Household", "Repair call-out", "Sam Okafor", "Booked", 380, 3, 45, asOf + 1, "Leaking valve"],
  ];
  const AS = "AsOfDate";
  const jobsT = addTable(jobs, J, 4, 2, [
    { name: "Job ID", w: 10, hint: "short code, e.g. J-1003" }, { name: "Client", w: 22, hint: "name, e.g. Lakeview Clinic" }, { name: "Service", w: 18, hint: "dropdown" }, { name: "Technician", w: 15, hint: "dropdown (from Settings)" }, { name: "Status", w: 13, hint: "dropdown" },
    { name: "Quote", fmt: MONEY, w: 11, hint: "$ quoted, e.g. 650" }, { name: "Hours", fmt: "#,##0.0", w: 8, hint: "est. hours, e.g. 5" }, { name: "Parts Cost", fmt: MONEY, w: 11, hint: "$, e.g. 80" }, { name: "Due Date", fmt: DATE, w: 12, hint: "date, e.g. 2026-12-15" }, { name: "Notes", w: 22, hint: "optional" },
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

  const d = dash(spec, "Live summary of the Jobs sheet and team workload", SAMPLE);
  kpi(d, 0, "Open jobs", `COUNTIF(${tc(J, "Open")},"Yes")`, INT, "quoted, booked or in progress");
  kpi(d, 1, "Overdue jobs", `COUNTIF(${tc(J, "Flag")},"Overdue")`, INT, "open and past due date");
  kpi(d, 2, "Due in 7 days", `COUNTIF(${tc(J, "Flag")},"Due soon")`, INT, "open, due within a week");
  kpi(d, 3, "Open pipeline value", `SUMIFS(${tc(J, "Quote")},${tc(J, "Open")},"Yes")`, MONEY0, "sum of open quotes");
  kpi(d, 4, "Invoiced revenue", `SUMIFS(${tc(J, "Quote")},${tc(J, "Status")},"Invoiced")`, MONEY0, "jobs marked Invoiced");
  kpi(d, 5, "Profit on finished jobs", `SUMIFS(${tc(J, "Profit")},${tc(J, "Status")},"Completed")+SUMIFS(${tc(J, "Profit")},${tc(J, "Status")},"Invoiced")`, MONEY0, "completed and invoiced");
  kpi(d, 6, "Average margin", `IFERROR(AVERAGEIFS(${tc(J, "Margin %")},${tc(J, "Check")},"OK",${tc(J, "Status")},"<>Cancelled"),0)`, PCT, "excludes cancelled jobs");
  kpi(d, 7, "Open labour hours", `SUMIFS(${tc(J, "Hours")},${tc(J, "Open")},"Yes")`, "#,##0.0", "estimated hours still to deliver");
  kpi(d, 8, "Data checks to fix", flagged(J), INT, "rows flagged in the Check column");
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

  const start = startSheet(spec, {
    first: { name: "Jobs", what: "One row per job: client, service, technician, status, quote, hours, parts and due date." },
    then: [],
    dashboard: "Open jobs, overdue jobs, pipeline value, profit and charts update by themselves.",
    settings: "Your technicians and hourly costs, statuses and service types. Add your team here first if the names differ.",
  });
  const all = ordered(start, [jobs], d, settings);
  resolveTableRefs(all);
  return writeXlsx(all, {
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
      const o = addTable(settings, tblName, 6, listCol, [{ name: colHeader, w: 24 }], c.options.map((x) => [x]), { freeze: false, deep: 40, list: true });
      const nm = `lst${ti + 1}x${listCol}`;
      names.push({ name: nm, ref: `Settings!$${colL(listCol)}$7:$${colL(listCol)}$40` });
      listFor.set(`${ti}:${c.header}`, nm);
      void o;
      listCol += 2;
    });
  });
  settings.set(4, 2, "Add rows under a list to add more dropdown choices.", S.muted);
  const hasLists = listCol > 2;
  /** One plain line about what a table is for. Never a bare column count — that reads as unfinished. */
  const purposeOf = (t: CustomTable): string => {
    const p = (t.purpose || "").replace(/\s+/g, " ").trim();
    if (p) return p.length > 140 ? `${p.slice(0, 137).trimEnd()}…` : p;
    const cols = t.columns.map((c) => c.header).filter(Boolean);
    return `Track ${cols.slice(0, 4).join(", ")}${cols.length > 4 ? ", and more" : ""}.`;
  };
  tables.forEach((t, ti) => {
    const sh = new SheetModel(t.name);
    frame(sh, `${ti + 1} · ${t.name}`, `${sentence(purposeOf(t))} Example rows are made up — type your own data over them, then add more rows underneath.`.slice(0, 240), Math.max(4, t.columns.length), SAMPLE);
    let base = "tbl" + (t.name.replace(/[^A-Za-z0-9]/g, "") || "Data").slice(0, 20);
    if (/^\d/.test(base)) base = "t" + base;
    let tn = base;
    let n = 2;
    while (usedTbl.has(tn.toLowerCase())) tn = `${base}${n++}`;
    usedTbl.add(tn.toLowerCase());
    const HINT: Record<string, string> = { currency: "$ amount, e.g. 12.50", number: "number, e.g. 10", percent: "%, e.g. 25%", date: "date, e.g. 2026-12-01", list: "dropdown", text: "text" };
    const cols: Col[] = t.columns.map((c) => ({
      name: c.header,
      fmt: c.type === "currency" ? MONEY : c.type === "percent" ? PCT : c.type === "date" ? DATE : c.type === "number" ? "#,##0.##" : undefined,
      w: c.type === "text" ? 24 : c.type === "date" ? 13 : 15,
      calc: c.calc ? `IFERROR(${c.calc.replace(/\[\[(\d+)\]\]/g, (_, i: string) => tr(tn, t.columns[Number(i)]!.header))},"")` : undefined,
      hint: c.calc ? "calculated from this row" : HINT[c.type],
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
      if (c.calc) return;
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
    sheets.push(sh);
    outs.push({ t, out, name: t.name, sh, tbl: tn });
  });
  const d = dash(spec, "Live totals and charts from your data sheets", SAMPLE);
  let k = 0;
  const sumCols: { tbl: string; col: string; label: string; fmt: string | undefined; avg?: boolean }[] = [];
  for (const o of outs) {
    if (k >= 8) break;
    kpi(d, k++, `${o.t.name} records`.slice(0, 40), rowsWithData(o.tbl, o.t.columns), INT, `rows in ${o.t.name}`);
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
      d.formula(sr + 1 + j, 4, rowsWithData(o.tbl, o.t.columns), { size: 10, fmt: INT });
    });
    charts.push({ type: "col", title: "Records per sheet", cat: `${dn}!$B$${sr + 1}:$B$${sr + outs.length}`, series: [{ name: "Records", val: `${dn}!$D$${sr + 1}:$D$${sr + outs.length}` }], labels: true, fmt: "0", from: { col: 1, row: chartTop }, to: { col: 7, row: chartTop + 18 } });
  }
  d.charts = charts;
  const what = (o: (typeof outs)[number]) => purposeOf(o.t);
  const start = startSheet(spec, {
    first: { name: outs[0]!.name, what: what(outs[0]!) },
    then: outs.slice(1).map((o) => ({ name: o.name, what: what(o) })),
    dashboard: "Record counts, totals and charts update by themselves as you add or change rows.",
    settings: hasLists ? "Dropdown lists used by the input tabs. Add a row under a list to add a choice." : undefined,
  });
  const all = ordered(start, sheets, d, hasLists ? settings : undefined);
  resolveTableRefs(all);
  return writeXlsx(all, { title: spec.title, names });
}

/** The tabs each workbook type must contain, in order. Checked against the written file before it is offered. */
export function expectedSheets(spec: WorkbookSpec): string[] {
  if (spec.archetype === "recipe") return [START, "Ingredients", "Menu", "Recipes", "Stock", "Monthly Sales", "Dashboard", "Settings"];
  if (spec.archetype === "jobs") return [START, "Jobs", "Dashboard", "Settings"];
  const custom = spec.custom ?? [];
  return [START, ...custom.map((t) => t.name), "Dashboard", ...(custom.some((t) => t.columns.some((c) => c.type === "list" && c.options?.length)) ? ["Settings"] : [])];
}

export async function buildWorkbook(spec: WorkbookSpec): Promise<{ bytes: Uint8Array; sheets: string[] }> {
  const problems = validateSpec(spec);
  if (problems.length) throw new Error(problems.map((p) => p.message).join(" "));
  const bytes = spec.archetype === "recipe" ? await recipeWorkbook(spec) : spec.archetype === "jobs" ? await jobsWorkbook(spec) : await customWorkbook(spec);
  const JSZip = (await import("jszip")).default;
  const z = await JSZip.loadAsync(bytes);
  const wb = await z.file("xl/workbook.xml")!.async("string");
  const sheets = [...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => (m[1] ?? "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  const want = expectedSheets(spec);
  if (sheets.join("\n") !== want.join("\n"))
    throw new Error(`The written workbook did not match the ${ARCHETYPE_LABEL[spec.archetype]} you chose (expected tabs: ${want.join(", ")}; got: ${sheets.join(", ")}). Nothing was offered for download.`);
  return { bytes, sheets };
}
