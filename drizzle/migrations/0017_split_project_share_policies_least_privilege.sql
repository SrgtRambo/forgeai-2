drop policy if exists "Owners manage their project shares" on public.forge_project_shares;
create policy "Owners read their project shares" on public.forge_project_shares for select to authenticated using (owner_id = auth.uid() and exists (select 1 from public.forge_projects p where p.id = project_id and p.user_id = auth.uid()));
create policy "Owners create their project shares" on public.forge_project_shares for insert to authenticated with check (owner_id = auth.uid() and exists (select 1 from public.forge_projects p where p.id = project_id and p.user_id = auth.uid()));
create policy "Owners update their project shares" on public.forge_project_shares for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid() and exists (select 1 from public.forge_projects p where p.id = project_id and p.user_id = auth.uid()));
create policy "Owners delete their project shares" on public.forge_project_shares for delete to authenticated using (owner_id = auth.uid());
create policy "Service role manages project shares" on public.forge_project_shares for all to service_role using (true) with check (true);
