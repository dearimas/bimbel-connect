-- AUDIT READ-ONLY untuk rancangan Persetujuan Fee Tentor.
-- Jalankan manual di Supabase SQL Editor. Semua statement di file ini SELECT.
-- Hasil audit diperlukan sebelum merancang atau menjalankan migrasi.

-- 1. Definisi, signature, hak akses, dan konfigurasi fungsi terkait fee,
-- pembayaran, bonus, saldo, KBM, dan persetujuan.
SELECT n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_function_result(p.oid) AS result_type,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       p.proacl AS execute_acl,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind IN ('f', 'p')
  AND (p.proname ~* '(fee|tentor|bonus|pembayaran|saldo|kbm|persetujuan|approval)')
ORDER BY p.proname, pg_get_function_identity_arguments(p.oid);

-- 2. Struktur kolom semua tabel yang namanya terkait sumber fee/saldo.
SELECT c.table_schema,
       c.table_name,
       c.ordinal_position,
       c.column_name,
       c.data_type,
       c.udt_name,
       c.is_nullable,
       c.column_default
FROM information_schema.columns AS c
WHERE c.table_schema = 'public'
  AND c.table_name ~* '(fee|tentor|bonus|pembayaran|saldo|kbm|absensi|izin)'
ORDER BY c.table_name, c.ordinal_position;

-- 3. Constraint dan index pada tabel terkait, untuk mengidentifikasi kunci
-- sumber, pencegahan duplikasi, serta aturan unik periode pembayaran.
SELECT n.nspname AS schema_name,
       t.relname AS table_name,
       c.conname AS object_name,
       'constraint' AS object_type,
       pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint AS c
JOIN pg_class AS t ON t.oid = c.conrelid
JOIN pg_namespace AS n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname ~* '(fee|tentor|bonus|pembayaran|saldo|kbm|absensi|izin)'
UNION ALL
SELECT n.nspname,
       t.relname,
       i.relname,
       'index',
       pg_get_indexdef(i.oid)
FROM pg_index AS x
JOIN pg_class AS t ON t.oid = x.indrelid
JOIN pg_class AS i ON i.oid = x.indexrelid
JOIN pg_namespace AS n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname ~* '(fee|tentor|bonus|pembayaran|saldo|kbm|absensi|izin)'
ORDER BY table_name, object_type, object_name;

-- 4. Trigger pada tabel terkait yang dapat memutakhirkan saldo atau audit.
SELECT n.nspname AS schema_name,
       t.relname AS table_name,
       tr.tgname AS trigger_name,
       pg_get_triggerdef(tr.oid) AS definition,
       pg_get_functiondef(tr.tgfoid) AS trigger_function
FROM pg_trigger AS tr
JOIN pg_class AS t ON t.oid = tr.tgrelid
JOIN pg_namespace AS n ON n.oid = t.relnamespace
WHERE NOT tr.tgisinternal
  AND n.nspname = 'public'
  AND t.relname ~* '(fee|tentor|bonus|pembayaran|saldo|kbm|absensi|izin)'
ORDER BY t.relname, tr.tgname;

-- 5. RLS dan policy pada tabel terkait.
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls,
       p.policyname,
       p.permissive,
       p.roles,
       p.cmd,
       p.qual AS using_expression,
       p.with_check AS with_check_expression
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
LEFT JOIN pg_policies AS p
  ON p.schemaname = n.nspname AND p.tablename = c.relname
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname ~* '(fee|tentor|bonus|pembayaran|saldo|kbm|absensi|izin)'
ORDER BY c.relname, p.policyname;
