-- DRAFT ONLY: izin mengajar dan KBM pengganti.
-- Ditinjau berurutan; TIDAK dijalankan otomatis.
-- Tidak mengubah rumus get_fee, tidak menulis ke saldo_tentor, dan tidak mengubah
-- signature RPC KBM lama. Sebelum penerapan, jalankan semua query pra-pemeriksaan
-- secara terpisah dan pastikan hasilnya sudah ditinjau.
--
-- Asumsi sesuai source frontend/backend saat ini:
--   public.kbm_actor() -> actor_kode, actor_level, actor_tentor_kode
--   public.kbm_create(date,varchar,varchar,varchar,time,time,boolean,text,text)
--   public.kbm_update(varchar,varchar,varchar,time,time,boolean,text,text)
--   public.master_tentor: kode,nama,staff_kode,aktif,tanggal_bergabung,tanggal_resign
--   public.kelompok_belajar: kode,nama,jenis_bimbingan_kode,tingkat,catatan
--   public.kbm: kode,tanggal,jam_mulai,jam_selesai,kelompok_belajar_kode,tentor_kode,
--              jam_kosong,materi,catatan,batal,created_at,created_by,updated_at,updated_by
--
-- PRA-PEMERIKSAAN (SELECT saja; jalankan manual sebelum blok transaksi):
-- 1. Periksa struktur tabel dan tipe kolom FK yang akan dipakai:
-- SELECT table_name,column_name,data_type,udt_name,is_nullable
-- FROM information_schema.columns
-- WHERE table_schema='public' AND table_name IN
-- ('staff','master_tentor','kelompok_belajar','kbm','tentor_bonus')
-- ORDER BY table_name,ordinal_position;
-- 2. Pastikan fungsi dan signature yang benar-benar terpasang cocok dengan asumsi:
--    source sql/kbm_migration.sql di workspace memiliki draft signature lama yang berbeda;
--    signature database 8-parameter yang dikonfirmasi pemilik sistem menjadi kontrak target.
-- SELECT p.proname,pg_get_function_identity_arguments(p.oid),
--        pg_get_function_result(p.oid),p.prosecdef,p.proacl
-- FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
-- WHERE n.nspname='public' AND p.proname IN
-- ('kbm_actor','kbm_create','kbm_update','kbm_cancel','rekap_bimbingan','estimasi_fee_tentor','laporan_fee_tentor_saya','get_fee');
-- 3. Pastikan tidak ada referensi duplikat (kolom ini belum ada pada baseline):
--    sebelum penerapan, pastikan izin_tentor dan izin_refno belum dibuat manual.
-- 4. Pastikan owner fungsi SECURITY DEFINER dapat membaca/menulis tabel terkait,
--    dan RLS/FORCE RLS tidak menggagalkan akses fungsi owner.
-- 5. Pastikan master_tentor.kode dan kbm.tentor_kode kompatibel secara tipe.
--
-- TINJAUAN MIGRASI:
-- - kbm_create/kbm_update lama tetap berfungsi untuk KBM tanpa izin_refno.
-- - KBM berizin memakai kbm_create_with_izin/kbm_update_with_izin.
-- - Trigger memvalidasi relasi juga untuk pemanggilan RPC lama dan SQL langsung.
-- - Edit izin yang sudah dipakai hanya boleh mengubah jam informasi/alasan;
--   tanggal, kelompok, dan tentor pengganti dikunci agar KBM tetap cocok.
-- - Pengajuan tanpa tentor pengganti tetap sah, tetapi refno tersebut tidak dapat
--   dipakai pada KBM pengganti sampai ada pengganti aktif yang ditetapkan.

BEGIN;

