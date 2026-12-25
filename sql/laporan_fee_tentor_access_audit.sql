-- AUDIT READ-ONLY UNTUK RPC LAPORAN FEE TENTOR.
-- Jalankan manual di Supabase SQL Editor hanya untuk membaca hasil audit.
-- Tidak membuat/mengubah object, permission, ataupun data.

-- 1. Kontrak dan implementasi RPC yang dipanggil halaman saat ini, termasuk
--    tipe hasil, SECURITY DEFINER, search_path, owner, ACL, dan definisi.
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_function_result(p.oid) as result_type,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       pg_get_userbyid(p.proowner) as function_owner,
       p.proacl as execute_acl,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('laporan_fee_tentor', 'laporan_fee_tentor_detail')
order by p.proname, pg_get_function_identity_arguments(p.oid);

-- 2. Hubungan identitas yang tersedia untuk pembatasan server-side.
--    Query hanya menampilkan nama kolom dan tipe, tanpa data akun.
select table_name, ordinal_position, column_name, data_type, udt_name
from information_schema.columns
where table_schema = 'public'
  and table_name in ('staff', 'master_tentor')
order by table_name, ordinal_position;

-- 3. Constraint/index untuk memastikan relasi akun-tentor bisa dipetakan unik.
select t.relname as table_name,
       c.conname as constraint_name,
       c.contype as constraint_type,
       pg_get_constraintdef(c.oid) as definition
from pg_constraint c
join pg_class t on t.oid = c.conrelid
join pg_namespace n on n.oid = t.relnamespace
where n.nspname = 'public'
  and t.relname in ('staff', 'master_tentor')
order by t.relname, c.conname;

-- 4. RLS dan policy pada tabel identitas yang dibaca RPC.
select c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls,
       pg_get_userbyid(c.relowner) as table_owner,
       c.relacl as table_acl
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('staff', 'master_tentor')
order by c.relname;

select schemaname, tablename, policyname, permissive, roles,
       cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('staff', 'master_tentor')
order by tablename, policyname;

-- 5. Pemetaan akun ke tentor: hitung akun level tentor yang tidak memiliki
--    tepat satu relasi staff.kode -> master_tentor.staff_kode.
--    Tidak menampilkan email/nama/kode individual.
select s.level,
       count(*) as staff_count,
       count(*) filter (where coalesce(m.mapping_count, 0) = 0) as without_tentor,
       count(*) filter (where m.mapping_count = 1) as uniquely_mapped,
       count(*) filter (where m.mapping_count > 1) as multiply_mapped
from public.staff s
left join (
    select mt.staff_kode, count(*) as mapping_count
    from public.master_tentor mt
    group by mt.staff_kode
) m on m.staff_kode::text = s.kode::text
where s.level in (1, 2)
group by s.level
order by s.level;
