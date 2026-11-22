// The one set of records behind both the on-page preview and the downloadable ZIP.
export const bookingColumns = ["booking_id","customer_id","staff_id","service","start_time","end_time","status","price_usd","original_start_time","notes"] as const;
export const customerColumns = ["customer_id","first_name","last_name","email","phone","first_visit"] as const;
export const staffColumns = ["staff_id","name","role","email","works_days"] as const;

export type Booking = Record<(typeof bookingColumns)[number], string>;
export type Customer = Record<(typeof customerColumns)[number], string>;
export type Staff = Record<(typeof staffColumns)[number], string>;

export const staff: Staff[] = [
  { staff_id: "S-01", name: "Marisol Vega", role: "Senior stylist", email: "marisol.vega@example.com", works_days: "Mon-Fri" },
  { staff_id: "S-02", name: "Theo Lindqvist", role: "Colorist", email: "theo.lindqvist@example.com", works_days: "Tue-Sat" },
  { staff_id: "S-03", name: "Priya Nair", role: "Nail technician", email: "priya.nair@example.com", works_days: "Wed-Sun" },
  { staff_id: "S-04", name: "Jonah Okafor", role: "Barber", email: "jonah.okafor@example.com", works_days: "Mon-Sat" },
];

export const customers: Customer[] = [
  { customer_id: "C-101", first_name: "Hana", last_name: "Whitfield", email: "hana.whitfield@example.com", phone: "555-0101", first_visit: "2026-03-14" },
  { customer_id: "C-102", first_name: "Desmond", last_name: "Alvarez", email: "desmond.alvarez@example.com", phone: "555-0102", first_visit: "2025-11-02" },
  { customer_id: "C-103", first_name: "Imogen", last_name: "Ashby", email: "imogen.ashby@example.com", phone: "555-0103", first_visit: "2026-07-21" },
  { customer_id: "C-104", first_name: "Koji", last_name: "Brandt", email: "koji.brandt@example.com", phone: "555-0104", first_visit: "2024-09-09" },
  { customer_id: "C-105", first_name: "Luna", last_name: "Moreau", email: "luna.moreau@example.com", phone: "555-0105", first_visit: "2026-01-30" },
  { customer_id: "C-106", first_name: "Ezra", last_name: "Castellano", email: "ezra.castellano@example.com", phone: "555-0106", first_visit: "2026-10-05" },
  { customer_id: "C-107", first_name: "Nadia", last_name: "Rahimi", email: "nadia.rahimi@example.com", phone: "555-0107", first_visit: "2025-05-17" },
  { customer_id: "C-108", first_name: "Felix", last_name: "Oyelaran", email: "felix.oyelaran@example.com", phone: "555-0108", first_visit: "2026-08-12" },
];

const b = (booking_id: string, customer_id: string, staff_id: string, service: string, start_time: string, end_time: string,
  status: string, price_usd: string, original_start_time = "", notes = ""): Booking =>
  ({ booking_id, customer_id, staff_id, service, start_time, end_time, status, price_usd, original_start_time, notes });

export const bookings: Booking[] = [
  b("B-2001", "C-101", "S-01", "Cut & blow-dry", "2026-12-07 09:30", "2026-12-07 10:30", "confirmed", "68.00"),
  b("B-2002", "C-102", "S-04", "Beard trim", "2026-12-07 11:00", "2026-12-07 11:30", "confirmed", "30.00"),
  b("B-2003", "C-103", "S-02", "Full colour", "2026-12-08 10:00", "2026-12-08 12:30", "confirmed", "165.00", "", "Patch test done"),
  b("B-2004", "C-104", "S-03", "Gel manicure", "2026-12-08 14:00", "2026-12-08 15:00", "cancelled", "55.00", "", "Cancelled by client on 2026-12-06"),
  b("B-2005", "C-105", "S-01", "Balayage", "2026-12-10 13:00", "2026-12-10 16:30", "rescheduled", "240.00", "2026-12-09 13:00", "Moved one day later at client request"),
  b("B-2006", "C-106", "S-04", "Men's cut", "2026-12-09 17:00", "2026-12-09 17:45", "confirmed", "42.00"),
  b("B-2007", "C-107", "S-03", "Pedicure", "2026-12-10 11:00", "2026-12-10 12:00", "confirmed", "60.00"),
  b("B-2008", "C-108", "S-02", "Toner & gloss", "2026-12-11 15:00", "2026-12-11 16:00", "confirmed", "85.00"),
  b("B-2009", "C-101", "S-03", "Gel manicure", "2026-12-12 10:00", "2026-12-12 11:00", "confirmed", "55.00"),
  b("B-2010", "C-103", "S-01", "Cut & blow-dry", "2026-12-12 12:00", "2026-12-12 13:00", "confirmed", "68.00", "", "Add-on: deep conditioning"),
];

const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const toCsv = (cols: readonly string[], rows: Record<string, string>[]) =>
  [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c] ?? "")).join(","))].join("\r\n") + "\r\n";
