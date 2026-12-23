-- DRAFT ONLY: backend KBM Supabase/PostgreSQL.
-- Tidak dijalankan otomatis. Periksa seluruh preflight dan gerbang dampak
-- sebelum penerapan. Struktur dasar mengikuti spesifikasi yang diberikan;
-- verifikasi kembali terhadap katalog Supabase aktual.
--
-- Frontend saat ini masih membaca master_tentor secara langsung. Bagian
-- pencabutan SELECT master_tentor di bawah harus diterapkan setelah frontend
-- memakai kbm_actor() dan kbm_list_active_tentors(), atau halaman KBM lama
-- akan gagal memuat tentor. Jangan memeriksa atau mengubah source Delphi;
-- konfirmasi role koneksinya dengan pemilik aplikasi sebelum grant diubah.
--
-- Kontrak frontend/RPC saat ini:
-- - kbm_actor() adalah sumber identitas dan level akun.
-- - kbm_list_active_tentors() hanya untuk admin level 3/4.
-- - Level 2 tidak boleh mengirim tentor_kode untuk menentukan identitas sendiri.
-- - Level 3/4 boleh memilih tentor aktif, termasuk tentor tanpa akun web.
-- - p_tanggal dan p_jenis_kode pada kbm_update() tidak dapat diubah setelah dibuat.
--   Frontend harus men-submit nilai lama sebagai nilai read-only atau mengirim nilai
--   yang sama; frontend harus menampilkan pesan perubahan ke bisnis sebelum deploy.
-- - Perubahan jenis pada kelompok yang masih direferensikan oleh KBM diblokir
--   oleh trigger database di bawah ini.

-------------------------------------------------------------------------------
-- 1. PREFLIGHT READ-ONLY: jalankan dan tinjau hasil sebelum perubahan.
-------------------------------------------------------------------------------

-- Kolom, tipe, nullability, default objek sumber.
SELECT table_name, ordinal_position, column_name, data_type, udt_name,
       is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('kbm', 'staff', 'master_tentor',
                     'kelompok_belajar', 'master_jenis_bimbingan')
ORDER BY table_name, ordinal_position;

-- Constraint aktual, khususnya chk_kbm_jam.
SELECT t.relname AS table_name, c.conname, c.contype,
       pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint AS c
JOIN pg_class AS t ON t.oid = c.conrelid
JOIN pg_namespace AS n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname IN ('kbm', 'staff', 'master_tentor',
                    'kelompok_belajar', 'master_jenis_bimbingan')
ORDER BY t.relname, c.conname;

-- Index aktual, termasuk apakah index jadwal yang setara sudah ada.
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('kbm', 'staff', 'master_tentor',
                    'kelompok_belajar', 'master_jenis_bimbingan')
ORDER BY tablename, indexname;

-- Status fisik index; invalid/not-ready/not-live tidak melindungi duplikasi.
SELECT ix.relname AS index_name,
       i.indisunique, i.indisvalid, i.indisready, i.indislive,
       pg_get_indexdef(i.indexrelid) AS definition,
       pg_get_expr(i.indpred, i.indrelid) AS predicate
FROM pg_index AS i
JOIN pg_class AS ix ON ix.oid = i.indexrelid
WHERE i.indrelid = 'public.kbm'::regclass
ORDER BY ix.relname;

-- Trigger aktual; periksa interaksi dengan audit dan guard jenis yang ditambahkan draft ini.
SELECT c.relname AS table_name, t.tgname, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger AS t
JOIN pg_class AS c ON c.oid = t.tgrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('kbm', 'staff', 'master_tentor',
                    'kelompok_belajar', 'master_jenis_bimbingan')
  AND NOT t.tgisinternal
ORDER BY c.relname, t.tgname;

-- Nama/predicate policy aktual. Policy lama yang diketahui dari audit bernama
-- "authenticated can read kbm" dan menggunakan USING (true); konfirmasi di sini.
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'kbm'
ORDER BY policyname;

-- Fungsi, signature, owner, SECURITY DEFINER, search_path, dan ACL aktual.
SELECT n.nspname AS schema_name, p.proname,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       p.proacl AS execute_acl
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('kbm_actor', 'kbm_list_active_tentors', 'kbm_next_code',
                    'kbm_guard_used_group_type',
                    'kbm_create', 'kbm_update', 'kbm_cancel')
ORDER BY p.proname, arguments;

-- Status RLS, FORCE RLS, dan owner tabel sumber.
SELECT c.relname AS table_name, pg_get_userbyid(c.relowner) AS table_owner,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
      'kbm', 'staff', 'master_tentor', 'kelompok_belajar',
      'master_jenis_bimbingan', 'kbm_code_counter'
  );

-- Grant tulis langsung KBM di level tabel (termasuk PUBLIC).
SELECT c.relname AS table_name,
       CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
       x.privilege_type, x.is_grantable
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(
    coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
) AS x
WHERE n.nspname = 'public' AND c.relname = 'kbm'
  AND x.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
ORDER BY grantee, x.privilege_type;

-- Grant tulis langsung KBM tingkat kolom (INSERT/UPDATE).
SELECT a.attname AS column_name,
       CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
       x.privilege_type, x.is_grantable
FROM pg_attribute AS a
JOIN pg_class AS c ON c.oid = a.attrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS x
WHERE n.nspname = 'public' AND c.relname = 'kbm'
  AND a.attnum > 0 AND NOT a.attisdropped
  AND x.privilege_type IN ('INSERT', 'UPDATE')
ORDER BY a.attname, grantee, x.privilege_type;

  -- Preflight eksplisit untuk hak INSERT/UPDATE/DELETE/TRUNCATE pada tabel.
  -- PUBLIC direpresentasikan sebagai grantee_oid = 0; role lain ditinjau terpisah.
  SELECT 'public.kbm'::text AS object_name,
         CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
         x.privilege_type
  FROM pg_class AS c
  CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
  ) AS x
  WHERE c.oid = 'public.kbm'::regclass
    AND x.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')
    AND (
        x.grantee = 0
        OR pg_get_userbyid(x.grantee) IN ('anon', 'authenticated')
    )
  ORDER BY grantee, x.privilege_type;

-- Hak tulis inherited lewat role membership harus ditinjau terpisah.
SELECT member_role.rolname AS member_role,
       granted_role.rolname AS granted_role,
       m.admin_option
FROM pg_auth_members AS m
JOIN pg_roles AS member_role ON member_role.oid = m.member
JOIN pg_roles AS granted_role ON granted_role.oid = m.roleid
ORDER BY member_role.rolname, granted_role.rolname;

-- Owner tepercaya yang diusulkan adalah owner tabel KBM. Pastikan owner tersebut
-- bisa membaca tabel sumber, menulis KBM/counter, menggunakan schema auth/public,
-- dan bukan role API anon/authenticated.
SELECT pg_get_userbyid(k.relowner) AS proposed_function_owner,
       r.rolsuper, r.rolbypassrls, r.rolcanlogin,
       has_schema_privilege(r.oid, 'public', 'CREATE') AS can_create_public,
       has_schema_privilege(r.oid, 'auth', 'USAGE') AS can_use_auth,
       has_table_privilege(r.oid, 'public.staff', 'SELECT') AS can_read_staff,
       has_table_privilege(r.oid, 'public.master_tentor', 'SELECT') AS can_read_tentor,
       has_table_privilege(r.oid, 'public.kelompok_belajar', 'SELECT') AS can_read_groups,
       has_table_privilege(r.oid, 'public.master_jenis_bimbingan', 'SELECT') AS can_read_kinds,
       has_table_privilege(r.oid, 'public.kbm', 'SELECT') AS can_read_kbm,
       has_table_privilege(r.oid, 'public.kbm', 'INSERT') AS can_insert_kbm,
       has_table_privilege(r.oid, 'public.kbm', 'UPDATE') AS can_update_kbm
