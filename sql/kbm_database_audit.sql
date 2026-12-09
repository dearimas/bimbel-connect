-- Read-only audit for the active Supabase database.
-- Run in Supabase SQL Editor using an account allowed to inspect public tables
-- and PostgreSQL catalog metadata. Run each numbered SELECT separately to keep
-- every result set visible. Every executable statement below is SELECT.

-- 1. Duplicate staff emails (case-insensitive; blank emails are excluded).
SELECT
    lower(btrim(s.email)) AS normalized_email,
    count(*) AS staff_rows,
    array_agg(s.kode::text ORDER BY s.kode::text) AS staff_kodes
FROM public.staff AS s
WHERE nullif(btrim(s.email), '') IS NOT NULL
GROUP BY lower(btrim(s.email))
HAVING count(*) > 1
ORDER BY normalized_email;

-- 2. Staff rows without a master_tentor mapping.
SELECT
    s.kode AS staff_kode,
    s.email,
    s.level
FROM public.staff AS s
WHERE NOT EXISTS (
    SELECT 1
    FROM public.master_tentor AS mt
    WHERE mt.staff_kode::text = s.kode::text
)
ORDER BY s.kode;

-- 3. Staff codes with more than one master_tentor mapping.
SELECT
    mt.staff_kode,
    count(*) AS tentor_rows,
    array_agg(mt.kode::text ORDER BY mt.kode::text) AS tentor_kodes
FROM public.master_tentor AS mt
GROUP BY mt.staff_kode
HAVING count(*) > 1
ORDER BY mt.staff_kode;

-- 4. master_tentor rows without a matching staff.kode (including NULL links).
SELECT
    mt.kode AS tentor_kode,
    mt.staff_kode
FROM public.master_tentor AS mt
WHERE mt.staff_kode IS NULL
   OR NOT EXISTS (
       SELECT 1
       FROM public.staff AS s
       WHERE s.kode::text = mt.staff_kode::text
   )
ORDER BY mt.staff_kode NULLS FIRST, mt.kode;

-- 5. RLS status for the three relevant tables.
SELECT
    t.schema_name,
    t.table_name,
    c.oid IS NOT NULL AS table_exists,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls,
    CASE WHEN c.oid IS NOT NULL THEN pg_get_userbyid(c.relowner) END AS table_owner
FROM (
    VALUES
        ('public', 'staff'),
        ('public', 'master_tentor'),
        ('public', 'kbm')
) AS t(schema_name, table_name)
LEFT JOIN pg_namespace AS n
    ON n.nspname = t.schema_name
LEFT JOIN pg_class AS c
    ON c.relnamespace = n.oid
   AND c.relname = t.table_name
   AND c.relkind IN ('r', 'p')
ORDER BY t.table_name;

-- 6. RLS policies and their USING / WITH CHECK definitions.
SELECT
    p.schemaname,
    p.tablename,
    p.policyname,
    p.permissive,
    p.roles,
    p.cmd,
    p.qual AS using_expression,
    p.with_check AS with_check_expression
FROM pg_policies AS p
WHERE p.schemaname = 'public'
  AND p.tablename IN ('staff', 'master_tentor', 'kbm')
ORDER BY p.tablename, p.policyname;

-- 7. Current definitions, security settings, and execute ACLs for KBM functions.
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS identity_arguments,
    pg_get_function_result(p.oid) AS result_type,
    p.prosecdef AS security_definer,
    p.proconfig AS function_settings,
    p.proacl AS execute_acl,
    pg_get_functiondef(p.oid) AS current_definition
FROM pg_proc AS p
JOIN pg_namespace AS n
    ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
  AND p.proname IN (
      'kbm_create',
      'kbm_update',
      'kbm_cancel',
      'kbm_actor',
      'kbm_next_code'
  )
ORDER BY p.proname, pg_get_function_identity_arguments(p.oid);

