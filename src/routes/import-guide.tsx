import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteFrame } from "../components/site-frame";

const ZIP = "/demo-pantry-free-sample.zip";

export const Route = createFileRoute("/import-guide")({
  head: () => ({
    meta: [
      { title: "How to import the free booking sample — Demo Pantry" },
      { name: "description", content: "Put a fictional salon week on your demo calendar without using real customer records: match files to your template, keep IDs together, import in order and check the calendar." },
    ],
  }),
  component: ImportGuide,
});

function ImportGuide() {
  return (
    <SiteFrame>
      <main id="top" className="dp-guide">
        <header className="guide-head">
          <h1>How to import the free booking sample</h1>
          <p>Put a fictional salon week on your demo calendar without using real customer records. The free sample includes 10 bookings and the matching customer and staff records in CSV format. Shared IDs tell your booking software which customer and staff member belong to each appointment.</p>
        </header>
        <section className="guide-step">
          <h2>1. Match the files to your import template</h2>
          <p><a className="link-quiet" href={ZIP} download="demo-pantry-free-sample.zip">Download the free sample</a> and keep an untouched copy. Work in a demo or test workspace, separate from your live calendar. Compare the sample columns with your booking software’s import template. Match each column to the field it belongs in, and check the expected date, time, time zone, and booking status formats before you upload.</p>
        </section>
        <section className="guide-step">
          <h2>2. Keep the IDs together</h2>
          <p>A customer ID on a booking should match the ID on that customer’s record. The same goes for the staff ID. Keep these values unchanged when you rename or reorder columns, and don’t let your spreadsheet drop leading zeros from IDs.</p>
        </section>
        <section className="guide-step">
          <h2>3. Import customers and staff before bookings</h2>
          <p>If your software imports each record type separately, import the customer and staff records first, then the bookings. If it assigns its own IDs, use its external ID matching option if available. If the booking importer only accepts IDs assigned by your software, match those IDs to the original sample IDs and replace the customer and staff references in your working copy of the bookings file before importing it. If your software imports linked files together, follow its instructions for matching the shared IDs.</p>
        </section>
        <section className="guide-step">
          <h2>4. Check the calendar before your demo</h2>
          <p>Open a booking and confirm that the right customer and staff member appear. Look for the canceled and rescheduled examples in your calendar or booking history, depending on how your software displays them. If a booking is missing or has the wrong person attached, check the import results and compare that row’s IDs with the customer and staff records. Before retrying, see which rows already imported so you don’t create duplicates.</p>
        </section>
        <section className="guide-step guide-end">
          <h2>Need a pack that matches your template?</h2>
          <p><Link className="link-quiet" to="/" hash="request">Request a custom demo pack</Link> with columns tailored to your booking software. Share your demo date and column names or a blank import template, not real customer records.</p>
        </section>
      </main>
    </SiteFrame>
  );
}