FROM pg_class AS k
JOIN pg_namespace AS n ON n.oid = k.relnamespace
JOIN pg_roles AS r ON r.oid = k.relowner
WHERE n.nspname = 'public' AND k.relname = 'kbm';

-- Signature/ACL Auth yang dipakai oleh helper SECURITY DEFINER.
SELECT has_function_privilege(
           (SELECT relowner FROM pg_class WHERE oid = 'public.kbm'::regclass),
           'auth.uid()', 'EXECUTE'
       ) AS owner_can_execute_auth_uid,
       has_function_privilege(
           (SELECT relowner FROM pg_class WHERE oid = 'public.kbm'::regclass),
           'auth.jwt()', 'EXECUTE'
       ) AS owner_can_execute_auth_jwt;

-- RLS/owner efektif untuk setiap tabel sumber yang dibaca/ditulis SECURITY DEFINER.
-- Grant SELECT tidak cukup untuk memastikan bypass RLS. Deployment harus berhenti
-- bila owner bukan superuser/BYPASSRLS, bukan owner tabel, atau tabel FORCE RLS.
SELECT k.relname AS source_table,
       pg_get_userbyid(k.relowner) AS source_owner,
       k.relrowsecurity AS rls_enabled,
       k.relforcerowsecurity AS force_rls,
       owner_role.rolsuper AS proposed_owner_is_superuser,
       owner_role.rolbypassrls AS proposed_owner_bypasses_rls,
       k.relowner = owner_role.oid AS proposed_owner_is_source_owner,
       CASE
           WHEN NOT k.relrowsecurity THEN true
           WHEN owner_role.rolsuper OR owner_role.rolbypassrls THEN true
           WHEN k.relowner = owner_role.oid AND NOT k.relforcerowsecurity THEN true
           ELSE false
       END AS effective_owner_access_unblocked
FROM pg_class AS k
JOIN pg_namespace AS kn ON kn.oid = k.relnamespace
CROSS JOIN pg_roles AS owner_role
WHERE kn.nspname = 'public'
  AND k.relname IN (
      'kbm', 'staff', 'master_tentor', 'kelompok_belajar',
      'master_jenis_bimbingan', 'kbm_code_counter'
  )
  AND owner_role.oid = (
      SELECT relowner
      FROM pg_class
      WHERE oid = 'public.kbm'::regclass
  )
ORDER BY k.relname;

-- Periksa jadwal duplikat sebelum index unik. Hasil harus kosong.
SELECT tanggal, kelompok_belajar_kode, jam_mulai, count(*) AS row_count,
       array_agg(kode ORDER BY kode) AS kbm_kodes
FROM public.kbm
WHERE coalesce(batal, false) = false
  AND coalesce(jam_kosong, false) = false
GROUP BY tanggal, kelompok_belajar_kode, jam_mulai
HAVING count(*) > 1;

-- Periksa konsistensi jam kosong sebelum constraint diganti.
SELECT kode, tanggal, jam_mulai, jam_selesai
FROM public.kbm
WHERE coalesce(jam_kosong, false) = true
  AND (jam_selesai IS NULL OR jam_selesai <> jam_mulai);

-- KBM normal juga wajib memiliki jam selesai yang valid dan materi tidak dipakai
-- oleh constraint, tetapi tetap perlu kompatibel dengan RPC.
SELECT kode, tanggal, jam_mulai, jam_selesai, materi
FROM public.kbm
WHERE coalesce(jam_kosong, false) = false
  AND (jam_selesai IS NULL OR jam_selesai <= jam_mulai);

-- Periksa kode historis di luar format counter sebelum seeding.
SELECT kode
FROM public.kbm
WHERE kode IS NULL
   OR kode !~ '^BMBL/[^/]+/[0-9]{4}/[0-9]{6}$'
ORDER BY kode;

-- Counter: bila sudah ada, periksa struktur dan nilai, jangan membuat duplikat.
SELECT to_regclass('public.kbm_code_counter') AS counter_table;
-- Jalankan hanya jika tabel di atas sudah ada:
-- SELECT * FROM public.kbm_code_counter ORDER BY jenis_kode, periode;

-- Staff email ambigu setelah normalisasi akan ditolak oleh helper.
SELECT lower(btrim(email)) AS email_normal, count(*) AS row_count,
       array_agg(kode ORDER BY kode) AS staff_kodes
FROM public.staff
WHERE aktif = true AND nullif(btrim(email), '') IS NOT NULL
GROUP BY lower(btrim(email))
HAVING count(*) > 1;

-- Mapping level 2 harus tepat satu. Mapping tidak wajib untuk tentor tanpa akun.
SELECT s.kode AS staff_kode, count(mt.kode) AS mapping_count,
       array_agg(mt.kode ORDER BY mt.kode) FILTER (WHERE mt.kode IS NOT NULL) AS tentor_kodes
FROM public.staff AS s
LEFT JOIN public.master_tentor AS mt ON mt.staff_kode = s.kode
WHERE s.aktif = true AND s.level = 2
GROUP BY s.kode
HAVING count(mt.kode) <> 1;

-------------------------------------------------------------------------------
-- 2. CONSTRAINT chk_kbm_jam: hanya ubah bila belum memenuhi aturan baru.
--    Preflight di atas harus menunjukkan data lama kompatibel terlebih dahulu.
-------------------------------------------------------------------------------
DO $$
DECLARE
    v_def text;
    v_normalized_def text;
    v_convalidated boolean;
    v_expected_def constant text :=
        'checkjam_kosong=trueandjam_selesai=jam_mulaiorjam_kosong=falseandjam_selesai>jam_mulai';
    v_expected_swapped constant text :=
        'checkjam_kosong=falseandjam_selesai>jam_mulaiorjam_kosong=trueandjam_selesai=jam_mulai';
BEGIN
    SELECT pg_get_constraintdef(c.oid)
      INTO v_def
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.kbm'::regclass
       AND c.conname = 'chk_kbm_jam'
       AND c.contype = 'c';

    SELECT c.convalidated
      INTO v_convalidated
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.kbm'::regclass
       AND c.conname = 'chk_kbm_jam'
       AND c.contype = 'c';

    -- Normalize only formatting emitted by pg_get_constraintdef. Compare the
    -- complete boolean expression, not a few substrings that could also match
    -- a weaker/different CHECK. Tidak mengubah tipe atau nullability jam_selesai.
    v_normalized_def := regexp_replace(
        lower(coalesce(v_def, '')),
        '[[:space:]()]', '', 'g'
    );

    IF v_def IS NULL THEN
        ALTER TABLE public.kbm
            ADD CONSTRAINT chk_kbm_jam
            CHECK (
                (jam_kosong = true AND jam_selesai = jam_mulai)
                OR
                (jam_kosong = false AND jam_selesai > jam_mulai)
            );
    ELSIF coalesce(v_convalidated, false) IS DISTINCT FROM true
       OR (v_normalized_def <> v_expected_def
           AND v_normalized_def <> v_expected_swapped) THEN
        ALTER TABLE public.kbm DROP CONSTRAINT chk_kbm_jam;
        ALTER TABLE public.kbm
            ADD CONSTRAINT chk_kbm_jam
            CHECK (
                (jam_kosong = true AND jam_selesai = jam_mulai)
                OR
                (jam_kosong = false AND jam_selesai > jam_mulai)
            );
    END IF;
END;
$$;

-------------------------------------------------------------------------------
-- 3. Counter atomik. Buat hanya jika belum ada; review struktur jika sudah ada.
-------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kbm_code_counter (
    jenis_kode varchar NOT NULL,
    periode char(4) NOT NULL,
    nilai_terakhir bigint NOT NULL DEFAULT 0 CHECK (nilai_terakhir >= 0),
    CONSTRAINT kbm_code_counter_pkey PRIMARY KEY (jenis_kode, periode)
);