-- 8. Counter-table existence, columns, and contents.
-- query_to_xml is used so this query still succeeds when the table is absent.
SELECT
    to_regclass('public.kbm_code_counter') IS NOT NULL AS counter_table_exists,
    coalesce(
        (
            SELECT jsonb_agg(
                jsonb_build_object(
                    'column', a.attname,
                    'type', format_type(a.atttypid, a.atttypmod),
                    'not_null', a.attnotnull
                )
                ORDER BY a.attnum
            )
            FROM pg_attribute AS a
            WHERE a.attrelid = to_regclass('public.kbm_code_counter')
              AND a.attnum > 0
              AND NOT a.attisdropped
        ),
        '[]'::jsonb
    ) AS counter_columns,
    CASE
        WHEN to_regclass('public.kbm_code_counter') IS NULL
            THEN 'public.kbm_code_counter is absent'::text
        ELSE query_to_xml(
            'SELECT * FROM public.kbm_code_counter',
            true,
            true,
            ''
        )::text
    END AS counter_rows_xml;

-- 9. Potential next-number collisions for the BMBL/{jenis}/{YYMM}/{nnnnnn}
-- format used by the current kbm_next_code source. Rows are returned only
-- when the next counter value is not above the existing maximum.
SELECT
    CASE
        WHEN to_regclass('public.kbm_code_counter') IS NULL
            THEN 'Counter table is absent; collision comparison cannot run.'::text
        WHEN (
            SELECT count(*)
            FROM pg_attribute AS a
            WHERE a.attrelid = to_regclass('public.kbm_code_counter')
              AND a.attnum > 0
              AND NOT a.attisdropped
              AND a.attname IN ('jenis_kode', 'periode', 'nilai_terakhir')
        ) < 3
            THEN 'Counter table is missing one or more expected columns.'::text
        ELSE query_to_xml(
            $audit$
                SELECT
                    compared.jenis_kode,
                    compared.periode,
                    compared.max_existing_number,
                    compared.counter_value,
                    compared.next_generated_number,
                    'next generated number is at or below an existing code' AS collision_reason
                FROM (
                    SELECT
                        coalesce(e.jenis_kode, c.jenis_kode::text) AS jenis_kode,
                        coalesce(e.periode, btrim(c.periode::text)) AS periode,
                        e.max_existing_number,
                        c.nilai_terakhir AS counter_value,
                        CASE
                            WHEN c.jenis_kode IS NULL THEN 1::bigint
                            ELSE c.nilai_terakhir + 1
                        END AS next_generated_number
                    FROM (
                        SELECT
                            split_part(k.kode::text, '/', 2) AS jenis_kode,
                            split_part(k.kode::text, '/', 3) AS periode,
                            max(split_part(k.kode::text, '/', 4)::bigint) AS max_existing_number
                        FROM public.kbm AS k
                        WHERE k.kode::text ~ '^BMBL/[^/]+/[0-9]{4}/[0-9]{6}$'
                        GROUP BY
                            split_part(k.kode::text, '/', 2),
                            split_part(k.kode::text, '/', 3)
                    ) AS e
                    FULL OUTER JOIN public.kbm_code_counter AS c
                        ON c.jenis_kode::text = e.jenis_kode
                       AND btrim(c.periode::text) = e.periode
                ) AS compared
                WHERE compared.max_existing_number IS NOT NULL
                  AND compared.max_existing_number >= compared.next_generated_number
                ORDER BY compared.jenis_kode, compared.periode
            $audit$,
            true,
            true,
            ''
        )::text
    END AS potential_collision_rows_xml;

-- 9b. Existing KBM codes not matching the current counter-generated format.
-- These rows cannot be compared to the counter by the query above.
SELECT k.kode
FROM public.kbm AS k
WHERE k.kode IS NULL
   OR k.kode::text !~ '^BMBL/[^/]+/[0-9]{4}/[0-9]{6}$'
ORDER BY k.kode;

-- 10. Duplicate active, non-empty schedules (same predicate as the current
-- partial unique index in the migration source).
SELECT
    k.tanggal,
    k.kelompok_belajar_kode,
    k.jam_mulai,
    count(*) AS active_rows,
    array_agg(k.kode::text ORDER BY k.kode::text) AS kbm_kodes
FROM public.kbm AS k
WHERE coalesce(k.jam_kosong, false) = false
  AND coalesce(k.batal, false) = false
GROUP BY k.tanggal, k.kelompok_belajar_kode, k.jam_mulai
HAVING count(*) > 1
ORDER BY k.tanggal, k.kelompok_belajar_kode, k.jam_mulai;
