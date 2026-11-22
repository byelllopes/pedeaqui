-- ============================================================================
-- SCRIPT DE PERMISSÕES / RLS PARA SUPABASE (PEDEAQUI)
-- Execute este script no SQL Editor do Supabase se receber 'permission denied'
-- ============================================================================

-- Habilitar RLS em todas as tabelas
alter table public.stores enable row level security;
alter table public.products enable row level security;
alter table public.missing_ingredients enable row level security;
alter table public.tables enable row level security;
alter table public.table_order_items enable row level security;
alter table public.deliveries enable row level security;
alter table public.history_logs enable row level security;

-- Políticas de acesso total para anon e authenticated
drop policy if exists "Permissao total stores" on public.stores;
create policy "Permissao total stores" on public.stores for all to public using (true) with check (true);

drop policy if exists "Permissao total products" on public.products;
create policy "Permissao total products" on public.products for all to public using (true) with check (true);

drop policy if exists "Permissao total missing_ingredients" on public.missing_ingredients;
create policy "Permissao total missing_ingredients" on public.missing_ingredients for all to public using (true) with check (true);

drop policy if exists "Permissao total tables" on public.tables;
create policy "Permissao total tables" on public.tables for all to public using (true) with check (true);

drop policy if exists "Permissao total table_order_items" on public.table_order_items;
create policy "Permissao total table_order_items" on public.table_order_items for all to public using (true) with check (true);

drop policy if exists "Permissao total deliveries" on public.deliveries;
create policy "Permissao total deliveries" on public.deliveries for all to public using (true) with check (true);

drop policy if exists "Permissao total history_logs" on public.history_logs;
create policy "Permissao total history_logs" on public.history_logs for all to public using (true) with check (true);

-- Garantir publicação no Realtime
begin;
  drop publication if exists supabase_realtime;
  create publication supabase_realtime for table
    public.stores,
    public.products,
    public.missing_ingredients,
    public.tables,
    public.table_order_items,
    public.deliveries,
    public.history_logs;
commit;

