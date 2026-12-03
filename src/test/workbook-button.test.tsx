import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { ProductBuilder } from "@/components/studio/product-builder";

vi.mock("@/lib/backend", () => ({ backend: { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: "t" } } })) } } }));
vi.mock("@/lib/api", () => ({ saveProductProject: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const blobs: Blob[] = [];
(URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b) => { blobs.push(b); return `blob:test/${blobs.length}`; };
(URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
const readBlob = (b: Blob) => new Promise<ArrayBuffer>((res) => { const r = new FileReader(); r.onload = () => res(r.result as ArrayBuffer); r.readAsArrayBuffer(b); });

function fill(name: string, desc: string) {
  fireEvent.change(screen.getByLabelText(/Business or product name/), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/What should the workbook/), { target: { value: desc } });
}

describe("Build button", () => {
  it("builds the cafe workbook from the sample brief and offers a real download", async () => {
    render(<ProductBuilder kind="spreadsheet" onBack={() => {}} />);
    fireEvent.click(screen.getByText(/Fill sample answers/));
    expect(screen.getByTestId("build-detected").textContent).toMatch(/Recipe costing/);
    fireEvent.click(screen.getByTestId("build-button"));
    await waitFor(() => expect(screen.getByTestId("build-download")).toBeTruthy(), { timeout: 5000 });
    const a = screen.getByTestId("build-download") as HTMLAnchorElement;
    expect(a.getAttribute("download")).toBe("harbor-street-cafe-stock-margin-workbook.xlsx");
    expect(a.getAttribute("href")).toMatch(/^blob:/);
    const zip = await JSZip.loadAsync(await readBlob(blobs[blobs.length - 1]!));
    expect(Object.keys(zip.files).filter((f) => f.includes("charts/chart")).length).toBe(4);
    const wb = await zip.file("xl/workbook.xml")!.async("string");
    expect(wb).toContain('name="Recipes"');
    expect(wb).toContain('name="Stock"');
  });
  it("builds a different brief as a jobs workbook, never the cafe one", async () => {
    render(<ProductBuilder kind="spreadsheet" onBack={() => {}} />);
    fill("Summit Plumbing", "Track customer jobs for a plumbing company: quote, schedule a technician, parts and invoice.");
    fireEvent.click(screen.getByTestId("build-button"));
    await waitFor(() => expect(screen.getByTestId("build-download")).toBeTruthy(), { timeout: 5000 });
    const zip = await JSZip.loadAsync(await readBlob(blobs[blobs.length - 1]!));
    const wb = await zip.file("xl/workbook.xml")!.async("string");
    expect(wb).toContain('name="Jobs"');
    expect(wb).not.toContain('name="Recipes"');
  });
  it("shows an actionable error for a short brief and for a custom tracker whose draft fails", async () => {
    render(<ProductBuilder kind="spreadsheet" onBack={() => {}} />);
    fill("A", "short");
    fireEvent.click(screen.getByTestId("build-button"));
    await waitFor(() => expect(screen.getByTestId("build-error")).toBeTruthy());
    expect(screen.getByTestId("build-error").textContent).toMatch(/business or product name/);
    fill("Maple Library", "Track books, members and loans for a tiny community library, including fines.");
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: "The studio has reached today's generation limit." }), { status: 429 })) as never;
    fireEvent.click(screen.getByTestId("build-button"));
    await waitFor(() => expect(screen.getByTestId("build-error").textContent).toMatch(/generation limit/));
    expect(screen.queryByTestId("build-download")).toBeNull();
  });
});
