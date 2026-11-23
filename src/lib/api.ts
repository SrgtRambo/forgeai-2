// Foundable-native data access: the signed-in person's own session talks to the website's database,
// which only ever returns their own projects.
import { backend } from "@/lib/backend";
import type { SitePlan } from "@/lib/site-plan";

export interface ApiUser { id: string; name: string | null; email: string | null }
export interface ApiProject {
  id: string; name: string; brief: string; stage: string; plan: SitePlan; created_at: string; updated_at: string;
}

const COLS = "id,name,brief,stage,plan,created_at,updated_at";

export async function getCurrentUser(): Promise<ApiUser> {
  const { data } = await backend.auth.getUser();
  const u = data.user;
  if (!u) throw new Error("Not signed in");
  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  return { id: u.id, email: u.email ?? null, name: typeof meta.name === "string" ? meta.name : null };
}

export async function updateUserName(name: string): Promise<void> {
  const { error } = await backend.auth.updateUser({ data: { name } });
  if (error) throw new Error(error.message);
}

export async function listProjects(): Promise<ApiProject[]> {
  const { data, error } = await backend.from("forge_projects").select(COLS).order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as ApiProject[];
}

export async function getProject(id: string): Promise<ApiProject | null> {
  const { data, error } = await backend.from("forge_projects").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ApiProject | null) ?? null;
}

export async function saveProject(input: { name: string; brief: string; plan: SitePlan }): Promise<ApiProject> {
  const { data, error } = await backend.from("forge_projects").insert(input).select(COLS).single();
  if (error) throw new Error(error.message);
  return data as ApiProject;
}

export async function renameProject(id: string, name: string): Promise<void> {
  const { error } = await backend.from("forge_projects").update({ name, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteProject(id: string): Promise<void> {
  const { error } = await backend.from("forge_projects").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function updateProjectDraft(id: string, input: { name: string; brief: string; plan: SitePlan }): Promise<ApiProject> {
  const { data, error } = await backend.from("forge_projects").update({ ...input, updated_at: new Date().toISOString() }).eq("id", id).select(COLS).single();
  if (error) throw new Error(error.message);
  return data as ApiProject;
}