-- Jika tabel counter sudah ada, jangan menimpa strukturnya.
-- Hentikan deployment jika kolom, tipe, NOT NULL, PRIMARY KEY, atau CHECK
-- tidak sesuai kontrak yang dipakai kbm_next_code().
DO $$
DECLARE
    v_missing_or_wrong boolean;
    v_pk_ok boolean;
    v_check_ok boolean;
BEGIN
    IF to_regclass('public.kbm_code_counter') IS NULL THEN
        RAISE EXCEPTION 'Tabel counter gagal dibuat.';
    END IF;

    SELECT
        NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'kbm_code_counter'
              AND column_name = 'jenis_kode'
              AND data_type = 'character varying'
              AND is_nullable = 'NO'
        )
        OR NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'kbm_code_counter'
              AND column_name = 'periode'
              AND data_type = 'character'
              AND character_maximum_length = 4
              AND is_nullable = 'NO'
        )
        OR NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'kbm_code_counter'
              AND column_name = 'nilai_terakhir'
              AND data_type = 'bigint'
              AND is_nullable = 'NO'
        )
    INTO v_missing_or_wrong;

    IF v_missing_or_wrong THEN
        RAISE EXCEPTION 'Struktur public.kbm_code_counter tidak sesuai: kolom, tipe, atau NOT NULL berbeda.';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM pg_constraint AS con
        WHERE con.conrelid = 'public.kbm_code_counter'::regclass
          AND con.contype = 'p'
          AND con.conkey = ARRAY[
              (SELECT attnum FROM pg_attribute
               WHERE attrelid = 'public.kbm_code_counter'::regclass
                 AND attname = 'jenis_kode'),
              (SELECT attnum FROM pg_attribute
               WHERE attrelid = 'public.kbm_code_counter'::regclass
                 AND attname = 'periode')
          ]::smallint[]
    ) INTO v_pk_ok;

    IF NOT v_pk_ok THEN
        RAISE EXCEPTION 'PRIMARY KEY public.kbm_code_counter bukan (jenis_kode, periode).';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM pg_constraint AS con
        WHERE con.conrelid = 'public.kbm_code_counter'::regclass
          AND con.contype = 'c'
          AND con.convalidated
          AND regexp_replace(
              regexp_replace(
                  lower(pg_get_constraintdef(con.oid)),
                  '^check', '', 'g'
              ),
              '[[:space:]()]', '', 'g'
          ) = 'nilai_terakhir>=0'
    ) INTO v_check_ok;

    IF NOT v_check_ok THEN
        RAISE EXCEPTION 'CHECK nilai_terakhir >= 0 pada public.kbm_code_counter tidak ada atau tidak valid.';
    END IF;
END;
$$;

-- Seed nilai tertinggi dari kode historis valid. GREATEST tidak memundurkan counter.
-- Tinjau dahulu kode tak berformat pada preflight; seed tidak menafsirkan kode tersebut.
INSERT INTO public.kbm_code_counter (jenis_kode, periode, nilai_terakhir)
SELECT split_part(k.kode, '/', 2), split_part(k.kode, '/', 3)::char(4),
       max(split_part(k.kode, '/', 4)::bigint)
FROM public.kbm AS k
WHERE k.kode ~ '^BMBL/[^/]+/[0-9]{4}/[0-9]{6}$'
GROUP BY split_part(k.kode, '/', 2), split_part(k.kode, '/', 3)
ON CONFLICT (jenis_kode, periode) DO UPDATE
SET nilai_terakhir = GREATEST(
    public.kbm_code_counter.nilai_terakhir,
    EXCLUDED.nilai_terakhir
);

REVOKE ALL ON TABLE public.kbm_code_counter FROM PUBLIC, anon, authenticated;

