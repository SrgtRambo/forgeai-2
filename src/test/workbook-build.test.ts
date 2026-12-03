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
