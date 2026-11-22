import { createFileRoute } from "@tanstack/react-router";
import { bookingColumns, bookings, customerColumns, customers, staff, staffColumns, toCsv } from "../data/sample";
import { makeZip } from "../lib/zip";

export const Route = createFileRoute("/demo-pantry-free-sample.zip")({
  ...({ server: {
    handlers: {
      GET: async () => {
        const zip = makeZip([
          { name: "bookings.csv", content: toCsv(bookingColumns, bookings) },
          { name: "customers.csv", content: toCsv(customerColumns, customers) },
          { name: "staff.csv", content: toCsv(staffColumns, staff) },
        ]);
        return new Response(zip.buffer as ArrayBuffer, { headers: {
          "content-type": "application/zip",
          "content-disposition": 'attachment; filename="demo-pantry-free-sample.zip"',
        } });
      },
    },
  } } as object),
});