-------------------------------------------------------------------------------
-- 4. Aktor dari sesi Auth. Level 2 harus tepat satu mapping tentor aktif;
--    level 3/4 tidak memerlukan mapping. Level 1 ditolak.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_actor()
RETURNS TABLE (
    actor_kode varchar,
    actor_level smallint,
    actor_tentor_kode varchar
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_email text := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));
    v_match_count integer;
    v_staff public.staff%ROWTYPE;
    v_mapping_count integer;
    v_tentor public.master_tentor%ROWTYPE;
    v_today date := (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
    IF auth.uid() IS NULL OR v_email = '' THEN
        RAISE EXCEPTION 'Sesi login tidak sah.' USING ERRCODE = '42501';
    END IF;

    SELECT count(*) INTO v_match_count
    FROM public.staff AS s
    WHERE s.aktif = true
      AND lower(btrim(coalesce(s.email, ''))) = v_email;

    IF v_match_count = 0 THEN
        RAISE EXCEPTION 'Staff aktif untuk email sesi tidak ditemukan.'
            USING ERRCODE = '42501';
    ELSIF v_match_count > 1 THEN
        RAISE EXCEPTION 'Email sesi cocok dengan lebih dari satu staff aktif.'
            USING ERRCODE = '42501';
    END IF;

    SELECT s.* INTO v_staff
    FROM public.staff AS s
    WHERE s.aktif = true
      AND lower(btrim(coalesce(s.email, ''))) = v_email;

    IF v_staff.level NOT IN (2, 3, 4) THEN
        RAISE EXCEPTION 'Level staff tidak memiliki akses KBM.'
            USING ERRCODE = '42501';
    END IF;

    IF v_staff.level = 2 THEN
        SELECT count(*) INTO v_mapping_count
        FROM public.master_tentor AS mt
        WHERE mt.staff_kode = v_staff.kode;

        IF v_mapping_count = 0 THEN
            RAISE EXCEPTION 'Mapping tentor akun tidak ditemukan.'
                USING ERRCODE = '42501';
        ELSIF v_mapping_count > 1 THEN
            RAISE EXCEPTION 'Mapping tentor akun ambigu.'
                USING ERRCODE = '42501';
        END IF;

        SELECT mt.* INTO v_tentor
        FROM public.master_tentor AS mt
        WHERE mt.staff_kode = v_staff.kode;

        IF v_tentor.aktif IS DISTINCT FROM true
           OR v_tentor.tanggal_bergabung > v_today
           OR (v_tentor.tanggal_resign IS NOT NULL
               AND v_tentor.tanggal_resign < v_today) THEN
            RAISE EXCEPTION 'Tentor hasil mapping tidak aktif.'
                USING ERRCODE = '42501';
        END IF;

        RETURN QUERY SELECT v_staff.kode, v_staff.level, v_tentor.kode;
    ELSE
        RETURN QUERY SELECT v_staff.kode, v_staff.level, NULL::varchar;
    END IF;
END;
$$;

-------------------------------------------------------------------------------
-- 5. Daftar tentor aktif khusus admin; hanya kolom aman yang dikembalikan.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_list_active_tentors()
RETURNS TABLE (kode varchar, nama varchar)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor record;
    v_today date := (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();

    IF v_actor.actor_level NOT IN (3, 4) THEN
        RAISE EXCEPTION 'Hanya admin yang dapat melihat daftar tentor.'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT mt.kode,
           coalesce(
               nullif(btrim(mt.nama), '')::varchar,
               mt.kode::varchar
           ) AS nama
    FROM public.master_tentor AS mt
    WHERE mt.aktif = true
      AND mt.tanggal_bergabung <= v_today
      AND (mt.tanggal_resign IS NULL OR mt.tanggal_resign >= v_today)
    ORDER BY coalesce(nullif(btrim(mt.nama), ''), mt.kode);
END;
$$;

-------------------------------------------------------------------------------
-- 6. Counter internal. Upsert atomik dan terpisah per jenis/periode.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_next_code(
    p_jenis_kode varchar,
    p_tanggal date
)
RETURNS varchar
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_period char(4);
    v_next bigint;
BEGIN
    IF p_jenis_kode IS NULL OR p_tanggal IS NULL THEN
        RAISE EXCEPTION 'Jenis bimbingan dan tanggal wajib diisi.';
    END IF;

    v_period := pg_catalog.to_char(p_tanggal, 'YYMM');

    INSERT INTO public.kbm_code_counter (jenis_kode, periode, nilai_terakhir)
    VALUES (p_jenis_kode, v_period, 1)
    ON CONFLICT (jenis_kode, periode) DO UPDATE
       SET nilai_terakhir = public.kbm_code_counter.nilai_terakhir + 1
    RETURNING nilai_terakhir INTO v_next;

    IF v_next > 999999 THEN
        RAISE EXCEPTION 'Nomor KBM bulan ini telah mencapai batas.';
    END IF;

    RETURN 'BMBL/' || p_jenis_kode || '/' || v_period || '/' ||
           pg_catalog.lpad(v_next::text, 6, '0');
END;
$$;

-------------------------------------------------------------------------------
-- 7. Create. Parameter dan tipe sama dengan pemanggilan JS aktual.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_create(
    p_tanggal date,
    p_jenis_kode varchar,
    p_kelompok_kode varchar,
    p_tentor_kode varchar,
    p_jam_mulai time,
    p_jam_selesai time,
    p_jam_kosong boolean,
    p_materi text,
    p_catatan text
)
RETURNS varchar
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor record;
    v_tentor_kode varchar;
    v_today date := (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
    v_code varchar;
    v_constraint text;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();

    IF p_tanggal IS NULL OR p_jam_mulai IS NULL THEN
        RAISE EXCEPTION 'Tanggal dan jam mulai wajib diisi.';
    END IF;
    IF (v_actor.actor_level IN (2, 3) AND p_tanggal < v_today - 2) OR p_tanggal > v_today THEN
        RAISE EXCEPTION 'Tanggal KBM melewati batas tanggal yang diizinkan untuk level akun.'
            USING ERRCODE = '22007';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.master_jenis_bimbingan AS j
        WHERE j.kode = p_jenis_kode AND j.aktif = true
    ) THEN
        RAISE EXCEPTION 'Jenis bimbingan tidak aktif atau tidak ditemukan.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.kelompok_belajar AS g
        WHERE g.kode = p_kelompok_kode
          AND g.aktif = true
          AND g.jenis_bimbingan_kode = p_jenis_kode
    ) THEN
        RAISE EXCEPTION 'Kelompok tidak aktif atau jenisnya tidak sesuai.';
    END IF;

    IF v_actor.actor_level = 2 THEN
        -- p_tentor_kode dari browser tidak berwenang menentukan identitas tentor.
        v_tentor_kode := v_actor.actor_tentor_kode;
    ELSE
        v_tentor_kode := p_tentor_kode;
        IF NOT EXISTS (
            SELECT 1 FROM public.master_tentor AS mt
            WHERE mt.kode = v_tentor_kode
              AND mt.aktif = true
              AND mt.tanggal_bergabung <= v_today
              AND (mt.tanggal_resign IS NULL OR mt.tanggal_resign >= v_today)
        ) THEN
            RAISE EXCEPTION 'Tentor pilihan admin tidak aktif atau tidak ditemukan.';
        END IF;
    END IF;

    IF coalesce(p_jam_kosong, false) THEN
        p_jam_selesai := p_jam_mulai;
    ELSIF p_jam_selesai IS NULL OR p_jam_selesai <= p_jam_mulai THEN
        RAISE EXCEPTION 'Jam selesai KBM normal harus lebih besar dari jam mulai.';
    END IF;
    IF NOT coalesce(p_jam_kosong, false)
       AND nullif(btrim(p_materi), '') IS NULL THEN
        RAISE EXCEPTION 'Materi wajib diisi untuk KBM normal.';
    END IF;

    v_code := public.kbm_next_code(p_jenis_kode, p_tanggal);
    BEGIN
        INSERT INTO public.kbm (
            kode, tanggal, jam_mulai, jam_selesai, kelompok_belajar_kode,
            tentor_kode, jam_kosong, materi, catatan, batal,
            created_at, created_by, updated_at, updated_by
        ) VALUES (
            v_code, p_tanggal, p_jam_mulai, p_jam_selesai, p_kelompok_kode,
            v_tentor_kode, coalesce(p_jam_kosong, false),
            nullif(btrim(p_materi), ''), nullif(btrim(p_catatan), ''), false,
            pg_catalog.now(), v_actor.actor_kode,
            pg_catalog.now(), v_actor.actor_kode
        );
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF EXISTS (
            SELECT 1
            FROM pg_index AS i
            JOIN pg_class AS ix ON ix.oid = i.indexrelid
            WHERE i.indrelid = 'public.kbm'::regclass
              AND ix.relname = v_constraint
              AND i.indisunique
              AND i.indisvalid
              AND i.indisready
              AND i.indislive
              AND i.indnkeyatts = 3
              AND pg_get_expr(i.indpred, i.indrelid) IS NOT NULL
              AND EXISTS (
                  SELECT 1
                  FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute AS a
                    ON a.attrelid = i.indrelid
                   AND a.attnum = k.attnum
                  WHERE k.ord <= i.indnkeyatts
                  GROUP BY i.indexrelid
                  HAVING array_agg(a.attname::text ORDER BY k.ord)
                         = ARRAY['tanggal','kelompok_belajar_kode','jam_mulai']::text[]
              )
              AND regexp_replace(
                  lower(coalesce(pg_get_expr(i.indpred, i.indrelid), '')),
                  '[[:space:]()]', '', 'g'
              ) IN (
                  'coalescebatal,false=falseandcoalescejam_kosong,false=false',
                  'coalescejam_kosong,false=falseandcoalescebatal,false=false'
              )
        ) THEN
            RAISE EXCEPTION 'Jadwal kelompok pada tanggal dan jam tersebut sudah terdaftar.'
                USING ERRCODE = '23505';
        END IF;
        RAISE;
    END;
    RETURN v_code;
END;
$$;

-------------------------------------------------------------------------------
-- 8. Update. Tanggal/jenis immutable karena ikut membentuk kode permanen.
-- Frontend: kedua field tetap read-only pada edit dan kirim nilai lama ke RPC.
-- Batasan jenis: jenis historis ditentukan melalui kelompok_belajar pada saat
-- KBM dibuat. Revisi ini tidak menambah kolom jenis pada tabel kbm.
-- Perlindungan wajib: kelompok_belajar.jenis_bimbingan_kode yang sudah dipakai
-- oleh KBM tidak boleh diubah. Trigger di bagian deployment menegakkan aturan
-- untuk referensi KBM yang masih tersimpan; hard-delete historis tidak dapat
-- dideteksi tanpa penyimpanan histori tambahan.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_update(
    p_kode varchar,
    p_tanggal date,
    p_jenis_kode varchar,
    p_kelompok_kode varchar,
    p_tentor_kode varchar,
    p_jam_mulai time,
    p_jam_selesai time,
    p_jam_kosong boolean,
    p_materi text,
    p_catatan text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor record;
    v_old public.kbm%ROWTYPE;
    v_tentor_kode varchar;
    v_old_jenis varchar;
    v_today date := (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
    v_constraint text;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();
    SELECT * INTO v_old
    FROM public.kbm
    WHERE kode = p_kode
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'KBM tidak ditemukan.';
    END IF;
    IF v_old.batal = true THEN
        RAISE EXCEPTION 'KBM yang sudah batal tidak dapat diedit.';
    END IF;

    IF p_tanggal IS DISTINCT FROM v_old.tanggal THEN
        RAISE EXCEPTION 'Tanggal KBM tidak dapat diubah setelah dibuat.';
    END IF;
    SELECT g.jenis_bimbingan_kode INTO v_old_jenis
    FROM public.kelompok_belajar AS g
    WHERE g.kode = v_old.kelompok_belajar_kode;
    IF p_jenis_kode IS DISTINCT FROM v_old_jenis THEN
        RAISE EXCEPTION 'Jenis bimbingan KBM tidak dapat diubah setelah dibuat.';
    END IF;

    IF v_actor.actor_level = 2 THEN
        IF v_old.tentor_kode IS DISTINCT FROM v_actor.actor_tentor_kode
           OR (v_old.created_at AT TIME ZONE 'Asia/Jakarta')::date <> v_today THEN
            RAISE EXCEPTION 'Tentor hanya dapat mengedit KBM miliknya pada hari pembuatan.'
                USING ERRCODE = '42501';
        END IF;
        v_tentor_kode := v_actor.actor_tentor_kode;
    ELSE
        v_tentor_kode := p_tentor_kode;
        IF NOT EXISTS (
            SELECT 1 FROM public.master_tentor AS mt
            WHERE mt.kode = v_tentor_kode
              AND mt.aktif = true
              AND mt.tanggal_bergabung <= v_today
              AND (mt.tanggal_resign IS NULL OR mt.tanggal_resign >= v_today)
        ) THEN
            RAISE EXCEPTION 'Tentor pilihan admin tidak aktif atau tidak ditemukan.';
        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.master_jenis_bimbingan AS j
        WHERE j.kode = p_jenis_kode AND j.aktif = true
    ) THEN
        RAISE EXCEPTION 'Jenis bimbingan tidak aktif atau tidak ditemukan.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.kelompok_belajar AS g
        WHERE g.kode = p_kelompok_kode
          AND g.aktif = true
          AND g.jenis_bimbingan_kode = p_jenis_kode
    ) THEN
        RAISE EXCEPTION 'Kelompok tidak aktif atau jenisnya tidak sesuai.';
    END IF;
    IF p_jam_mulai IS NULL THEN
        RAISE EXCEPTION 'Jam mulai wajib diisi.';
    END IF;
    IF coalesce(p_jam_kosong, false) THEN
        p_jam_selesai := p_jam_mulai;
    ELSIF p_jam_selesai IS NULL OR p_jam_selesai <= p_jam_mulai THEN
        RAISE EXCEPTION 'Jam selesai KBM normal harus lebih besar dari jam mulai.';
    END IF;
    IF NOT coalesce(p_jam_kosong, false)
       AND nullif(btrim(p_materi), '') IS NULL THEN
        RAISE EXCEPTION 'Materi wajib diisi untuk KBM normal.';
    END IF;

    BEGIN
        UPDATE public.kbm
        SET jam_mulai = p_jam_mulai,
            jam_selesai = p_jam_selesai,
            kelompok_belajar_kode = p_kelompok_kode,
            tentor_kode = v_tentor_kode,
            jam_kosong = coalesce(p_jam_kosong, false),
            materi = nullif(btrim(p_materi), ''),
            catatan = nullif(btrim(p_catatan), ''),
            updated_at = pg_catalog.now(),
            updated_by = v_actor.actor_kode
        WHERE kode = p_kode;
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF EXISTS (
            SELECT 1
            FROM pg_index AS i
            JOIN pg_class AS ix ON ix.oid = i.indexrelid
            WHERE i.indrelid = 'public.kbm'::regclass
              AND ix.relname = v_constraint
              AND i.indisunique
              AND i.indisvalid
              AND i.indisready
              AND i.indislive
              AND i.indnkeyatts = 3
              AND pg_get_expr(i.indpred, i.indrelid) IS NOT NULL
              AND EXISTS (
                  SELECT 1
                  FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute AS a
                    ON a.attrelid = i.indrelid
                   AND a.attnum = k.attnum
                  WHERE k.ord <= i.indnkeyatts
                  GROUP BY i.indexrelid
                  HAVING array_agg(a.attname::text ORDER BY k.ord)
                         = ARRAY['tanggal','kelompok_belajar_kode','jam_mulai']::text[]
              )
              AND regexp_replace(
                  lower(coalesce(pg_get_expr(i.indpred, i.indrelid), '')),
                  '[[:space:]()]', '', 'g'
              ) IN (
                  'coalescebatal,false=falseandcoalescejam_kosong,false=false',
                  'coalescejam_kosong,false=falseandcoalescebatal,false=false'
              )
        ) THEN
            RAISE EXCEPTION 'Jadwal kelompok pada tanggal dan jam tersebut sudah terdaftar.'
                USING ERRCODE = '23505';
        END IF;
        RAISE;
    END;
END;
$$;

-------------------------------------------------------------------------------
-- 9. Cancel soft-delete saja.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_cancel(p_kode varchar)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor record;
    v_old public.kbm%ROWTYPE;
    v_today date := (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();
    SELECT * INTO v_old
    FROM public.kbm
    WHERE kode = p_kode
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'KBM tidak ditemukan.';
    END IF;
    IF v_old.batal = true THEN
        RAISE EXCEPTION 'KBM sudah dibatalkan.';
    END IF;
    IF v_actor.actor_level = 2
       AND (
           v_old.tentor_kode IS DISTINCT FROM v_actor.actor_tentor_kode
           OR (v_old.created_at AT TIME ZONE 'Asia/Jakarta')::date <> v_today
       ) THEN
        RAISE EXCEPTION 'Tentor hanya dapat membatalkan KBM miliknya pada hari pembuatan.'
            USING ERRCODE = '42501';
    END IF;

    UPDATE public.kbm
    SET batal = true,
        updated_at = pg_catalog.now(),
        updated_by = v_actor.actor_kode
    WHERE kode = p_kode;
END;
$$;

-------------------------------------------------------------------------------
-- Database guard: jenis kelompok yang sudah dipakai KBM tidak boleh berubah.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_guard_used_group_type()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.jenis_bimbingan_kode IS NOT DISTINCT FROM OLD.jenis_bimbingan_kode THEN
        RETURN NEW;
    END IF;

    -- Serialize KBM writes with this check so a concurrent insert cannot race
    -- past the existence test while the group's type is being changed.
    LOCK TABLE public.kbm IN SHARE MODE;

    IF EXISTS (
        SELECT 1
        FROM public.kbm AS k
        WHERE k.kelompok_belajar_kode = OLD.kode
    ) THEN
        RAISE EXCEPTION
            'Jenis bimbingan kelompok tidak dapat diubah karena kelompok sudah digunakan oleh data KBM.'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

-------------------------------------------------------------------------------
-- 10. Satukan owner SECURITY DEFINER pada owner tabel KBM yang tepercaya.
--     Owner harus lolos preflight dan memiliki akses auth/public serta tabel.
--     Jalankan dengan role deployment yang berwenang mengubah owner/grant.
-------------------------------------------------------------------------------
DO $$
DECLARE
    v_owner name;
    v_force_rls boolean;
    v_owner_oid oid;
    v_source pg_class%ROWTYPE;
BEGIN
    SELECT pg_get_userbyid(c.relowner)::name, c.relforcerowsecurity
      INTO v_owner, v_force_rls
      FROM pg_class AS c
     WHERE c.oid = 'public.kbm'::regclass;

    IF v_owner IN ('PUBLIC', 'anon', 'authenticated') THEN
        RAISE EXCEPTION 'Owner tabel KBM bukan role owner tepercaya.';
    END IF;
    IF v_owner IS NULL
       OR NOT EXISTS (
           SELECT 1 FROM pg_roles AS r WHERE r.rolname = v_owner
       ) THEN
        RAISE EXCEPTION 'Owner tabel KBM harus berupa role PostgreSQL yang masih ada.';
    END IF;
    IF NOT has_schema_privilege(v_owner, 'public', 'CREATE')
       OR NOT has_schema_privilege(v_owner, 'public', 'USAGE')
       OR NOT has_schema_privilege(v_owner, 'auth', 'USAGE')
       OR NOT has_function_privilege(v_owner, 'auth.uid()', 'EXECUTE')
       OR NOT has_function_privilege(v_owner, 'auth.jwt()', 'EXECUTE') THEN
        RAISE EXCEPTION 'Owner tabel KBM tidak memiliki hak schema/auth yang diperlukan.';
    END IF;
    IF v_force_rls
       AND NOT (SELECT r.rolsuper OR r.rolbypassrls
                FROM pg_roles AS r WHERE r.rolname = v_owner) THEN
        RAISE EXCEPTION 'FORCE ROW LEVEL SECURITY aktif dan owner tidak bypass RLS; review desain sebelum deploy.';
    END IF;

    SELECT r.oid INTO v_owner_oid
    FROM pg_roles AS r
    WHERE r.rolname = v_owner;

    FOR v_source IN
        SELECT c.*
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN (
              'kbm', 'staff', 'master_tentor', 'kelompok_belajar',
              'master_jenis_bimbingan', 'kbm_code_counter'
          )
    LOOP
        IF v_source.relrowsecurity
           AND NOT (
               (SELECT r.rolsuper OR r.rolbypassrls
                FROM pg_roles AS r WHERE r.oid = v_owner_oid)
               OR (
                   v_source.relowner = v_owner_oid
                   AND NOT v_source.relforcerowsecurity
               )
           ) THEN
            RAISE EXCEPTION
                'Owner SECURITY DEFINER tidak memiliki akses efektif tanpa hambatan RLS pada tabel public.%.',
                v_source.relname;
        END IF;
    END LOOP;

    EXECUTE pg_catalog.format(
        'GRANT SELECT ON TABLE public.staff, public.master_tentor, public.kelompok_belajar, public.master_jenis_bimbingan TO %I',
        v_owner
    );
    EXECUTE pg_catalog.format(
        'GRANT SELECT, INSERT, UPDATE ON TABLE public.kbm, public.kbm_code_counter TO %I',
        v_owner
    );

    EXECUTE pg_catalog.format('ALTER FUNCTION public.kbm_actor() OWNER TO %I', v_owner);
    EXECUTE pg_catalog.format('ALTER FUNCTION public.kbm_list_active_tentors() OWNER TO %I', v_owner);
    EXECUTE pg_catalog.format('ALTER FUNCTION public.kbm_next_code(varchar, date) OWNER TO %I', v_owner);
    EXECUTE pg_catalog.format('ALTER FUNCTION public.kbm_guard_used_group_type() OWNER TO %I', v_owner);
    EXECUTE pg_catalog.format(
        'ALTER FUNCTION public.kbm_create(date, varchar, varchar, varchar, time, time, boolean, text, text) OWNER TO %I',
        v_owner
    );
    EXECUTE pg_catalog.format(
        'ALTER FUNCTION public.kbm_update(varchar, date, varchar, varchar, varchar, time, time, boolean, text, text) OWNER TO %I',
        v_owner
    );
    EXECUTE pg_catalog.format('ALTER FUNCTION public.kbm_cancel(varchar) OWNER TO %I', v_owner);

    IF NOT has_function_privilege(v_owner, 'public.kbm_actor()', 'EXECUTE')
       OR NOT has_function_privilege(
           v_owner,
           'public.kbm_next_code(character varying,date)',
           'EXECUTE'
       )
       OR NOT has_function_privilege(
           v_owner,
           'public.kbm_guard_used_group_type()',
           'EXECUTE'
       ) THEN
        RAISE EXCEPTION 'Owner SECURITY DEFINER tidak dapat menjalankan helper KBM yang diperlukan.';
    END IF;
    IF NOT has_function_privilege(v_owner, 'public.kbm_create(date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)', 'EXECUTE')
       OR NOT has_function_privilege(v_owner, 'public.kbm_update(character varying,date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)', 'EXECUTE')
       OR NOT has_function_privilege(v_owner, 'public.kbm_cancel(character varying)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Owner RPC tidak memiliki hak EXECUTE yang konsisten.';
    END IF;
END;
$$;

-- Nama trigger ini dikelola oleh draft ini; hanya trigger bernama sama yang diganti.
DROP TRIGGER IF EXISTS trg_kbm_guard_used_group_type
    ON public.kelompok_belajar;
CREATE TRIGGER trg_kbm_guard_used_group_type
BEFORE UPDATE OF jenis_bimbingan_kode
ON public.kelompok_belajar
FOR EACH ROW
EXECUTE FUNCTION public.kbm_guard_used_group_type();

-- 11. RLS baca KBM. Hilangkan policy permissive lama dan policy SELECT/ALL lain
--     yang berlaku bagi authenticated/PUBLIC sebelum menambah policy pembatas.
-------------------------------------------------------------------------------
ALTER TABLE public.kbm ENABLE ROW LEVEL SECURITY;

-- Nama yang diketahui dari audit sebelumnya; DROP aman bila sudah tidak ada.
DROP POLICY IF EXISTS "authenticated can read kbm" ON public.kbm;

-- Hindari mengandalkan satu nama: hapus semua policy baca yang applicable.
-- Nama aktual dibaca dari pg_policy; preflight pg_policies di atas harus direview.
DO $$
DECLARE
    v_policy_name name;
BEGIN
    FOR v_policy_name IN
        SELECT DISTINCT p.polname
        FROM pg_catalog.pg_policy AS p
        JOIN pg_catalog.pg_class AS c ON c.oid = p.polrelid
        JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL unnest(p.polroles) AS r(role_oid)
        WHERE n.nspname = 'public'
          AND c.relname = 'kbm'
          AND p.polcmd IN ('r', '*') -- SELECT atau ALL
          AND CASE
              WHEN r.role_oid IS NULL THEN false
              WHEN r.role_oid = 0 THEN true
              WHEN r.role_oid > 0 THEN
                  pg_catalog.pg_has_role(
                      'authenticated',
                      r.role_oid,
                      'USAGE'
                  )
              ELSE false
          END
    LOOP
        EXECUTE pg_catalog.format(
            'DROP POLICY %I ON public.kbm', v_policy_name
        );
    END LOOP;
END;
$$;

CREATE POLICY kbm_read_by_actor
ON public.kbm
FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.kbm_actor() AS a
        WHERE a.actor_level IN (3, 4)
           OR (a.actor_level = 2
               AND a.actor_tentor_kode = public.kbm.tentor_kode)
    )
);

-------------------------------------------------------------------------------
-- 12. Partial unique index. Periksa definisi index dari preflight terlebih dulu.
-------------------------------------------------------------------------------
DO $$
DECLARE
    v_named_def text;
    v_named_valid boolean;
    v_named_ready boolean;
    v_named_live boolean;
    v_named_unique boolean;
    v_named_key_ok boolean;
    v_named_predicate_ok boolean;
    v_equivalent_exists boolean;
BEGIN
    SELECT pg_get_indexdef(i.indexrelid),
           i.indisvalid, i.indisready, i.indislive, i.indisunique,
           (
               i.indnkeyatts = 3
               AND (
                   SELECT array_agg(a.attname::text ORDER BY k.ord)
                   FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                   JOIN pg_attribute AS a
                     ON a.attrelid = i.indrelid
                    AND a.attnum = k.attnum
                   WHERE k.ord <= i.indnkeyatts
               ) = ARRAY['tanggal','kelompok_belajar_kode','jam_mulai']::text[]
           ),
           (
               regexp_replace(
                   lower(coalesce(pg_get_expr(i.indpred, i.indrelid), '')),
                   '[[:space:]()]', '', 'g'
               ) IN (
                   'coalescebatal,false=falseandcoalescejam_kosong,false=false',
                   'coalescejam_kosong,false=falseandcoalescebatal,false=false'
               )
           )
      INTO v_named_def, v_named_valid, v_named_ready, v_named_live,
           v_named_unique, v_named_key_ok, v_named_predicate_ok
      FROM pg_index AS i
      JOIN pg_class AS ix ON ix.oid = i.indexrelid
     WHERE i.indrelid = 'public.kbm'::regclass
       AND ix.relname = 'ux_kbm_jadwal_aktif';

    SELECT EXISTS (
        SELECT 1
        FROM pg_index AS i
        CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute AS a
          ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE i.indrelid = 'public.kbm'::regclass
          AND i.indisunique
          AND i.indisvalid
          AND i.indisready
          AND i.indislive
          AND i.indnkeyatts = 3
          AND k.ord <= i.indnkeyatts
        GROUP BY i.indexrelid, i.indpred, i.indrelid
        HAVING array_agg(a.attname::text ORDER BY k.ord)
                   = ARRAY['tanggal', 'kelompok_belajar_kode', 'jam_mulai']::text[]
           AND regexp_replace(
                  lower(coalesce(pg_get_expr(i.indpred, i.indrelid), '')),
                   '[[:space:]()]', '', 'g'
              ) IN (
                  'coalescebatal,false=falseandcoalescejam_kosong,false=false',
                  'coalescejam_kosong,false=falseandcoalescebatal,false=false'
              )
    ) INTO v_equivalent_exists;

    IF v_named_def IS NOT NULL AND (
           v_named_valid IS DISTINCT FROM true
           OR v_named_ready IS DISTINCT FROM true
           OR            v_named_live IS DISTINCT FROM true
           OR coalesce(v_named_unique, false) IS DISTINCT FROM true
           OR coalesce(v_named_key_ok, false) IS DISTINCT FROM true
           OR coalesce(v_named_predicate_ok, false) IS DISTINCT FROM true
       ) THEN
            RAISE EXCEPTION 'Index ux_kbm_jadwal_aktif ada tetapi bernama salah status, bukan unique, atau definisinya berbeda; review/manual repair sebelum penerapan.';
    ELSIF v_named_def IS NULL AND NOT v_equivalent_exists THEN
        CREATE UNIQUE INDEX ux_kbm_jadwal_aktif
        ON public.kbm (tanggal, kelompok_belajar_kode, jam_mulai)
            WHERE coalesce(jam_kosong, false) = false
              AND coalesce(batal, false) = false;
    END IF;
END;
$$;

-------------------------------------------------------------------------------
-- 13. Grants: hanya SELECT untuk tabel KBM, tulis melalui RPC.
--     Pencabutan tulis dapat memengaruhi Delphi bila memakai role yang sama.
-------------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.kbm
FROM PUBLIC, anon, authenticated;
-- Cabut juga grant DML tingkat kolom, termasuk jika tabel memiliki kolom
-- tambahan. Loop hanya menyentuh PUBLIC/anon/authenticated; role lain tidak
-- dicabut otomatis dan harus ditinjau dari hasil preflight.
DO $$
DECLARE
    v_col_grant record;
    v_grantee_sql text;
BEGIN
    FOR v_col_grant IN
        SELECT DISTINCT a.attname, x.grantee, x.privilege_type, r.rolname
        FROM pg_attribute AS a
        JOIN pg_class AS c ON c.oid = a.attrelid
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS x
        LEFT JOIN pg_roles AS r ON r.oid = x.grantee
        WHERE n.nspname = 'public'
          AND c.relname = 'kbm'
          AND a.attnum > 0 AND NOT a.attisdropped
          AND x.privilege_type IN ('INSERT', 'UPDATE')
          AND (
              x.grantee = 0
              OR r.rolname IN ('anon', 'authenticated')
          )
    LOOP
        v_grantee_sql := CASE
            WHEN v_col_grant.grantee = 0 THEN 'PUBLIC'
            ELSE pg_catalog.format('%I', v_col_grant.rolname)
        END;
        EXECUTE pg_catalog.format(
            'REVOKE %s (%I) ON TABLE public.kbm FROM %s',
            v_col_grant.privilege_type,
            v_col_grant.attname,
            v_grantee_sql
        );
    END LOOP;
END;
$$;
GRANT SELECT ON TABLE public.kbm TO authenticated;

REVOKE ALL ON FUNCTION public.kbm_actor() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kbm_list_active_tentors() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kbm_next_code(varchar, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kbm_guard_used_group_type() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kbm_create(date, varchar, varchar, varchar, time, time, boolean, text, text)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kbm_update(varchar, date, varchar, varchar, varchar, time, time, boolean, text, text)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kbm_cancel(varchar) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.kbm_actor() TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_list_active_tentors() TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_create(date, varchar, varchar, varchar, time, time, boolean, text, text)
TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_update(varchar, date, varchar, varchar, varchar, time, time, boolean, text, text)
TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_cancel(varchar) TO authenticated;

-------------------------------------------------------------------------------
-- 14. master_tentor grants dan RLS sengaja tidak diubah. Frontend saat ini masih
--     membaca tabel tersebut langsung; penutupan akses perlu perubahan terpisah.

-------------------------------------------------------------------------------
-- 15. POST-DEPLOYMENT VERIFICATION (read-only).
-------------------------------------------------------------------------------
DO $$
DECLARE
    v_expected text[] := ARRAY[
        'kbm_actor',
        'kbm_list_active_tentors',
        'kbm_next_code',
        'kbm_guard_used_group_type',
        'kbm_create',
        'kbm_update',
        'kbm_cancel'
    ];
    v_missing text[];
BEGIN
    SELECT array_agg(name ORDER BY name)
      INTO v_missing
      FROM unnest(v_expected) AS name
     WHERE NOT EXISTS (
         SELECT 1
         FROM pg_proc AS p
         JOIN pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname = name
           AND p.prokind = 'f'
     );

    IF coalesce(cardinality(v_missing), 0) > 0 THEN
        RAISE EXCEPTION 'Fungsi KBM wajib belum ada: %.', array_to_string(v_missing, ', ');
    END IF;
END;
$$;

SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'kbm'
ORDER BY policyname;

SELECT c.relname AS table_name, c.relrowsecurity, c.relforcerowsecurity,
       pg_get_userbyid(c.relowner) AS table_owner
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
      'kbm', 'staff', 'master_tentor', 'kelompok_belajar',
      'master_jenis_bimbingan', 'kbm_code_counter'
  );

-- Pasca-deploy: owner harus tetap lolos pemeriksaan akses efektif RLS.
SELECT k.relname AS source_table,
       pg_get_userbyid(k.relowner) AS source_owner,
       k.relrowsecurity,
       k.relforcerowsecurity,
       CASE
           WHEN NOT k.relrowsecurity THEN true
           WHEN owner_role.rolsuper OR owner_role.rolbypassrls THEN true
           WHEN k.relowner = owner_role.oid AND NOT k.relforcerowsecurity THEN true
           ELSE false
       END AS effective_owner_access_unblocked
FROM pg_class AS k
JOIN pg_namespace AS kn ON kn.oid = k.relnamespace
CROSS JOIN pg_roles AS owner_role
WHERE kn.nspname = 'public'
  AND k.relname IN (
      'kbm', 'staff', 'master_tentor', 'kelompok_belajar',
      'master_jenis_bimbingan', 'kbm_code_counter'
  )
  AND owner_role.oid = (
      SELECT relowner FROM pg_class WHERE oid = 'public.kbm'::regclass
  )
ORDER BY k.relname;

SELECT ix.relname AS index_name,
       i.indisunique, i.indisvalid, i.indisready, i.indislive,
       pg_get_indexdef(i.indexrelid) AS definition,
       pg_get_expr(i.indpred, i.indrelid) AS predicate
FROM pg_index AS i
JOIN pg_class AS ix ON ix.oid = i.indexrelid
WHERE i.indrelid = 'public.kbm'::regclass
ORDER BY ix.relname;

SELECT conname, convalidated, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.kbm'::regclass
ORDER BY conname;

SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef, p.proconfig, p.proacl
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('kbm_actor', 'kbm_list_active_tentors', 'kbm_next_code',
                    'kbm_guard_used_group_type',
                    'kbm_create', 'kbm_update', 'kbm_cancel')
ORDER BY p.proname, arguments;

SELECT t.tgname,
       t.tgenabled,
       pg_get_triggerdef(t.oid) AS trigger_definition,
       p.prosecdef AS trigger_function_security_definer,
       pg_get_userbyid(p.proowner) AS trigger_function_owner,
       p.proconfig AS trigger_function_settings,
       p.proowner = rel.relowner AS trigger_function_owned_by_group_owner,
       coalesce('search_path=""' = ANY(p.proconfig), false)
           AS trigger_function_has_empty_search_path
FROM pg_trigger AS t
JOIN pg_class AS rel ON rel.oid = t.tgrelid
JOIN pg_namespace AS n ON n.oid = rel.relnamespace
JOIN pg_proc AS p ON p.oid = t.tgfoid
WHERE n.nspname = 'public'
  AND rel.relname = 'kelompok_belajar'
  AND t.tgname = 'trg_kbm_guard_used_group_type'
  AND NOT t.tgisinternal;

-- All seven SECURITY DEFINER functions must share the KBM table owner and
-- retain the empty search_path. The dependency checks must return true.
SELECT count(DISTINCT p.proowner) = 1 AS all_kbm_functions_share_owner,
       bool_and(p.prosecdef) AS all_are_security_definer,
       bool_and(coalesce('search_path=""' = ANY(p.proconfig), false))
           AS all_have_empty_search_path,
       bool_and(pg_get_userbyid(p.proowner) = pg_get_userbyid(k.relowner))
           AS all_owned_by_kbm_table_owner
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
CROSS JOIN pg_class AS k
JOIN pg_namespace AS kn ON kn.oid = k.relnamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('kbm_actor', 'kbm_list_active_tentors', 'kbm_next_code',
                    'kbm_guard_used_group_type',
                    'kbm_create', 'kbm_update', 'kbm_cancel')
  AND kn.nspname = 'public' AND k.relname = 'kbm';

SELECT
    has_function_privilege(
        (SELECT proowner FROM pg_proc WHERE oid = 'public.kbm_create(date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)'::regprocedure),
        'public.kbm_actor()', 'EXECUTE'
    ) AS create_owner_can_execute_actor,
    has_function_privilege(
        (SELECT proowner FROM pg_proc WHERE oid = 'public.kbm_update(character varying,date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)'::regprocedure),
        'public.kbm_actor()', 'EXECUTE'
    ) AS update_owner_can_execute_actor,
    has_function_privilege(
        (SELECT proowner FROM pg_proc WHERE oid = 'public.kbm_cancel(character varying)'::regprocedure),
        'public.kbm_actor()', 'EXECUTE'
    ) AS cancel_owner_can_execute_actor,
    has_function_privilege(
        (SELECT proowner FROM pg_proc WHERE oid = 'public.kbm_create(date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)'::regprocedure),
        'public.kbm_next_code(character varying,date)', 'EXECUTE'
    ) AS create_owner_can_execute_next_code;

-- Counter internal harus tidak dapat dipanggil langsung oleh role API.
SELECT
    has_function_privilege('authenticated', 'public.kbm_next_code(character varying,date)', 'EXECUTE') AS auth_can_execute_counter,
    has_function_privilege('anon', 'public.kbm_next_code(character varying,date)', 'EXECUTE') AS anon_can_execute_counter,
    has_function_privilege(
        (SELECT relowner FROM pg_class WHERE oid = 'public.kbm'::regclass),
        'public.kbm_next_code(character varying,date)',
        'EXECUTE'
    ) AS owner_can_execute_counter;

-- Role EXECUTE yang diharapkan: authenticated untuk actor/list/create/update/cancel;
-- bukan authenticated untuk counter internal; anon tidak boleh mengeksekusi fungsi KBM.
SELECT
    has_function_privilege('authenticated', 'public.kbm_actor()', 'EXECUTE') AS auth_actor,
    has_function_privilege('authenticated', 'public.kbm_list_active_tentors()', 'EXECUTE') AS auth_tentor_list,
    has_function_privilege('authenticated', 'public.kbm_create(date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)', 'EXECUTE') AS auth_create,
    has_function_privilege('authenticated', 'public.kbm_update(character varying,date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)', 'EXECUTE') AS auth_update,
    has_function_privilege('authenticated', 'public.kbm_cancel(character varying)', 'EXECUTE') AS auth_cancel,
    has_function_privilege('authenticated', 'public.kbm_next_code(character varying,date)', 'EXECUTE') AS auth_internal_counter,
    has_function_privilege('anon', 'public.kbm_actor()', 'EXECUTE') AS anon_actor,
    has_function_privilege('anon', 'public.kbm_create(date,character varying,character varying,character varying,time without time zone,time without time zone,boolean,text,text)', 'EXECUTE') AS anon_create;

-- Tampilkan seluruh grant EXECUTE langsung, termasuk PUBLIC dan role tambahan.
-- Review agar hanya owner inheren dan role yang memang diperlukan tersisa.
SELECT p.proname,
       CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee,
       a.privilege_type, a.is_grantable
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(
    coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
) AS a
LEFT JOIN pg_roles AS r ON r.oid = a.grantee
WHERE n.nspname = 'public'
  AND p.proname IN ('kbm_actor', 'kbm_list_active_tentors', 'kbm_next_code',
                    'kbm_guard_used_group_type',
                    'kbm_create', 'kbm_update', 'kbm_cancel')
  AND a.privilege_type = 'EXECUTE'
ORDER BY p.proname, grantee;

-- Table-level DML should be false for PUBLIC/anon/authenticated.
SELECT has_table_privilege('authenticated', 'public.kbm', 'INSERT') AS auth_insert,
       has_table_privilege('authenticated', 'public.kbm', 'UPDATE') AS auth_update,
       has_table_privilege('authenticated', 'public.kbm', 'DELETE') AS auth_delete,
       has_table_privilege('authenticated', 'public.kbm', 'TRUNCATE') AS auth_truncate,
       has_table_privilege('anon', 'public.kbm', 'INSERT') AS anon_insert,
       has_table_privilege('anon', 'public.kbm', 'UPDATE') AS anon_update,
       has_table_privilege('anon', 'public.kbm', 'DELETE') AS anon_delete,
       has_table_privilege('anon', 'public.kbm', 'TRUNCATE') AS anon_truncate;

-- Daftar ACL tabel/kolom yang tersisa untuk review langsung.
SELECT c.relname AS table_name,
       CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
       x.privilege_type
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(
    coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
) AS x
WHERE n.nspname = 'public'
  AND c.relname = 'kbm'
  AND x.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')
ORDER BY grantee, x.privilege_type;

SELECT a.attname AS column_name,
       CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
       x.privilege_type
FROM pg_attribute AS a
JOIN pg_class AS c ON c.oid = a.attrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS x
WHERE n.nspname = 'public'
  AND c.relname = 'kbm'
  AND a.attnum > 0
  AND NOT a.attisdropped
  AND x.privilege_type IN ('INSERT','UPDATE')
ORDER BY a.attname, grantee, x.privilege_type;

SELECT jenis_kode, periode, nilai_terakhir
FROM public.kbm_code_counter
ORDER BY jenis_kode, periode;

-- Pastikan tidak ada duplikasi jadwal aktif setelah index terpasang.
SELECT tanggal, kelompok_belajar_kode, jam_mulai, count(*) AS row_count
FROM public.kbm
WHERE coalesce(batal, false) = false
  AND coalesce(jam_kosong, false) = false
GROUP BY tanggal, kelompok_belajar_kode, jam_mulai
HAVING count(*) > 1;
