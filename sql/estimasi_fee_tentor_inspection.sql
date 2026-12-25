-- AUDIT READ-ONLY. Jalankan manual di Supabase SQL Editor.
-- Query ini tidak membuat/mengubah object atau data.

-- 1. Definisi dan signature sumber hitung fee/admin detail yang dipanggil frontend.
select n.nspname as schema_name,
       p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_function_result(p.oid) as result_type,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       pg_get_userbyid(p.proowner) as function_owner,
       p.proacl as execute_acl,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('cek_laporan_fee_public', 'cek_laporan_fee_last_update',
                    'laporan_fee_tentor', 'laporan_fee_tentor_detail',
                    'laporan_fee_tentor_saya', 'estimasi_fee_tentor',
                    'estimasi_fee_tentor_semua', 'get_fee')
order by p.proname, pg_get_function_identity_arguments(p.oid);

-- 2. Actual columns, types, nullability, and defaults for tables referenced
--    by the existing report and the proposed tenant-only report.
select table_schema, table_name, ordinal_position, column_name,
       data_type, udt_name, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('staff', 'master_tentor', 'kbm', 'kelompok_belajar',
                     'master_jenis_bimbingan', 'tentor_bonus', 'master_fee')
order by table_name, ordinal_position;

-- 3. Constraints and indexes relevant to identity uniqueness and report joins.
select n.nspname as schema_name, t.relname as table_name,
       c.conname as constraint_name, c.contype as constraint_type,
       pg_get_constraintdef(c.oid) as definition
from pg_constraint c
join pg_class t on t.oid = c.conrelid
join pg_namespace n on n.oid = t.relnamespace
where n.nspname = 'public'
  and t.relname in ('staff', 'master_tentor', 'kbm', 'kelompok_belajar',
                    'master_jenis_bimbingan', 'tentor_bonus')
order by t.relname, c.conname;

-- 4. RLS and policies for all involved tables, including report inputs.
select c.relname as table_name, c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('staff', 'master_tentor', 'kbm', 'kelompok_belajar',
                    'master_jenis_bimbingan', 'tentor_bonus', 'master_fee')
order by c.relname;

-- 4a. Owner and ACL of master_fee, plus effective table privileges. This is
--     read-only and helps explain a direct SELECT permission error without
--     adding grants. Compare the RPC owner and get_fee definition above.
select c.relname as table_name,
       pg_get_userbyid(c.relowner) as table_owner,
       c.relacl as table_acl,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_can_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_can_select
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'master_fee';

select schemaname, tablename, policyname, permissive, roles,
       cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('staff', 'master_tentor', 'kbm', 'kelompok_belajar',
                    'master_jenis_bimbingan', 'tentor_bonus', 'master_fee')
order by tablename, policyname;

-- 5. Identity duplicates under the intended email and staff.kode mapping.
--    Review only; rows are not modified.
select lower(email) as normalized_email, count(*) as matching_staff
from public.staff
group by lower(email)
having count(*) > 1
order by normalized_email;

select kode::text as tentor_kode, count(*) as matching_master_tentor
from public.master_tentor
group by kode::text
having count(*) > 1
order by tentor_kode;