-- Fail before schema changes if the deployed KBM contracts differ from the
-- database contract supplied for this migration.
DO $preflight$
BEGIN
    IF to_regprocedure('public.kbm_actor()') IS NULL
       OR to_regprocedure('public.kbm_create(date,varchar,varchar,varchar,time,time,boolean,text,text)') IS NULL
       OR to_regprocedure('public.kbm_update(varchar,varchar,varchar,time,time,boolean,text,text)') IS NULL THEN
        RAISE EXCEPTION 'KBM RPC signature mismatch; review pg_get_function_identity_arguments before applying.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_proc p
        WHERE p.oid IN (
            to_regprocedure('public.kbm_actor()'),
            to_regprocedure('public.kbm_create(date,varchar,varchar,varchar,time,time,boolean,text,text)'),
            to_regprocedure('public.kbm_update(varchar,varchar,varchar,time,time,boolean,text,text)'),
            to_regprocedure('public.kbm_cancel(varchar)'),
            to_regprocedure('public.kbm_list_active_tentors()'),
            to_regprocedure('public.kbm_next_code(varchar,date)')
        )
          AND (p.prosecdef IS DISTINCT FROM TRUE
               OR NOT (coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=""']::text[])
    ) THEN
        RAISE EXCEPTION 'Existing KBM SECURITY DEFINER functions must use an empty search_path.';
    END IF;
END;
$preflight$;

-------------------------------------------------------------------------------
-- 1. Nomor referensi berurutan per bulan, independen dari counter kode KBM.
-------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.izin_tentor_code_counter (
    periode char(4) PRIMARY KEY,
    nilai_terakhir bigint NOT NULL DEFAULT 0 CHECK (nilai_terakhir >= 0)
);
REVOKE ALL ON TABLE public.izin_tentor_code_counter FROM PUBLIC, anon, authenticated;

-------------------------------------------------------------------------------
-- 2. Pengajuan izin dan audit revisi.
-------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.izin_tentor (
    refno varchar(15) PRIMARY KEY
        CHECK (refno ~ '^IZN/[0-9]{4}/[0-9]{6}$'),
    tanggal date NOT NULL,
    jam_mulai time NOT NULL,
    kelompok_belajar_kode varchar NOT NULL
        REFERENCES public.kelompok_belajar(kode) ON DELETE RESTRICT,
    tentor_pengaju_kode varchar NOT NULL
        REFERENCES public.master_tentor(kode) ON DELETE RESTRICT,
    tentor_pengganti_kode varchar
        REFERENCES public.master_tentor(kode) ON DELETE RESTRICT,
    alasan text NOT NULL CHECK (nullif(btrim(alasan), '') IS NOT NULL),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    created_by varchar NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    updated_by varchar NOT NULL
);

CREATE TABLE IF NOT EXISTS public.izin_tentor_riwayat (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    refno varchar(15) NOT NULL
        REFERENCES public.izin_tentor(refno) ON DELETE RESTRICT,
    aksi text NOT NULL CHECK (aksi IN ('CREATE', 'UPDATE')),
    changed_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    changed_by varchar NOT NULL,
    data_lama jsonb,
    data_baru jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_izin_tentor_pengaju_tanggal
    ON public.izin_tentor(tentor_pengaju_kode, tanggal DESC, refno);
CREATE INDEX IF NOT EXISTS ix_izin_tentor_pengganti_tanggal
    ON public.izin_tentor(tentor_pengganti_kode, tanggal DESC)
    WHERE tentor_pengganti_kode IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_izin_tentor_riwayat_refno
    ON public.izin_tentor_riwayat(refno, changed_at, id);

ALTER TABLE public.izin_tentor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.izin_tentor_riwayat ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.izin_tentor FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.izin_tentor_riwayat FROM PUBLIC, anon, authenticated;

-------------------------------------------------------------------------------
-- 3. Kolom relasi pada KBM: nullable untuk KBM reguler, unik lintas semua KBM
--    termasuk KBM batal agar satu refno tidak pernah dipakai ulang.
-------------------------------------------------------------------------------
ALTER TABLE public.kbm ADD COLUMN IF NOT EXISTS izin_refno varchar(15);
DO $migration$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.kbm'::regclass
          AND conname = 'fk_kbm_izin_refno'
    ) THEN
        ALTER TABLE public.kbm
            ADD CONSTRAINT fk_kbm_izin_refno
            FOREIGN KEY (izin_refno)
            REFERENCES public.izin_tentor(refno)
            ON DELETE RESTRICT;
    END IF;
END;
$migration$;
CREATE UNIQUE INDEX IF NOT EXISTS ux_kbm_izin_refno
    ON public.kbm(izin_refno) WHERE izin_refno IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_kbm_izin_tanggal
    ON public.kbm(tanggal, izin_refno) WHERE izin_refno IS NOT NULL;

-------------------------------------------------------------------------------
-- 4. Internal helper: status aktif mengikuti syarat RPC tentor aktif KBM.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.izin_tentor_is_active(p_tentor_kode varchar)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.master_tentor mt
        WHERE mt.kode = p_tentor_kode
          AND mt.aktif IS TRUE
          AND mt.tanggal_bergabung <=
              (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
          AND (mt.tanggal_resign IS NULL OR mt.tanggal_resign >=
              (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date)
    );
$function$;
REVOKE ALL ON FUNCTION public.izin_tentor_is_active(varchar) FROM PUBLIC, anon, authenticated;

-------------------------------------------------------------------------------
-- 5. Buat izin. tentor pengaju SELALU berasal dari kbm_actor, tidak ada parameter
--    tentor_pengaju_kode yang dapat dimanipulasi browser.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.izin_tentor_create(
    p_tanggal date,
    p_jam_mulai time,
    p_kelompok_belajar_kode varchar,
    p_tentor_pengganti_kode varchar,
    p_alasan text
) RETURNS varchar
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor record;
    v_periode char(4) := pg_catalog.to_char(
        pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta', 'YYMM');
    v_next bigint;
    v_refno varchar(15);
    v_new public.izin_tentor%ROWTYPE;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();
    IF v_actor.actor_level <> 2 OR v_actor.actor_tentor_kode IS NULL THEN
        RAISE EXCEPTION 'Pengajuan izin hanya dapat dibuat oleh tentor level 2.'
            USING ERRCODE = '42501';
    END IF;
    IF p_tanggal IS NULL OR p_jam_mulai IS NULL
       OR p_kelompok_belajar_kode IS NULL
       OR nullif(btrim(p_alasan), '') IS NULL THEN
        RAISE EXCEPTION 'Tanggal, jam mulai, kelompok, dan alasan wajib diisi.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.kelompok_belajar kb
        WHERE kb.kode = p_kelompok_belajar_kode AND kb.aktif IS TRUE
    ) THEN
        RAISE EXCEPTION 'Kelompok belajar tidak ditemukan.';
    END IF;
    IF p_tentor_pengganti_kode IS NOT NULL
       AND NOT public.izin_tentor_is_active(p_tentor_pengganti_kode) THEN
        RAISE EXCEPTION 'Tentor pengganti tidak aktif atau tidak ditemukan.';
    END IF;

    INSERT INTO public.izin_tentor_code_counter(periode, nilai_terakhir)
    VALUES (v_periode, 1)
    ON CONFLICT (periode) DO UPDATE
       SET nilai_terakhir = public.izin_tentor_code_counter.nilai_terakhir + 1
    RETURNING nilai_terakhir INTO v_next;
    IF v_next > 999999 THEN
        RAISE EXCEPTION 'Nomor izin bulan ini telah mencapai batas.';
    END IF;
    v_refno := 'IZN/' || v_periode || '/' || pg_catalog.lpad(v_next::text, 6, '0');

    INSERT INTO public.izin_tentor(
        refno, tanggal, jam_mulai, kelompok_belajar_kode,
        tentor_pengaju_kode, tentor_pengganti_kode, alasan,
        created_by, updated_by
    ) VALUES (
        v_refno, p_tanggal, p_jam_mulai, p_kelompok_belajar_kode,
        v_actor.actor_tentor_kode, p_tentor_pengganti_kode, btrim(p_alasan),
        v_actor.actor_kode, v_actor.actor_kode
    ) RETURNING * INTO v_new;

    INSERT INTO public.izin_tentor_riwayat(
        refno, aksi, changed_by, data_lama, data_baru
    ) VALUES (v_refno, 'CREATE', v_actor.actor_kode, NULL, pg_catalog.to_jsonb(v_new));
    RETURN v_refno;
END;
$function$;

-------------------------------------------------------------------------------
-- 6. Edit izin milik pengaju saja. Refno tidak pernah menjadi input yang dapat
--    diubah. Setelah dipakai, tanggal/kelompok/pengganti dikunci agar relasi KBM
--    tetap valid; jam_mulai tetap informasi dan tidak dibandingkan dengan KBM.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.izin_tentor_update(
    p_refno varchar,
    p_tanggal date,
    p_jam_mulai time,
    p_kelompok_belajar_kode varchar,
    p_tentor_pengganti_kode varchar,
    p_alasan text
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor record;
    v_old public.izin_tentor%ROWTYPE;
    v_new public.izin_tentor%ROWTYPE;
    v_used boolean;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();
    IF v_actor.actor_level <> 2 OR v_actor.actor_tentor_kode IS NULL THEN
        RAISE EXCEPTION 'Izin hanya dapat diedit oleh tentor pengaju.' USING ERRCODE='42501';
    END IF;
    SELECT * INTO v_old FROM public.izin_tentor i
    WHERE i.refno = p_refno FOR UPDATE;
    IF NOT FOUND OR v_old.tentor_pengaju_kode <> v_actor.actor_tentor_kode THEN
        RAISE EXCEPTION 'Izin tidak ditemukan atau bukan milik Anda.' USING ERRCODE='42501';
    END IF;
    IF p_tanggal IS NULL OR p_jam_mulai IS NULL
       OR p_kelompok_belajar_kode IS NULL
       OR nullif(btrim(p_alasan), '') IS NULL THEN
        RAISE EXCEPTION 'Tanggal, jam mulai, kelompok, dan alasan wajib diisi.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.kelompok_belajar kb
                   WHERE kb.kode = p_kelompok_belajar_kode AND kb.aktif IS TRUE) THEN
        RAISE EXCEPTION 'Kelompok belajar tidak ditemukan.';
    END IF;
    IF p_tentor_pengganti_kode IS NOT NULL
       AND NOT public.izin_tentor_is_active(p_tentor_pengganti_kode) THEN
        RAISE EXCEPTION 'Tentor pengganti tidak aktif atau tidak ditemukan.';
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.kbm k WHERE k.izin_refno = p_refno)
      INTO v_used;
    IF v_used AND (
        p_tanggal IS DISTINCT FROM v_old.tanggal OR
        p_kelompok_belajar_kode IS DISTINCT FROM v_old.kelompok_belajar_kode OR
        p_tentor_pengganti_kode IS DISTINCT FROM v_old.tentor_pengganti_kode
    ) THEN
        RAISE EXCEPTION 'Izin sudah dipakai KBM; tanggal, kelompok, dan tentor pengganti tidak dapat diubah.';
    END IF;

    UPDATE public.izin_tentor SET
        tanggal = p_tanggal,
        jam_mulai = p_jam_mulai,
        kelompok_belajar_kode = p_kelompok_belajar_kode,
        tentor_pengganti_kode = p_tentor_pengganti_kode,
        alasan = btrim(p_alasan),
        updated_at = pg_catalog.clock_timestamp(),
        updated_by = v_actor.actor_kode
    WHERE refno = p_refno
    RETURNING * INTO v_new;

    INSERT INTO public.izin_tentor_riwayat(
        refno, aksi, changed_by, data_lama, data_baru
    ) VALUES (
        p_refno, 'UPDATE', v_actor.actor_kode,
        pg_catalog.to_jsonb(v_old), pg_catalog.to_jsonb(v_new)
    );
END;
$function$;

-------------------------------------------------------------------------------
-- 7. List izin dan riwayat: level 2 dibatasi miliknya sendiri; level 3/4 semua.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.izin_tentor_list(p_refno varchar DEFAULT NULL)
RETURNS TABLE (
    refno varchar, tanggal date, jam_mulai time,
    kelompok_belajar_kode varchar, kelompok_belajar_nama text,
    tentor_pengaju_kode varchar, tentor_pengaju_nama text,
    tentor_pengganti_kode varchar, tentor_pengganti_nama text,
    alasan text, created_at timestamptz, created_by varchar,
    updated_at timestamptz, updated_by varchar
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_actor record;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();
    IF v_actor.actor_level NOT IN (2, 3, 4) THEN
        RAISE EXCEPTION 'Tidak memiliki akses daftar izin.' USING ERRCODE='42501';
    END IF;
    RETURN QUERY
    SELECT i.refno, i.tanggal, i.jam_mulai,
           i.kelompok_belajar_kode, kb.nama::text,
           i.tentor_pengaju_kode, mp.nama::text,
           i.tentor_pengganti_kode, mg.nama::text,
           i.alasan, i.created_at, i.created_by, i.updated_at, i.updated_by
    FROM public.izin_tentor i
    JOIN public.kelompok_belajar kb ON kb.kode = i.kelompok_belajar_kode
    JOIN public.master_tentor mp ON mp.kode = i.tentor_pengaju_kode
    LEFT JOIN public.master_tentor mg ON mg.kode = i.tentor_pengganti_kode
    WHERE (p_refno IS NULL OR i.refno = p_refno)
      AND (v_actor.actor_level IN (3,4)
           OR i.tentor_pengaju_kode = v_actor.actor_tentor_kode)
    ORDER BY i.tanggal DESC, i.refno DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.izin_tentor_history(p_refno varchar)
RETURNS TABLE (
    id bigint, refno varchar, aksi text, changed_at timestamptz,
    changed_by varchar, data_lama jsonb, data_baru jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_actor record;
BEGIN
    SELECT * INTO v_actor FROM public.kbm_actor();
    IF v_actor.actor_level NOT IN (2,3,4) THEN
        RAISE EXCEPTION 'Tidak memiliki akses riwayat izin.' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.izin_tentor i
        WHERE i.refno = p_refno
          AND (v_actor.actor_level IN (3,4)
               OR i.tentor_pengaju_kode = v_actor.actor_tentor_kode)
    ) THEN
        RAISE EXCEPTION 'Izin tidak ditemukan atau bukan milik Anda.' USING ERRCODE='42501';
    END IF;
    RETURN QUERY
    SELECT h.id, h.refno, h.aksi, h.changed_at, h.changed_by, h.data_lama, h.data_baru
    FROM public.izin_tentor_riwayat h
    WHERE h.refno = p_refno
    ORDER BY h.changed_at, h.id;
END;
$function$;

-------------------------------------------------------------------------------
-- 8. DB-level invariant. Jam mulai izin sengaja tidak dibandingkan.
--    Refno tidak dapat dilepas/ditukar setelah terpasang pada KBM.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_validate_izin_refno()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_izin public.izin_tentor%ROWTYPE;
    v_actor record;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.izin_refno IS NOT NULL THEN
            RAISE EXCEPTION 'KBM yang memakai izin tidak dapat dihapus; batalkan KBM agar riwayat pemakaian refno tetap utuh.';
        END IF;
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.izin_refno IS NOT NULL
       AND NEW.izin_refno IS DISTINCT FROM OLD.izin_refno THEN
        RAISE EXCEPTION 'Relasi izin KBM tidak dapat dilepas atau diganti.';
    END IF;
    -- Protect tentor_kode even when a legacy KBM RPC receives a forged parameter.
    -- A trusted database maintenance session without an Auth UID can still repair
    -- records, while authenticated application writes are always identity checked.
    IF auth.uid() IS NOT NULL THEN
        SELECT * INTO v_actor FROM public.kbm_actor();
        IF v_actor.actor_level = 2
           AND NEW.tentor_kode IS DISTINCT FROM v_actor.actor_tentor_kode THEN
            RAISE EXCEPTION 'Tentor level 2 hanya dapat menyimpan KBM atas nama akun sendiri.'
                USING ERRCODE='42501';
        ELSIF v_actor.actor_level NOT IN (2,3,4) THEN
            RAISE EXCEPTION 'Level akun tidak memiliki akses KBM.' USING ERRCODE='42501';
        END IF;
    END IF;

    IF NEW.izin_refno IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT * INTO v_izin FROM public.izin_tentor i
    WHERE i.refno = NEW.izin_refno FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referensi izin tidak ditemukan.';
    END IF;
    IF v_izin.tentor_pengganti_kode IS NULL THEN
        RAISE EXCEPTION 'Izin belum menetapkan tentor pengganti dan tidak dapat dipakai KBM.';
    END IF;
    IF v_izin.tanggal IS DISTINCT FROM NEW.tanggal
       OR v_izin.kelompok_belajar_kode IS DISTINCT FROM NEW.kelompok_belajar_kode
       OR v_izin.tentor_pengganti_kode IS DISTINCT FROM NEW.tentor_kode THEN
        RAISE EXCEPTION 'Tanggal, kelompok, atau tentor KBM tidak cocok dengan referensi izin.';
    END IF;
    IF (TG_OP = 'INSERT' OR OLD.izin_refno IS NULL)
       AND NOT public.izin_tentor_is_active(NEW.tentor_kode) THEN
        RAISE EXCEPTION 'Tentor aktual pada KBM harus merupakan tentor aktif.';
    END IF;


    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.kbm_validate_izin_refno() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_kbm_validate_izin_refno ON public.kbm;
CREATE TRIGGER trg_kbm_validate_izin_refno
BEFORE INSERT OR UPDATE OF izin_refno, tanggal, kelompok_belajar_kode, tentor_kode OR DELETE
ON public.kbm
FOR EACH ROW EXECUTE FUNCTION public.kbm_validate_izin_refno();

-------------------------------------------------------------------------------
-- 9. Wrapper KBM berizin. RPC inti lama tetap menjadi sumber validasi dan
--    identitas tentor; refno dihubungkan dalam transaksi yang sama. Trigger +
--    unique index mengunci kecocokan dan mencegah penggunaan kedua.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_create_with_izin(
    p_tanggal date, p_jenis_kode varchar, p_kelompok_kode varchar,
    p_tentor_kode varchar, p_jam_mulai time, p_jam_selesai time,
    p_jam_kosong boolean, p_materi text, p_catatan text,
    p_izin_refno varchar
) RETURNS varchar
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_kode varchar;
BEGIN
    v_kode := public.kbm_create(
        p_tanggal, p_jenis_kode, p_kelompok_kode, p_tentor_kode,
        p_jam_mulai, p_jam_selesai, p_jam_kosong, p_materi, p_catatan);
    IF p_izin_refno IS NOT NULL THEN
        UPDATE public.kbm SET izin_refno = p_izin_refno WHERE kode = v_kode;
    END IF;
    RETURN v_kode;
END;
$function$;

CREATE OR REPLACE FUNCTION public.kbm_update_with_izin(
    p_kode varchar,
    p_kelompok_kode varchar,
    p_tentor_kode varchar,
    p_jam_mulai time,
    p_jam_selesai time,
    p_jam_kosong boolean,
    p_materi text,
    p_catatan text,
    p_izin_refno varchar
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    -- Existing deployed kbm_update signature has exactly these 8 arguments.
    -- Tanggal and jenis bimbingan are immutable in that RPC and stay untouched.
    PERFORM public.kbm_update(
        p_kode, p_kelompok_kode, p_tentor_kode, p_jam_mulai,
        p_jam_selesai, p_jam_kosong, p_materi, p_catatan);
    UPDATE public.kbm SET izin_refno = p_izin_refno WHERE kode = p_kode;
END;
$function$;

-------------------------------------------------------------------------------
-- 10. Rekap existing: same JSON keys and own-tentor scope, with additive keys
--     for label and applicant/actual teacher. No role/scope change here.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rekap_bimbingan(
    p_tanggal_awal date, p_tanggal_akhir date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_actor public.staff%ROWTYPE;
    v_match_count integer;
    v_tentor public.master_tentor.kode%TYPE;
    v_items jsonb;
BEGIN
    IF auth.uid() IS NULL OR v_email = '' THEN
        RAISE EXCEPTION 'Sesi login tidak sah.' USING ERRCODE='42501';
    END IF;
    SELECT count(*) INTO v_match_count FROM public.staff s WHERE lower(s.email)=v_email;
    IF v_match_count <> 1 THEN
        RAISE EXCEPTION 'Profil staff tidak ditemukan atau email login tidak unik.' USING ERRCODE='42501';
    END IF;
    SELECT s.* INTO v_actor FROM public.staff s WHERE lower(s.email)=v_email;
    IF NOT FOUND OR coalesce(v_actor.level,0) NOT IN (1,2,3,4) THEN
        RAISE EXCEPTION 'Profil staff tidak ditemukan atau tidak memiliki akses.' USING ERRCODE='42501';
    END IF;
    SELECT count(*) INTO v_match_count FROM public.master_tentor mt
    WHERE mt.staff_kode=v_actor.kode;
    IF v_match_count <> 1 THEN
        RAISE EXCEPTION 'Akun login belum terhubung secara unik ke data tentor.' USING ERRCODE='42501';
    END IF;
    SELECT mt.kode INTO v_tentor FROM public.master_tentor mt
    WHERE mt.staff_kode=v_actor.kode;
    IF p_tanggal_awal IS NULL OR p_tanggal_akhir IS NULL
       OR p_tanggal_awal > p_tanggal_akhir THEN
        RAISE EXCEPTION 'Rentang tanggal tidak valid.' USING ERRCODE='22007';
    END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'kode',k.kode,'tanggal',k.tanggal,'jam_mulai',k.jam_mulai,
        'jam_selesai',k.jam_selesai,
        'kelompok_belajar_kode',k.kelompok_belajar_kode,
        'kelompok_belajar',kb.nama,'kelompok_tingkat',kb.tingkat,
        'kelompok_catatan',kb.catatan,
        'jenis_bimbingan_kode',kb.jenis_bimbingan_kode,
        'jenis_bimbingan',mjb.nama,
        'tentor_kode',k.tentor_kode,'tentor',mt.nama,
        'izin_refno',i.refno,
        'tipe_kbm',CASE WHEN i.refno IS NULL THEN 'KBM Reguler' ELSE 'KBM Pengganti' END,
        'tentor_pengaju_kode',i.tentor_pengaju_kode,
        'tentor_pengaju',mp.nama,
        'tentor_aktual_kode',k.tentor_kode,
        'tentor_aktual',mt.nama,
        'jam_kosong',k.jam_kosong,'materi',k.materi,'catatan',k.catatan,
        'batal',k.batal,'created_at',k.created_at,'created_by',k.created_by,
        'updated_at',k.updated_at,'updated_by',k.updated_by
    ) ORDER BY k.tanggal ASC,k.jam_mulai ASC,k.kode ASC),'[]'::jsonb)
    INTO v_items
    FROM public.kbm k
    LEFT JOIN public.kelompok_belajar kb ON kb.kode=k.kelompok_belajar_kode
    LEFT JOIN public.master_jenis_bimbingan mjb ON mjb.kode=kb.jenis_bimbingan_kode
    LEFT JOIN public.master_tentor mt ON mt.kode=k.tentor_kode
    LEFT JOIN public.izin_tentor i ON i.refno=k.izin_refno
    LEFT JOIN public.master_tentor mp ON mp.kode=i.tentor_pengaju_kode
    WHERE k.tentor_kode=v_tentor
      AND k.tanggal BETWEEN p_tanggal_awal AND p_tanggal_akhir;
    RETURN jsonb_build_object('items',v_items);
END;
$function$;

-------------------------------------------------------------------------------
-- 11. Compatible adapter for the fee RPC the current frontend actually calls.
-- The existing calculation function is renamed inside this transaction and
-- wrapped under its original name. Existing JSON keys/totals stay unchanged;
-- detail_kbm gains substitute metadata by joining the returned KBM codes.
-- No fee formula or fee predicate is changed by this adapter.
DO $migration$
BEGIN
    IF to_regprocedure('public.laporan_fee_tentor_saya(date,date)') IS NULL THEN
        RAISE EXCEPTION 'Expected active RPC laporan_fee_tentor_saya(date,date) is missing; stop and audit live RPCs.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_proc p
        WHERE p.oid = to_regprocedure('public.laporan_fee_tentor_saya(date,date)')
          AND p.prosecdef IS TRUE
          AND coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path="']::text[]
    ) THEN
        RAISE EXCEPTION 'laporan_fee_tentor_saya must be SECURITY DEFINER with empty search_path.';
    END IF;
    IF to_regprocedure('public.laporan_fee_tentor_saya_base(date,date)') IS NOT NULL THEN
        RAISE EXCEPTION 'laporan_fee_tentor_saya_base(date,date) already exists; review before migration.';
    END IF;
    ALTER FUNCTION public.laporan_fee_tentor_saya(date,date)
        RENAME TO laporan_fee_tentor_saya_base;
