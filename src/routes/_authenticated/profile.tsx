import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteBusinessProfile, emptyProfile, getBusinessProfile, PROFILE_FIELDS, PROFILE_LIMITS, saveBusinessProfile, type BusinessProfile,
} from "@/lib/api";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({
    meta: [
      { title: "Business profile — Forge AI" },
      { name: "description", content: "Your private business profile: describe your business once and fill guided Studio briefs from it when you choose." },
    ],
  }),
  component: ProfilePage,
});

const FIELDS: { k: keyof BusinessProfile; label: string; hint?: string; rows?: number; placeholder: string }[] = [
  { k: "business_name", label: "Business name", placeholder: "Northside Bike Works" },
  { k: "industry", label: "Industry", placeholder: "Bicycle repair" },
  { k: "description", label: "What the business does", rows: 3, placeholder: "Same-day repairs and tune-ups for people who ride to work." },
  { k: "services", label: "Services", rows: 3, hint: "One per line or separated by commas.", placeholder: "Tune-ups, puncture repair, e-bike servicing" },
  { k: "audience", label: "Customers", placeholder: "Commuters and e-bike riders in the city centre" },
  { k: "voice", label: "Brand voice", hint: "Words like Friendly, Professional or Calm also pick the website brief's personality.", placeholder: "Friendly, plain-spoken, trustworthy" },
  { k: "colors", label: "Brand colours", hint: "Names or hex codes, e.g. teal #0f766e.", placeholder: "Teal #0f766e, warm white" },
  { k: "goals", label: "Business goals", rows: 2, placeholder: "Fill weekday repair slots; grow e-bike servicing" },
  { k: "asset_refs", label: "Asset references", rows: 2, hint: "Kept as text only. ForgeAI never opens, fetches or uploads these.", placeholder: "Logo: logo-teal.svg in the shared drive; current site northsidebikes.example" },
];

function ProfilePage() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["business-profile"], queryFn: getBusinessProfile });
  const [form, setForm] = useState<BusinessProfile>(emptyProfile);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (!data) return;
    const next = emptyProfile();
    for (const k of PROFILE_FIELDS) next[k] = data[k] ?? "";
    setForm(next);
  }, [data]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await saveBusinessProfile(form);
      await queryClient.invalidateQueries({ queryKey: ["business-profile"] });
      toast.success("Business profile saved");
    } catch (err) {
      toast.error("Could not save: " + (err instanceof Error ? err.message : "try again"));
    } finally { setSaving(false); }
  }

  async function onDelete() {
    if (!confirm("Delete your business profile? Saved projects keep their own copies of anything already filled in.")) return;
    try {
      await deleteBusinessProfile();
      setForm(emptyProfile());
      await queryClient.invalidateQueries({ queryKey: ["business-profile"] });
      toast.success("Business profile deleted");
    } catch (err) { toast.error("Could not delete: " + (err instanceof Error ? err.message : "try again")); }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 lg:py-12">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Studio</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Business profile</h1>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        Describe your business once. In a guided brief, press “Use my business profile” to fill the fields you have not typed in yet. Only you can see this profile.
      </p>
      {isLoading && <p className="mt-6 text-sm text-muted-foreground" role="status">Loading your profile…</p>}
      {error && <p className="mt-6 text-sm text-destructive" role="alert">Could not load your profile: {(error as Error).message}</p>}
      {!isLoading && !error && (
        <form onSubmit={(e) => void onSubmit(e)} className="mt-8 rounded-2xl border border-border bg-card/70 p-5 sm:p-8">
          <div className="grid gap-5 md:grid-cols-2">
            {FIELDS.map((f) => {
              const id = `bp-${f.k}`;
              const wide = !!f.rows || f.k === "audience" || f.k === "voice";
              const common = { id, name: f.k, maxLength: PROFILE_LIMITS[f.k], value: form[f.k], placeholder: f.placeholder,
                onChange: (e: { target: { value: string } }) => setForm((p) => ({ ...p, [f.k]: e.target.value })) };
              return (
                <div key={f.k} className={`space-y-1.5 ${wide ? "md:col-span-2" : ""}`}>
                  <Label htmlFor={id}>{f.label}</Label>
                  {f.rows ? <Textarea rows={f.rows} {...common} /> : <Input {...common} />}
                  <p className="text-xs text-muted-foreground">{f.hint ? `${f.hint} ` : ""}{[...form[f.k]].length}/{PROFILE_LIMITS[f.k]}</p>
                </div>
              );
            })}
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <p className="text-xs text-muted-foreground" data-testid="profile-status">
              {data ? `Last saved ${new Date(data.updated_at).toLocaleString()}` : "Not saved yet"}
            </p>
            <div className="flex gap-2">
              {data && <Button type="button" variant="ghost" onClick={() => void onDelete()}>Delete profile</Button>}
              <Button type="submit" variant="forge" disabled={!hydrated || saving}>{saving ? "Saving…" : "Save profile"}</Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
