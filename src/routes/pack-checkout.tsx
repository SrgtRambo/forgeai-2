import { createFileRoute } from "@tanstack/react-router";
import { SiteFrame } from "../components/site-frame";
import { BuyButton } from "@/lib/payments/buy";
import { buttonVariants } from "@/components/ui/button";

export const Route = createFileRoute("/pack-checkout")({
  head: () => ({
    meta: [
      { title: "Checkout: Custom demo pack — Demo Pantry" },
      { name: "description", content: "Pay for the Custom demo pack once your scope is confirmed." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: PackCheckout,
});

function PackCheckout() {
  return (
    <SiteFrame>
      <main id="top" className="dp-guide">
        <header className="guide-head">
          <h1>Checkout</h1>
        </header>
        <section className="guide-step">
          <h2>Custom demo pack</h2>
          <p className="price">$79 <small>USD, one-time</small></p>
          <p>Use after your scope is confirmed</p>
          <p>
            <BuyButton priceHandle="custom_demo_pack_7900_usd" className={buttonVariants({ size: "lg" })}>Pay $79 USD</BuyButton>
          </p>
        </section>
      </main>
    </SiteFrame>
  );
}