END;
$migration$;
REVOKE ALL ON FUNCTION public.laporan_fee_tentor_saya_base(date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.laporan_fee_tentor_saya_base(date,date) TO CURRENT_USER;

CREATE OR REPLACE FUNCTION public.laporan_fee_tentor_saya(
    p_tanggal_awal date, p_tanggal_akhir date
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_result jsonb;
    v_detail jsonb;
BEGIN
    v_result := public.laporan_fee_tentor_saya_base(p_tanggal_awal,p_tanggal_akhir);
    IF jsonb_typeof(v_result) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_result->'detail_kbm') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Format laporan_fee_tentor_saya_base tidak kompatibel: detail_kbm harus array JSON.';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_result->'detail_kbm') AS elements(item)
        WHERE jsonb_typeof(elements.item) IS DISTINCT FROM 'object'
           OR nullif(elements.item->>'kode','') IS NULL
    ) THEN
        RAISE EXCEPTION 'Format laporan_fee_tentor_saya_base tidak kompatibel: setiap detail_kbm harus memiliki kode.';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_result->'detail_kbm') AS elements(item)
        WHERE NOT EXISTS (
            SELECT 1 FROM public.kbm k
            WHERE k.kode::text = elements.item->>'kode'
        )
    ) THEN
        RAISE EXCEPTION 'Format laporan_fee_tentor_saya_base tidak kompatibel: kode detail_kbm tidak ditemukan di KBM.';
    END IF;
    SELECT coalesce(jsonb_agg(
        item || jsonb_build_object(
            'izin_refno',k.izin_refno,
            'tipe_kbm',CASE WHEN k.izin_refno IS NULL THEN 'KBM Reguler' ELSE 'KBM Pengganti' END,
            'tentor_pengaju_kode',i.tentor_pengaju_kode,
            'tentor_pengaju',mp.nama,
            'tentor_aktual_kode',k.tentor_kode,
            'tentor_aktual',ma.nama
        ) ORDER BY item->>'tanggal',item->>'kode'
    ),'[]'::jsonb)
    INTO v_detail
    FROM jsonb_array_elements(coalesce(v_result->'detail_kbm','[]'::jsonb)) AS elements(item)
    LEFT JOIN public.kbm k ON k.kode::text=item->>'kode'
    LEFT JOIN public.izin_tentor i ON i.refno=k.izin_refno
    LEFT JOIN public.master_tentor mp ON mp.kode=i.tentor_pengaju_kode
    LEFT JOIN public.master_tentor ma ON ma.kode=k.tentor_kode;
    RETURN jsonb_set(v_result,'{detail_kbm}',v_detail,true);
