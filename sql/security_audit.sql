-- Read-only Supabase/PostgreSQL audit queries. Run in SQL Editor and review every row.
-- Table exposure and RLS status
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r','p') and n.nspname = 'public'
order by c.relname;

-- Policies and their role/operation predicates
select schemaname, tablename, policyname, permissive, roles,
       cmd, qual, with_check
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- Privileged or security-definer functions, including execute grants.
select n.nspname as schema_name, p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       p.proacl as execute_acl
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public','private')
  and (p.prosecdef or p.proname in ('get_fee','kbm_create','kbm_update','kbm_cancel','rekap_bimbingan'))
order by n.nspname, p.proname;

-- Active duplicate schedules that must be resolved before the partial unique index.
select tanggal, kelompok_belajar_kode, jam_mulai, count(*) as duplicate_count
from public.kbm
where coalesce(jam_kosong, false) = false
  and coalesce(batal, false) = false
group by tanggal, kelompok_belajar_kode, jam_mulai
having count(*) > 1
order by tanggal, kelompok_belajar_kode, jam_mulai;

-- Confirm that expected KBM index exists and inspect its predicate.
select indexname, indexdef
from pg_indexes
where schemaname = 'public' and tablename = 'kbm'
order by indexname;
