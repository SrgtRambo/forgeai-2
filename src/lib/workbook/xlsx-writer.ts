// Deterministic, dependency-light .xlsx writer (OOXML written by hand on top of JSZip).
// Only trusted workbook logic calls `formula()`; every other cell is written as a literal
// shared string or number. No macros, external links, connections or hyperlinks to URLs.
import JSZip from "jszip";

export function colName(n: number): string {
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
export const ref = (row: number, col: number) => `${colName(col)}${row}`;
const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export interface StyleDef {
  bold?: boolean;
  italic?: boolean;
  color?: string; // font rgb, no #
  size?: number;
  fill?: string;
  border?: "thin" | "bottom" | "box";
  borderColor?: string;
  fmt?: string;
  h?: "left" | "center" | "right";
  v?: "top" | "center" | "bottom";
  wrap?: boolean;
  indent?: number;
  underline?: boolean;
  /** false = the cell stays editable when the sheet is protected. Defaults to locked. */
  locked?: boolean;
}

export interface DataValidation {
  sqref: string;
  type: "list" | "decimal" | "whole" | "date" | "custom";
  formula1: string;
  formula2?: string;
  operator?: "between" | "greaterThanOrEqual" | "greaterThan" | "lessThanOrEqual";
  title?: string;
  error?: string;
  prompt?: string;
  allowBlank?: boolean;
}
export interface CondFormat {
  sqref: string;
  kind: "expr" | "dataBar" | "colorScale";
  formula?: string;
  dxf?: { color?: string; fill?: string; bold?: boolean };
  color?: string;
}
export interface TableDef {
  name: string;
  headerRow: number;
  firstCol: number;
  columns: { name: string; formula?: string }[];
  lastRow: number;
  /** Last pre-formatted row of the table (deep rows included). */
  deep: number;
  /** True for a Settings reference list: lookups span only its actual rows, not the deep block. */
  list: boolean;
  style?: string;
}
export interface ChartDef {
  type: "col" | "bar" | "pie" | "doughnut" | "line";
  title: string;
  cat: string; // e.g. Menu!$B$6:$B$11
  series: { name: string; val: string; color?: string }[];
  points?: number; // for pie colouring
  fmt?: string;
  from: { col: number; row: number }; // 0-based
  to: { col: number; row: number };
  labels?: boolean;
}

export const PALETTE = ["2E6F5E", "E0A030", "3B6FB6", "C8553D", "7A5C99", "5BA88F", "8A8F98", "D98BA6"];

export class SheetModel {
  cells = new Map<string, { v?: string | number | boolean; f?: string; s?: StyleDef }>();
  widths = new Map<number, number>();
  heights = new Map<number, number>();
  merges: string[] = [];
  freeze?: { row: number; col?: number };
  tables: TableDef[] = [];
  validations: DataValidation[] = [];
  cfs: CondFormat[] = [];
  charts: ChartDef[] = [];
  links: { ref: string; location: string }[] = [];
  tabColor?: string;
  grid = true;
  zoom?: number;
  landscape = true;
  /** When true, the sheet is protected: formula/label cells can't be edited, input cells (locked: false) stay editable. */
  protected?: boolean;
  /** Rows repeated at the top of every printed page, e.g. the table header rows. */
  printTitleRows?: { first: number; last: number };
  /** When true, the sheet prints on a single page tall (fit to page). Use for the Start Here guide. */
  fitOnePageTall?: boolean;
  constructor(public name: string) {}
  set(row: number, col: number, v: string | number | boolean | null | undefined, s?: StyleDef) {
    const key = ref(row, col);
    if (v === null || v === undefined || v === "") {
      if (s) this.cells.set(key, { s });
      return this;
    }
    this.cells.set(key, { v, s });
    return this;
  }
  formula(row: number, col: number, f: string, s?: StyleDef) {
    this.cells.set(ref(row, col), { f: f.replace(/^=/, ""), s });
    return this;
  }
  style(row: number, col: number, s: StyleDef) {
    const k = ref(row, col);
    const c = this.cells.get(k);
    this.cells.set(k, { ...c, s });
  }
  merge(r1: number, c1: number, r2: number, c2: number) {
    this.merges.push(`${ref(r1, c1)}:${ref(r2, c2)}`);
  }
  width(col: number, w: number) {
    this.widths.set(col, w);
  }
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const RNS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const HDR = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const quoteSheet = (n: string) => `'${n.replace(/'/g, "''")}'`;

export interface BookMeta {
  title: string;
  creator?: string;
  names?: { name: string; ref: string }[];
}

export async function writeXlsx(
  sheets: SheetModel[],
  meta: BookMeta,
): Promise<Uint8Array> {
  const zip = new JSZip();
  // ---- styles registry
  const fonts: string[] = [];
  const fills: string[] = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders: string[] = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
  const numFmts = new Map<string, number>();
  const xfs: string[] = [];
  const xfIndex = new Map<string, number>();
  const idx = (arr: string[], x: string) => {
    const i = arr.indexOf(x);
    if (i >= 0) return i;
    arr.push(x);
    return arr.length - 1;
  };
  const BUILTIN: Record<string, number> = { General: 0, "0": 1, "0.00": 2, "#,##0": 3, "#,##0.00": 4, "0%": 9, "0.00%": 10 };
  const styleId = (s?: StyleDef): number => {
    const key = JSON.stringify(s ?? {});
    const cached = xfIndex.get(key);
    if (cached !== undefined) return cached;
    const d = s ?? {};
    const font = `<font>${d.bold ? "<b/>" : ""}${d.italic ? "<i/>" : ""}${d.underline ? "<u/>" : ""}<sz val="${d.size ?? 11}"/><color rgb="FF${d.color ?? "1F2937"}"/><name val="Calibri"/><family val="2"/></font>`;
    const fontId = idx(fonts, font);
    const fillId = d.fill
      ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${d.fill}"/><bgColor indexed="64"/></patternFill></fill>`)
      : 0;
    const bc = `<color rgb="FF${d.borderColor ?? "D5DBE3"}"/>`;
    const side = (n: string, on: boolean) => (on ? `<${n} style="thin">${bc}</${n}>` : `<${n}/>`);
    const borderId =
      d.border === "box" || d.border === "thin"
        ? idx(borders, `<border>${side("left", true)}${side("right", true)}${side("top", true)}${side("bottom", true)}<diagonal/></border>`)
        : d.border === "bottom"
          ? idx(borders, `<border><left/><right/><top/>${side("bottom", true)}<diagonal/></border>`)
          : 0;
    let numFmtId = 0;
    if (d.fmt) {
      if (d.fmt in BUILTIN) numFmtId = BUILTIN[d.fmt] ?? 0;
      else {
        if (!numFmts.has(d.fmt)) numFmts.set(d.fmt, 164 + numFmts.size);
        numFmtId = numFmts.get(d.fmt)!;
      }
    }
    const align =
      d.h || d.v || d.wrap || d.indent
        ? `<alignment${d.h ? ` horizontal="${d.h}"` : ""} vertical="${d.v ?? "center"}"${d.wrap ? ' wrapText="1"' : ""}${d.indent ? ` indent="${d.indent}"` : ""}/>`
        : `<alignment vertical="center"/>`;
    const protection = d.locked === false ? `<protection locked="0"/>` : "";
    const xf = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}${protection}</xf>`;
    xfs.push(xf);
    const id = xfs.length - 1;
    xfIndex.set(key, id);
    return id;
  };
  styleId({}); // xf 0 = default
  // ---- shared strings
  const sst: string[] = [];
  const sstMap = new Map<string, number>();
  let sstCount = 0;
  const sstId = (t: string) => {
    sstCount++;
    let i = sstMap.get(t);
    if (i === undefined) {
      i = sst.length;
      sst.push(t);
      sstMap.set(t, i);
    }
    return i;
  };
  // ---- dxfs
  const dxfs: string[] = [];
  const dxfId = (d: NonNullable<CondFormat["dxf"]>) => {
    const x = `<dxf><font>${d.bold ? "<b/>" : ""}${d.color ? `<color rgb="FF${d.color}"/>` : ""}</font>${d.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${d.fill}"/><bgColor rgb="FF${d.fill}"/></patternFill></fill>` : ""}</dxf>`;
    return idx(dxfs, x);
  };

  // ---- sheets
  let tableId = 0;
  let chartId = 0;
  let drawingId = 0;
  const contentOverrides: string[] = [];
  const wbSheets: string[] = [];
  const wbRels: string[] = [];
  sheets.forEach((sh, si) => {
    const n = si + 1;
    const rels: string[] = [];
    let relN = 0;
    // rows
    const byRow = new Map<number, { col: number; xml: string }[]>();
    let maxR = 1;
    let maxC = 1;
    for (const [key, c] of sh.cells) {
      const m = /^([A-Z]+)(\d+)$/.exec(key)!;
      const col = [...(m[1] ?? "")].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
      const row = Number(m[2]);
      maxR = Math.max(maxR, row);
      maxC = Math.max(maxC, col);
      const s = styleId(c.s);
      let xml: string;
      if (c.f !== undefined) xml = `<c r="${key}" s="${s}"><f>${esc(c.f)}</f></c>`;
      else if (typeof c.v === "number" && Number.isFinite(c.v)) xml = `<c r="${key}" s="${s}"><v>${c.v}</v></c>`;
      else if (typeof c.v === "boolean") xml = `<c r="${key}" s="${s}" t="b"><v>${c.v ? 1 : 0}</v></c>`;
      else if (c.v === undefined) xml = `<c r="${key}" s="${s}"/>`;
      else xml = `<c r="${key}" s="${s}" t="s"><v>${sstId(String(c.v).slice(0, 32000))}</v></c>`;
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row)!.push({ col, xml });
    }
    for (const r of sh.heights.keys()) maxR = Math.max(maxR, r);
    const rowsXml = [...byRow.keys()]
      .concat([...sh.heights.keys()].filter((r) => !byRow.has(r)))
      .sort((a, b) => a - b)
      .map((r) => {
        const cells = (byRow.get(r) ?? []).sort((a, b) => a.col - b.col).map((c) => c.xml).join("");
        const h = sh.heights.get(r);
        return `<row r="${r}"${h ? ` ht="${h}" customHeight="1"` : ""}>${cells}</row>`;
      })
      .join("");
    const pane = sh.freeze
      ? `<pane ${sh.freeze.col ? `xSplit="${sh.freeze.col}" ` : ""}ySplit="${sh.freeze.row}" topLeftCell="${ref(sh.freeze.row + 1, (sh.freeze.col ?? 0) + 1)}" activePane="${sh.freeze.col ? "bottomRight" : "bottomLeft"}" state="frozen"/>`
      : "";
    const cols = [...sh.widths.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([c, w]) => `<col min="${c}" max="${c}" width="${w}" customWidth="1"/>`)
      .join("");
    // conditional formats
    let prio = 1;
    const cfXml = sh.cfs
      .map((cf) => {
        if (cf.kind === "expr")
          return `<conditionalFormatting sqref="${cf.sqref}"><cfRule type="expression" dxfId="${dxfId(cf.dxf ?? {})}" priority="${prio++}"><formula>${esc(cf.formula)}</formula></cfRule></conditionalFormatting>`;
        if (cf.kind === "dataBar")
          return `<conditionalFormatting sqref="${cf.sqref}"><cfRule type="dataBar" priority="${prio++}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF${cf.color ?? "7FB5A5"}"/></dataBar></cfRule></conditionalFormatting>`;
        return `<conditionalFormatting sqref="${cf.sqref}"><cfRule type="colorScale" priority="${prio++}"><colorScale><cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/><color rgb="FFF4B6A8"/><color rgb="FFFFF2C2"/><color rgb="FFA9D8C4"/></colorScale></cfRule></conditionalFormatting>`;
      })
      .join("");
    const dvXml = sh.validations.length
      ? `<dataValidations count="${sh.validations.length}">${sh.validations
          .map(
            (v) =>
              `<dataValidation type="${v.type}"${v.operator ? ` operator="${v.operator}"` : ""} allowBlank="${v.allowBlank === false ? 0 : 1}" showInputMessage="${v.prompt ? 1 : 0}" showErrorMessage="1" errorStyle="stop" errorTitle="${esc(v.title ?? "Check this value")}" error="${esc(v.error ?? "That value is not allowed here.")}"${v.prompt ? ` promptTitle="${esc(v.title ?? "Input")}" prompt="${esc(v.prompt)}"` : ""} sqref="${v.sqref}"><formula1>${esc(v.formula1)}</formula1>${v.formula2 ? `<formula2>${esc(v.formula2)}</formula2>` : ""}</dataValidation>`,
          )
          .join("")}</dataValidations>`
      : "";
    const linkXml = sh.links.length
      ? `<hyperlinks>${sh.links.map((l) => `<hyperlink ref="${l.ref}" location="${esc(l.location)}"/>`).join("")}</hyperlinks>`
      : "";
    // tables
    const tableParts: string[] = [];
    for (const t of sh.tables) {
      tableId++;
      const first = ref(t.headerRow, t.firstCol);
      const last = ref(t.lastRow, t.firstCol + t.columns.length - 1);
      const txml = `${HDR}<table ${NS} id="${tableId}" name="${t.name}" displayName="${t.name}" ref="${first}:${last}" totalsRowShown="0"><autoFilter ref="${first}:${last}"/><tableColumns count="${t.columns.length}">${t.columns
        .map((c, i) =>
          c.formula
            ? `<tableColumn id="${i + 1}" name="${esc(c.name)}"><calculatedColumnFormula>${esc(c.formula)}</calculatedColumnFormula></tableColumn>`
            : `<tableColumn id="${i + 1}" name="${esc(c.name)}"/>`,
        )
        .join("")}</tableColumns><tableStyleInfo name="${t.style ?? "TableStyleLight1"}" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`;
      zip.file(`xl/tables/table${tableId}.xml`, txml);
      contentOverrides.push(`<Override PartName="/xl/tables/table${tableId}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
      relN++;
      rels.push(`<Relationship Id="rId${relN}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${tableId}.xml"/>`);
      tableParts.push(`<tablePart r:id="rId${relN}"/>`);
    }
    // charts → drawing
    let drawingTag = "";
    if (sh.charts.length) {
      drawingId++;
      const anchors: string[] = [];
      const drels: string[] = [];
      sh.charts.forEach((ch, ci) => {
        chartId++;
        zip.file(`xl/charts/chart${chartId}.xml`, chartXml(ch));
        contentOverrides.push(`<Override PartName="/xl/charts/chart${chartId}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
        drels.push(`<Relationship Id="rId${ci + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartId}.xml"/>`);
        anchors.push(
          `<xdr:twoCellAnchor><xdr:from><xdr:col>${ch.from.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.from.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${ch.to.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.to.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${ci + 2}" name="Chart ${ci + 1}" descr="${esc(ch.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ${RNS} r:id="rId${ci + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`,
        );
      });
      zip.file(
        `xl/drawings/drawing${drawingId}.xml`,
        `${HDR}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchors.join("")}</xdr:wsDr>`,
      );
      zip.file(
        `xl/drawings/_rels/drawing${drawingId}.xml.rels`,
        `${HDR}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${drels.join("")}</Relationships>`,
      );
      contentOverrides.push(`<Override PartName="/xl/drawings/drawing${drawingId}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
      relN++;
      rels.push(`<Relationship Id="rId${relN}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingId}.xml"/>`);
      drawingTag = `<drawing r:id="rId${relN}"/>`;
    }
    if (rels.length)
      zip.file(
        `xl/worksheets/_rels/sheet${n}.xml.rels`,
        `${HDR}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`,
      );
    zip.file(
      `xl/worksheets/sheet${n}.xml`,
      `${HDR}<worksheet ${NS} ${RNS}><sheetPr>${sh.tabColor ? `<tabColor rgb="FF${sh.tabColor}"/>` : ""}<pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${ref(maxR, maxC)}"/><sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ""}${sh.grid ? "" : ' showGridLines="0"'}${sh.zoom ? ` zoomScale="${sh.zoom}"` : ""}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${rowsXml}</sheetData>${sh.protected ? `<sheetProtection sheet="1" formatCells="0" formatColumns="0" formatRows="0" insertColumns="0" insertRows="0" deleteColumns="0" deleteRows="0" sort="0" autoFilter="0"/>` : ""}${sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : ""}${cfXml}${dvXml}${linkXml}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="${sh.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="${sh.fitOnePageTall ? "1" : "0"}"/>${drawingTag}${tableParts.length ? `<tableParts count="${tableParts.length}">${tableParts.join("")}</tableParts>` : ""}</worksheet>`,
    );
    contentOverrides.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    wbSheets.push(`<sheet name="${esc(sh.name)}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRels.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
  });
  const k = sheets.length;
  wbRels.push(`<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`);
  wbRels.push(`<Relationship Id="rId${k + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`);
  const names = (meta.names ?? []).map((n) => `<definedName name="${n.name}">${esc(n.ref)}</definedName>`).join("");
  const printTitles = sheets
    .map((sh, si) => (sh.printTitleRows ? `<definedName name="_xlnm.Print_Titles" localSheetId="${si}">${quoteSheet(sh.name)}!$${sh.printTitleRows.first}:$${sh.printTitleRows.last}</definedName>` : ""))
    .join("");
  zip.file(
    "xl/workbook.xml",
    `${HDR}<workbook ${NS} ${RNS}><workbookPr defaultThemeVersion="124226"/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000" activeTab="0"/></bookViews><sheets>${wbSheets.join("")}</sheets>${names || printTitles ? `<definedNames>${names}${printTitles}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  zip.file("xl/_rels/workbook.xml.rels", `${HDR}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join("")}</Relationships>`);
  zip.file(
    "xl/styles.xml",
    `${HDR}<styleSheet ${NS}>${numFmts.size ? `<numFmts count="${numFmts.size}">${[...numFmts].map(([c, i]) => `<numFmt numFmtId="${i}" formatCode="${esc(c)}"/>`).join("")}</numFmts>` : ""}<fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="${borders.length}">${borders.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${dxfs.length}">${dxfs.join("")}</dxfs></styleSheet>`,
  );
  zip.file(
    "xl/sharedStrings.xml",
    `${HDR}<sst ${NS} count="${sstCount}" uniqueCount="${sst.length}">${sst.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join("")}</sst>`,
  );
  zip.file(
    "[Content_Types].xml",
    `${HDR}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${contentOverrides.join("")}</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `${HDR}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
  );
  zip.file(
    "docProps/core.xml",
    `${HDR}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title)}</dc:title><dc:creator>${esc(meta.creator ?? "Forge AI")}</dc:creator></cp:coreProperties>`,
  );
  zip.file(
    "docProps/app.xml",
    `${HDR}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Forge AI</Application></Properties>`,
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

function chartXml(ch: ChartDef): string {
  const C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const txt = (sz: number, b = 0, color = "374151") => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="${b}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  const fill = (c: string) => `<c:spPr><a:solidFill><a:srgbClr val="${c}"/></a:solidFill></c:spPr>`;
  const isPie = ch.type === "pie" || ch.type === "doughnut";
  const dl = ch.labels
    ? `<c:dLbls>${ch.fmt && !isPie ? `<c:numFmt formatCode="${esc(ch.fmt)}" sourceLinked="0"/>` : ""}<c:spPr><a:noFill/></c:spPr>${txt(900)}<c:showLegendKey val="0"/><c:showVal val="${isPie ? 0 : 1}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="${isPie ? 1 : 0}"/><c:showBubbleSize val="0"/></c:dLbls>`
    : "";
  const sers = ch.series
    .map((s, i) => {
      const color = s.color ?? PALETTE[i % PALETTE.length]!;
      const head = `<c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${esc(s.name)}</c:v></c:tx>`;
      const cat = `<c:cat><c:strRef><c:f>${esc(ch.cat)}</c:f></c:strRef></c:cat>`;
      const val = `<c:val><c:numRef><c:f>${esc(s.val)}</c:f></c:numRef></c:val>`;
      if (isPie) {
        const dpts = Array.from({ length: ch.points ?? 6 }, (_, p) => `<c:dPt><c:idx val="${p}"/><c:bubble3D val="0"/>${fill(PALETTE[p % PALETTE.length]!)}</c:dPt>`).join("");
        return `<c:ser>${head}${dpts}${dl}${cat}${val}</c:ser>`;
      }
      if (ch.type === "line")
        return `<c:ser>${head}<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>${dl}${cat}${val}<c:smooth val="0"/></c:ser>`;
      return `<c:ser>${head}${fill(color)}<c:invertIfNegative val="0"/>${dl}${cat}${val}</c:ser>`;
    })
    .join("");
  let plot: string;
  if (ch.type === "pie") plot = `<c:pieChart><c:varyColors val="1"/>${sers}<c:firstSliceAng val="0"/></c:pieChart>`;
  else if (ch.type === "doughnut") plot = `<c:doughnutChart><c:varyColors val="1"/>${sers}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`;
  else if (ch.type === "line") plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${sers}<c:marker val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart>`;
  else plot = `<c:barChart><c:barDir val="${ch.type === "bar" ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${sers}<c:gapWidth val="70"/><c:axId val="111"/><c:axId val="222"/></c:barChart>`;
  const horizontal = ch.type === "bar";
  const axes = isPie
    ? ""
    : `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${horizontal ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:solidFill><a:srgbClr val="D1D5DB"/></a:solidFill></a:ln></c:spPr>${txt(900)}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? "b" : "l"}"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="E5E7EB"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${esc(ch.fmt ?? "General")}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txt(900)}<c:crossAx val="111"/><c:crosses val="${horizontal ? "max" : "autoZero"}"/><c:crossBetween val="between"/></c:valAx>`;
  const legend = ch.series.length > 1 || isPie ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${txt(900)}</c:legend>` : "";
  return `${HDR}<c:chartSpace ${C}><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1200" b="1"><a:solidFill><a:srgbClr val="1F2937"/></a:solidFill></a:rPr><a:t>${esc(ch.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="D5DBE3"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}