END;
$function$;
-- 12. Optional estimasi_fee_tentor RPC; current frontend does not call it.
--     Additive JSON fields only. KBM fee continues to use k.tentor_kode (the
--     actual teacher) and the existing get_fee arguments. Bonus rows keep the
--     same shape with NULL additive fields.
-------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.estimasi_fee_tentor(
    p_tanggal_awal date, p_tanggal_akhir date
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_email text := lower(coalesce(auth.jwt() ->> 'email',''));
    v_actor public.staff%ROWTYPE;
    v_tentor public.master_tentor%ROWTYPE;
    v_match_count integer;
    v_items jsonb;
    v_total numeric;
BEGIN
    IF auth.uid() IS NULL OR v_email='' THEN
        RAISE EXCEPTION 'Sesi login tidak sah.' USING ERRCODE='42501';
    END IF;
    SELECT count(*) INTO v_match_count FROM public.staff s WHERE lower(s.email)=v_email;
    IF v_match_count <> 1 THEN
        RAISE EXCEPTION 'Profil staff tidak ditemukan atau email login tidak unik.' USING ERRCODE='42501';
    END IF;
    SELECT s.* INTO v_actor FROM public.staff s WHERE lower(s.email)=v_email;
    IF NOT FOUND OR coalesce(v_actor.level,0) NOT IN (1,2) THEN
        RAISE EXCEPTION 'Akun ini tidak memiliki akses estimasi fee tentor.' USING ERRCODE='42501';
    END IF;
    SELECT count(*) INTO v_match_count FROM public.master_tentor mt
    WHERE mt.staff_kode=v_actor.kode;
    IF v_match_count <> 1 THEN
        RAISE EXCEPTION 'Akun login belum terhubung secara unik ke data tentor.' USING ERRCODE='42501';
    END IF;
    SELECT mt.* INTO v_tentor FROM public.master_tentor mt
    WHERE mt.staff_kode=v_actor.kode;
    IF p_tanggal_awal IS NULL OR p_tanggal_akhir IS NULL
       OR p_tanggal_awal > p_tanggal_akhir THEN
        RAISE EXCEPTION 'Rentang tanggal tidak valid.' USING ERRCODE='22007';
    END IF;

    WITH source_rows AS (
        SELECT k.tanggal, k.kode::varchar AS kode, 'KBM'::text AS tipe_data,
            CASE WHEN k.izin_refno IS NULL THEN 'KBM Reguler' ELSE 'KBM Pengganti' END::text AS tipe_kbm,
            k.izin_refno::varchar AS izin_refno,
            i.tentor_pengaju_kode::varchar AS tentor_pengaju_kode,
            mp.nama::text AS tentor_pengaju,
            k.tentor_kode::varchar AS tentor_aktual_kode,
            ma.nama::text AS tentor_aktual,
            mjb.nama::text AS jenis_bimbingan, kb.nama::text AS kelompok_belajar,
            kb.kode::varchar AS kelompok_belajar_kode,
            CASE WHEN k.jam_kosong THEN 'Jam Kosong'
                 ELSE pg_catalog.to_char(k.jam_mulai,'HH24:MI') || ' - ' ||
                      pg_catalog.to_char(k.jam_selesai,'HH24:MI') END::text AS waktu_bimbingan,
            k.materi::text AS materi, k.catatan::text AS catatan,
            NULL::varchar AS kbm_kode,
            public.get_fee(1,kb.jenis_bimbingan_kode,v_tentor.grade_fee)::numeric AS estimasi_fee
        FROM public.kbm k
        INNER JOIN public.kelompok_belajar kb ON kb.kode=k.kelompok_belajar_kode
        INNER JOIN public.master_jenis_bimbingan mjb ON mjb.kode=kb.jenis_bimbingan_kode
        LEFT JOIN public.izin_tentor i ON i.refno=k.izin_refno
        LEFT JOIN public.master_tentor mp ON mp.kode=i.tentor_pengaju_kode
        LEFT JOIN public.master_tentor ma ON ma.kode=k.tentor_kode
        WHERE k.tentor_kode=v_tentor.kode AND k.batal=false
          AND k.tanggal BETWEEN p_tanggal_awal AND p_tanggal_akhir
        UNION ALL
        SELECT tb.tanggal,tb.kode::varchar,'BONUS'::text,
            'BONUS'::text,NULL::varchar,NULL::varchar,NULL::text,
            NULL::varchar,NULL::text,NULL::text,NULL::text,NULL::varchar,
            NULL::text,NULL::text,tb.catatan::text,tb.kbm_kode::varchar,tb.nominal::numeric
        FROM public.tentor_bonus tb
        WHERE tb.tentor_kode=v_tentor.kode AND tb.batal=false
          AND tb.tanggal BETWEEN p_tanggal_awal AND p_tanggal_akhir
    )
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.tanggal ASC,x.kode ASC),'[]'::jsonb),
           coalesce(sum(x.estimasi_fee),0)
    INTO v_items,v_total FROM source_rows x;
    RETURN jsonb_build_object('items',v_items,'total_estimasi_fee',v_total);
