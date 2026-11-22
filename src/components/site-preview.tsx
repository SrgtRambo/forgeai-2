import type { Accent, PlanSection, SitePlan } from "@/lib/site-plan";

const ACCENT: Record<Accent, { bg: string; soft: string; text: string }> = {
  amber: { bg: "#d97706", soft: "#fef3c7", text: "#78350f" },
  blue: { bg: "#2563eb", soft: "#dbeafe", text: "#1e3a8a" },
  green: { bg: "#16a34a", soft: "#dcfce7", text: "#14532d" },
  rose: { bg: "#e11d48", soft: "#ffe4e6", text: "#881337" },
  violet: { bg: "#7c3aed", soft: "#ede9fe", text: "#4c1d95" },
  slate: { bg: "#334155", soft: "#e2e8f0", text: "#0f172a" },
};

function Section({ s, c, first }: { s: PlanSection; c: (typeof ACCENT)[Accent]; first: boolean }) {
  if (s.type === "hero" || first) {
    return (
      <section style={{ background: c.soft, color: c.text }} className="px-6 py-14 text-center">
        <h2 className="mx-auto max-w-xl text-3xl font-bold">{s.title}</h2>
        <p className="mx-auto mt-3 max-w-xl text-base">{s.body}</p>
        {s.cta && <span style={{ background: c.bg }} className="mt-6 inline-block rounded-md px-5 py-2.5 text-sm font-semibold text-white">{s.cta}</span>}
      </section>
    );
  }
  const list = s.type === "hours";
  return (
    <section className="bg-white px-6 py-10 text-slate-800">
      <h2 style={{ color: c.bg }} className="text-2xl font-bold">{s.title}</h2>
      {s.body && <p className="mt-2 max-w-prose text-sm text-slate-600">{s.body}</p>}
      {s.items.length > 0 && (
        <ul className={list ? "mt-4 max-w-sm divide-y divide-slate-200" : "mt-5 grid gap-3 sm:grid-cols-2"}>
          {s.items.map((i, n) => (
            <li key={n} className={list ? "flex justify-between py-2 text-sm" : "rounded-lg border border-slate-200 p-4"}>
              <span className="font-semibold">{i.title}</span>
              {i.text && <span className={list ? "text-slate-600" : "mt-1 block text-sm text-slate-600"}>{i.text}</span>}
              {i.price && <span style={{ color: c.bg }} className="mt-1 block text-sm font-semibold">{i.price}</span>}
            </li>
          ))}
        </ul>
      )}
      {s.cta && <span style={{ background: c.bg }} className="mt-5 inline-block rounded-md px-4 py-2 text-sm font-semibold text-white">{s.cta}</span>}
    </section>
  );
}

export function SitePreview({ plan }: { plan: SitePlan }) {
  const c = ACCENT[plan.accent];
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white" data-testid="site-preview">
      <div style={{ background: c.bg }} className="flex items-center justify-between px-6 py-3 text-white">
        <span className="font-bold">{plan.businessName}</span>
        <span className="text-xs opacity-90">{plan.tagline}</span>
      </div>
      {plan.sections.map((s, i) => <Section key={i} s={s} c={c} first={i === 0} />)}
    </div>
  );
}
