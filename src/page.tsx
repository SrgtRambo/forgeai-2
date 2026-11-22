import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Image } from "./image";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";
import { Textarea } from "./components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table";
import { backend } from "./lib/backend";
import { bookingColumns, bookings, customerColumns, customers, staff, staffColumns, type Booking } from "./data/sample";
import { SiteFrame } from "./components/site-frame";
import "./page.css";

const ZIP = "/demo-pantry-free-sample.zip";
const fmt = (t: string) => {
  if (!t) return "";
  const d = new Date(t.replace(" ", "T") + ":00Z");
  return d.toLocaleString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};

function Status({ b }: { b: Booking }) {
  return <span className={`status status-${b.status}`}>{b.status}</span>;
}

function DownloadButton({ size = "lg" }: { size?: "lg" | "default" }) {
  return (
    <Button asChild size={size} className="dl">
      <a href={ZIP} download="demo-pantry-free-sample.zip">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 20h16" /></svg>
        Download free sample
      </a>
    </Button>
  );
}

export function Home() {
  return (
    <SiteFrame>
      <main id="top">
        <section className="dp-hero">
          <div className="dp-hero-copy">
            <p className="eyebrow">Fictional data for real sales demos</p>
            <h1>A believable calendar for your next demo, with nobody’s real customers in it.</h1>
            <p className="lead">Demo Pantry makes ready-to-import fictional sample data for small software teams preparing sales demos. Start with a free week at a busy salon, or order a pack shaped to your own import template.</p>
            <div className="cta-row">
              <DownloadButton />
              <a className="link-quiet" href="#request">Request a custom pack →</a>
            </div>
            <p className="fine">ZIP with bookings.csv, customers.csv and staff.csv. No account, no email.</p>
            <p className="fine">Inside: 10 fictional bookings, 8 customers and 4 staff, linked by shared IDs and including one cancellation and one rescheduled appointment. Not sure how to load it? Read the <Link className="link-quiet" to="/import-guide">import guide</Link>.</p>
          </div>
          <div className="dp-hero-card" aria-label="Preview of the sample bookings">
            <div className="card-head"><strong>bookings.csv</strong><span>Mon 7 – Sat 12 Dec</span></div>
            <ul className="mini">
              {bookings.slice(0, 6).map((b) => (
                <li key={b.booking_id} className={`row-${b.status}`}>
                  <span className="mono">{b.booking_id}</span>
                  <span>{b.service}</span>
                  <span className="when">{fmt(b.start_time)}</span>
                  <Status b={b} />
                </li>
              ))}
            </ul>
            <div className="card-foot">10 bookings · 8 customers · 4 staff</div>
          </div>
        </section>

        <section id="preview" className="dp-section">
          <div className="sec-head">
            <p className="eyebrow">The free sample, in full</p>
            <h2>Every record in the download, right here</h2>
            <p>One busy week at a fictional salon. Ten bookings with varied services, one cancellation and one rescheduled appointment, linked to eight customers and four staff by consistent IDs. This preview and the CSVs come from the same records.</p>
          </div>
          <Tabs defaultValue="bookings" className="dp-tabs">
            <TabsList>
              <TabsTrigger value="bookings">Bookings (10)</TabsTrigger>
              <TabsTrigger value="customers">Customers (8)</TabsTrigger>
              <TabsTrigger value="staff">Staff (4)</TabsTrigger>
            </TabsList>
            <TabsContent value="bookings">
              <div className="legend">
                <span><i className="dot dot-cancelled" /> Cancelled booking</span>
                <span><i className="dot dot-rescheduled" /> Rescheduled: original and new time shown</span>
              </div>
              <div className="tbl-wrap">
                <Table>
                  <TableHeader><TableRow>{bookingColumns.map((c) => <TableHead key={c}>{c}</TableHead>)}</TableRow></TableHeader>
                  <TableBody>
                    {bookings.map((b) => (
                      <TableRow key={b.booking_id} className={`row-${b.status}`}>
                        {bookingColumns.map((c) => (
                          <TableCell key={c} className={c === "booking_id" ? "mono" : ""}>
                            {c === "status" ? <Status b={b} /> :
                              c === "original_start_time" && b.original_start_time ? <span className="was">{b.original_start_time}</span> :
                              c === "start_time" && b.status === "rescheduled" ? <strong>{b.start_time}</strong> :
                              b[c]}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="callouts">
                {bookings.filter((b) => b.status !== "confirmed").map((b) => (
                  <li key={b.booking_id} className={`row-${b.status}`}>
                    <Status b={b} />
                    {b.status === "cancelled"
                      ? <span><b>{b.booking_id}</b> · {b.service} on {fmt(b.start_time)} was cancelled by the client.</span>
                      : <span><b>{b.booking_id}</b> · {b.service} moved from <s>{fmt(b.original_start_time)}</s> to <b>{fmt(b.start_time)}</b>.</span>}
                  </li>
                ))}
              </ul>
            </TabsContent>
            <TabsContent value="customers">
              <div className="tbl-wrap">
                <Table>
                  <TableHeader><TableRow>{customerColumns.map((c) => <TableHead key={c}>{c}</TableHead>)}</TableRow></TableHeader>
                  <TableBody>{customers.map((r) => <TableRow key={r.customer_id}>{customerColumns.map((c) => <TableCell key={c} className={c === "customer_id" ? "mono" : ""}>{r[c]}</TableCell>)}</TableRow>)}</TableBody>
                </Table>
              </div>
            </TabsContent>
            <TabsContent value="staff">
              <div className="tbl-wrap">
                <Table>
                  <TableHeader><TableRow>{staffColumns.map((c) => <TableHead key={c}>{c}</TableHead>)}</TableRow></TableHeader>
                  <TableBody>{staff.map((r) => <TableRow key={r.staff_id}>{staffColumns.map((c) => <TableCell key={c} className={c === "staff_id" ? "mono" : ""}>{r[c]}</TableCell>)}</TableRow>)}</TableBody>
                </Table>
              </div>
            </TabsContent>
          </Tabs>
          <p className="note-cta">Need these columns in your own import format? <a className="link-quiet" href="#request">Request a pack tailored to your import columns</a>.</p>
          <p className="fine center">All names are invented; emails use the reserved example.com domain and phone numbers the 555-01xx range.</p>
        </section>

        <section id="packs" className="dp-section dp-packs">
          <div className="sec-head">
            <p className="eyebrow">Two ways to fill your calendar</p>
            <h2>Free sample, or a pack made to your import template</h2>
          </div>
          <div className="pack-grid">
            <article className="pack">
              <h3>Free sample</h3>
              <p className="price">$0 <small>no account needed</small></p>
              <ul>
                <li>10 fictional bookings in one busy salon week</li>
                <li>Matching customers and staff, consistent IDs</li>
                <li>A cancellation and a rescheduled appointment</li>
                <li>bookings.csv, customers.csv, staff.csv in one ZIP</li>
              </ul>
              <DownloadButton size="default" />
            </article>
            <article className="pack pack-main">
              <h3>Custom demo pack</h3>
              <p className="price">$79 <small>USD, one-off</small></p>
              <ul>
                <li>Up to 100 fictional bookings</li>
                <li>Matching customer and staff records</li>
                <li>Columns tailored to your import template</li>
                <li><b>A short demo walkthrough</b>, included only with the custom pack</li>
                <li>One revision</li>
              </ul>
              <Button asChild size="default" variant="secondary"><a href="#request">Request a custom pack</a></Button>
            </article>
          </div>
        </section>

        <section id="how" className="dp-section">
          <div className="sec-head">
            <p className="eyebrow">Ordering, simply</p>
            <h2>How a custom pack gets to you</h2>
          </div>
          <ol className="steps">
            <li><span>1</span><h3>Send the request</h3><p>Tell us your product, demo date and the columns your import expects.</p></li>
            <li><span>2</span><h3>We confirm the scope</h3><p>Demo Pantry replies by email with exactly what the pack will contain, before any payment.</p></li>
            <li><span>3</span><h3>Digital delivery</h3><p>Your pack, walkthrough included, arrives digitally, ready to import.</p></li>
          </ol>
        </section>

        <section id="before-request" className="dp-section">
          <div className="sec-head">
            <h2>Before you request a custom pack</h2>
            <p>Have these ready: your product type, your demo date, and your column names or a blank CSV template. Please do not send real customer data, only headers. We confirm the scope with you by email before any payment.</p>
          </div>
        </section>

        <section id="request" className="dp-section dp-request">
          <div className="sec-head">
            <p className="eyebrow">Custom demo pack · $79 USD</p>
            <h2>Request a custom pack</h2>
            <p>Share your column names or upload a blank CSV template. Please submit only blank templates, never customer records. Nothing is charged now: we confirm the scope first.</p>
          </div>
          <RequestForm />
        </section>
      </main>
    </SiteFrame>
  );
}

const products = ["Salon or spa booking", "Clinic or practice scheduling", "Fitness or class booking", "Home services scheduling", "Other appointment booking"];

function RequestForm() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [email, setEmail] = useState("");
  const [product, setProduct] = useState("");
  const [date, setDate] = useState("");
  const [cols, setCols] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);

  async function onFile(f: File | undefined) {
    setErr("");
    if (!f) { setFileName(""); return; }
    if (!/\.csv$/i.test(f.name) || f.size > 200_000) { setErr("Please upload a small blank .csv template."); return; }
    const text = await f.text();
    const header = text.replace(/^﻿/, "").split(/\r?\n/)[0]?.trim() ?? "";
    if (!header) { setErr("That file has no header row."); return; }
    setFileName(f.name);
    setCols(header);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setErr("Enter a valid reply email.");
    if (!product) return setErr("Choose your product type.");
    if (!date) return setErr("Choose the date of your demo.");
    if (![...cols.trim()].length) return setErr("Paste your column names or upload a blank CSV template.");
    if ([...cols].length > 3000) return setErr("Column names are too long. Paste just the header row.");
    setBusy(true);
    const { error } = await backend.from("custom_pack_requests").insert({
      email: email.trim(), product_type: product, demo_date: date, column_names: cols.trim(), template_filename: fileName || null,
    });
    setBusy(false);
    if (error) return setErr("We couldn’t save your request. Please check the fields and try again.");
    setDone(true);
  }

  if (done) {
    return (
      <div className="form-card done" role="status">
        <h3>Request received</h3>
        <p>Thanks. We’ll email {email.trim()} to confirm the scope before any payment.</p>
      </div>
    );
  }
  return (
    <form className="form-card" onSubmit={submit} noValidate>
      <div className="field">
        <Label htmlFor="email">Reply email</Label>
        <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourcompany.com" />
      </div>
      <div className="field">
        <Label htmlFor="product">Product type</Label>
        <Select value={product} onValueChange={setProduct}>
          <SelectTrigger id="product" className="w-full"><SelectValue placeholder="Choose one" /></SelectTrigger>
          <SelectContent>{products.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="field">
        <Label htmlFor="date">Demo date</Label>
        <Input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="field wide">
        <Label htmlFor="cols">Column names</Label>
        <Textarea id="cols" rows={3} value={cols} onChange={(e) => setCols(e.target.value)} placeholder="e.g. appointment_id, client_name, service, starts_at, status" />
      </div>
      <div className="field wide">
        <Label htmlFor="file">Or upload a blank CSV template</Label>
        <Input id="file" type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} />
        <p className="fine">{fileName ? `Using the header row of ${fileName}.` : "Only the header row is read. Submit blank templates only, never customer records."}</p>
      </div>
      {err && <p className="form-err" role="alert">{err}</p>}
      <Button type="submit" size="lg" disabled={!ready || busy} className="wide">{busy ? "Sending…" : "Send request"}</Button>
    </form>
  );
}