END;
$function$;

-------------------------------------------------------------------------------
-- 13. Execute ACL. No table DML grants; all writes occur through RPCs.
-------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.izin_tentor_create(date,time,varchar,varchar,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.izin_tentor_update(varchar,date,time,varchar,varchar,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.izin_tentor_list(varchar) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.izin_tentor_history(varchar) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kbm_create_with_izin(date,varchar,varchar,varchar,time,time,boolean,text,text,varchar) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kbm_update_with_izin(varchar,varchar,varchar,time,time,boolean,text,text,varchar) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.laporan_fee_tentor_saya(date,date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rekap_bimbingan(date,date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.estimasi_fee_tentor(date,date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.izin_tentor_create(date,time,varchar,varchar,text) FROM authenticated;
REVOKE ALL ON FUNCTION public.izin_tentor_update(varchar,date,time,varchar,varchar,text) FROM authenticated;
REVOKE ALL ON FUNCTION public.izin_tentor_list(varchar) FROM authenticated;
REVOKE ALL ON FUNCTION public.izin_tentor_history(varchar) FROM authenticated;
REVOKE ALL ON FUNCTION public.kbm_create_with_izin(date,varchar,varchar,varchar,time,time,boolean,text,text,varchar) FROM authenticated;
REVOKE ALL ON FUNCTION public.kbm_update_with_izin(varchar,varchar,varchar,time,time,boolean,text,text,varchar) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.izin_tentor_create(date,time,varchar,varchar,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.izin_tentor_update(varchar,date,time,varchar,varchar,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.izin_tentor_list(varchar) TO authenticated;
GRANT EXECUTE ON FUNCTION public.izin_tentor_history(varchar) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_create_with_izin(date,varchar,varchar,varchar,time,time,boolean,text,text,varchar) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_update_with_izin(varchar,varchar,varchar,time,time,boolean,text,text,varchar) TO authenticated;
GRANT EXECUTE ON FUNCTION public.laporan_fee_tentor_saya(date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rekap_bimbingan(date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.estimasi_fee_tentor(date,date) TO authenticated;
REVOKE ALL ON FUNCTION public.izin_tentor_is_active(varchar) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kbm_validate_izin_refno() FROM PUBLIC, anon, authenticated;

COMMIT;

-- READ-ONLY POST-CHECKS, run after a separately approved deployment:
-- SELECT count(*) FROM public.izin_tentor;
-- SELECT refno, tanggal, tentor_pengaju_kode, tentor_pengganti_kode
-- FROM public.izin_tentor ORDER BY created_at DESC LIMIT 20;
-- SELECT k.kode,k.izin_refno,k.tanggal,k.kelompok_belajar_kode,k.tentor_kode
-- FROM public.kbm k WHERE k.izin_refno IS NOT NULL;
-- SELECT p.proname,pg_get_function_identity_arguments(p.oid),p.proacl
-- FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
-- WHERE n.nspname='public' AND p.proname IN
-- ('izin_tentor_create','izin_tentor_update','izin_tentor_list','izin_tentor_history',
--  'kbm_create_with_izin','kbm_update_with_izin','rekap_bimbingan','estimasi_fee_tentor');