// Studio store preview: the owner browses the catalog, searches,
// opens a product, adds to the cart, changes quantities, checks out
// and gets a confirmation — all inside the SitePreview, with the
// honest no-payment note at every step.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SitePreview } from "@/components/site-preview";
import { sampleStoreRequest } from "@/lib/website-request";
import { buildStoreGoldenPlan } from "./eval/golden";

function renderStore() {
  const plan = buildStoreGoldenPlan(sampleStoreRequest());
  window.localStorage.clear();
  return render(<SitePreview plan={plan} />);
}

describe("Studio store preview", () => {
  it("shows the announcement bar, the featured product and the cart button on Home", () => {
    renderStore();
    expect(screen.getByText("Free local pickup in Lyons")).toBeInTheDocument();
    expect(screen.getByText("Monstera deliciosa")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open cart, 0 items/ })).toBeInTheDocument();
  });

  it("browses the catalog: search narrows to one product, sort reorders by price", async () => {
    renderStore();
    fireEvent.click(screen.getByRole("button", { name: "Shop all products" }));
    // Page switches animate out first (AnimatePresence mode="wait"),
    // so the shop page arrives asynchronously.
    expect(await screen.findByLabelText("Search products")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add to cart" })).toHaveLength(8);
    fireEvent.change(screen.getByLabelText("Search products"), { target: { value: "snake" } });
    expect(screen.getAllByRole("button", { name: "Add to cart" })).toHaveLength(1);
    expect(screen.getByText("Snake plant")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search products"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Sort products"), { target: { value: "price-asc" } });
    const cards = screen.getAllByRole("button", { name: "Add to cart" });
    expect(cards).toHaveLength(8);
    // Cheapest first: Plant food ($12) before Monstera ($28).
    const grid = cards[0]!.closest("ul")!;
    const names = within(grid).getAllByRole("button", { name: /^View / }).map((b) => b.textContent);
    expect(names[0]).toContain("Plant food");
  });

  it("opens a product, picks a variant, adds to cart and changes quantity in the drawer", async () => {
    renderStore();
    fireEvent.click(screen.getByRole("button", { name: "Shop all products" }));
    await screen.findByLabelText("Search products");
    fireEvent.click(screen.getByRole("button", { name: "View Monstera deliciosa" }));
    expect(screen.getByText(/No payment is taken here/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Pot"), { target: { value: "Terracotta" } });
    fireEvent.click(screen.getByRole("button", { name: /Add to cart — \$28\.00/ }));
    expect(screen.getByRole("button", { name: /Open cart, 1 item/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Open cart, 1 item/ }));
    const drawer = screen.getByRole("dialog", { name: "Shopping cart" });
    expect(within(drawer).getByText("Terracotta")).toBeInTheDocument();
    expect(within(drawer).getByText("Monstera deliciosa")).toBeInTheDocument();
    const subtotal = () => within(drawer).getByText("Subtotal").closest("p")!;
    expect(subtotal()).toHaveTextContent("$28.00");
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity of Monstera deliciosa" }));
    expect(subtotal()).toHaveTextContent("$56.00");
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity of Monstera deliciosa" }));
    expect(subtotal()).toHaveTextContent("$28.00");
  });

  it("checks out end to end: validation first, then a confirmation with no payment taken", async () => {
    renderStore();
    fireEvent.click(screen.getByRole("button", { name: "Shop all products" }));
    await screen.findByLabelText("Search products");
    fireEvent.change(screen.getByLabelText("Search products"), { target: { value: "pothos" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    fireEvent.click(screen.getByRole("button", { name: /Open cart, 1 item/ }));
    fireEvent.click(screen.getByRole("button", { name: "Check out" }));
    expect(screen.getByLabelText("Checkout form")).toBeInTheDocument();
    expect(screen.getByText(/This checkout does not take payment/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Place order" }));
    expect(screen.getByText("Your name is required.")).toBeInTheDocument();
    expect(screen.getByText("Enter an email address so the shop can reach you.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Test Gardener" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "test@example.com" } });
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Main St" } });
    fireEvent.change(screen.getByLabelText("Town or city"), { target: { value: "Lyons" } });
    fireEvent.change(screen.getByLabelText("Postcode"), { target: { value: "80540" } });
    fireEvent.click(screen.getByRole("button", { name: "Place order" }));
    expect(screen.getByText("Order placed — thank you")).toBeInTheDocument();
    expect(screen.getByText(/Order number/)).toBeInTheDocument();
    expect(screen.getByText(/No payment was taken/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open cart, 0 items/ })).toBeInTheDocument();
  });
});
