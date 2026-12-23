-- DRAF UNTUK DITINJAU. JANGAN JALANKAN SEBELUM ROLE staff.level, RLS, dan
-- kecocokan email Supabase Auth dengan staff.email dipastikan.
-- Asumsi sementara mengikuti web: staff.level = 3/4 memiliki hak admin; level 1/2 tentor.
-- Akun tentor dipetakan melalui master_tentor.staff_kode; kbm.tentor_kode menyimpan master_tentor.kode.
-- Tidak mengubah tabel existing. Semua operasi perubahan KBM lewat RPC.

-- Pra-pemeriksaan wajib: selesaikan duplikasi jadwal sebelum membuat index.
-- SELECT tanggal, kelompok_belajar_kode, jam_mulai, count(*)
-- FROM public.kbm
-- WHERE coalesce(jam_kosong,false)=false AND coalesce(batal,false)=false
-- GROUP BY tanggal, kelompok_belajar_kode, jam_mulai HAVING count(*) > 1;
-- Periksa juga pola kode existing sebelum mengaktifkan counter.

CREATE TABLE IF NOT EXISTS public.kbm_code_counter (
    jenis_kode varchar(20) NOT NULL,
    periode char(4) NOT NULL,
    nilai_terakhir bigint NOT NULL DEFAULT 0 CHECK (nilai_terakhir >= 0),
    PRIMARY KEY (jenis_kode, periode)
);

-- Counter hanya boleh disentuh melalui fungsi SECURITY DEFINER.
REVOKE ALL ON TABLE public.kbm_code_counter FROM PUBLIC, anon, authenticated;

-- Partial unique index: jam kosong dan record batal tidak memblokir jadwal.
CREATE UNIQUE INDEX IF NOT EXISTS ux_kbm_jadwal_aktif
    ON public.kbm (tanggal, kelompok_belajar_kode, jam_mulai)
    WHERE coalesce(jam_kosong, false) = false AND coalesce(batal, false) = false;

CREATE OR REPLACE FUNCTION public.kbm_actor()
RETURNS TABLE(actor_kode varchar, is_admin boolean, actor_level smallint)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    claim_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
    staff_match_count integer;
BEGIN
    IF auth.uid() IS NULL OR claim_email = '' THEN
        RAISE EXCEPTION 'Sesi login tidak sah.' USING ERRCODE = '42501';
    END IF;
    SELECT count(*) INTO staff_match_count
      FROM public.staff s
     WHERE lower(s.email) = claim_email;
    IF staff_match_count = 0 THEN
        RAISE EXCEPTION 'Email sesi login tidak cocok dengan staff.email.' USING ERRCODE = '42501';
    ELSIF staff_match_count > 1 THEN
        RAISE EXCEPTION 'Email sesi login cocok dengan lebih dari satu baris staff.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.staff s
         WHERE lower(s.email) = claim_email
           AND nullif(btrim(s.kode), '') IS NULL
    ) THEN
        RAISE EXCEPTION 'Kode staff untuk email sesi login kosong.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT s.kode, (s.level IN (3, 4)), s.level
      FROM public.staff s
     WHERE lower(s.email) = claim_email
       AND coalesce(s.level, 0) IN (1, 2, 3, 4)
     ;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profil tentor/admin tidak ditemukan atau level tidak berhak.' USING ERRCODE = '42501';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.kbm_actor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kbm_actor() TO authenticated;

CREATE OR REPLACE FUNCTION public.kbm_next_code(p_jenis_kode varchar, p_tanggal date)
RETURNS varchar
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    actor record;
    v_period char(4) := to_char(p_tanggal, 'YYMM');
    v_next bigint;
BEGIN
    SELECT * INTO actor FROM public.kbm_actor();
    IF NOT EXISTS (SELECT 1 FROM public.master_jenis_bimbingan j WHERE j.kode=p_jenis_kode AND j.aktif=true) THEN
        RAISE EXCEPTION 'Jenis bimbingan tidak aktif atau tidak ditemukan.';
    END IF;
    INSERT INTO public.kbm_code_counter(jenis_kode, periode, nilai_terakhir)
    VALUES (p_jenis_kode, v_period, 1)
    ON CONFLICT (jenis_kode, periode) DO UPDATE
       SET nilai_terakhir = public.kbm_code_counter.nilai_terakhir + 1
    RETURNING nilai_terakhir INTO v_next;
    IF v_next > 999999 THEN RAISE EXCEPTION 'Nomor KBM bulan ini telah mencapai batas.'; END IF;
    RETURN 'BMBL/' || p_jenis_kode || '/' || v_period || '/' || lpad(v_next::text, 6, '0');
END;
$$;
REVOKE ALL ON FUNCTION public.kbm_next_code(varchar,date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.kbm_create(
    p_tanggal date, p_jenis_kode varchar, p_kelompok_kode varchar,
    p_tentor_kode varchar, p_jam_mulai time, p_jam_selesai time,
    p_jam_kosong boolean, p_materi text, p_catatan text
) RETURNS varchar
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor record; v_tentor varchar; v_code varchar; v_tentor_count integer; v_today date;
BEGIN
    SELECT * INTO actor FROM public.kbm_actor();
    IF p_tanggal IS NULL OR p_jam_mulai IS NULL THEN RAISE EXCEPTION 'Tanggal dan jam mulai wajib diisi.'; END IF;
    v_today := (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
    IF (actor.actor_level IN (2, 3) AND p_tanggal < v_today - 2) OR p_tanggal > v_today THEN
        RAISE EXCEPTION 'Tanggal KBM melewati batas tanggal yang diizinkan untuk level akun.' USING ERRCODE='22007';
    END IF;
    IF NOT coalesce(actor.is_admin,false) THEN
        SELECT count(*) INTO v_tentor_count
          FROM public.master_tentor mt
         WHERE mt.staff_kode::text=actor.actor_kode::text;
        IF v_tentor_count = 0 THEN
            RAISE EXCEPTION 'Pemetaan tentor tidak ditemukan: master_tentor.staff_kode tidak cocok dengan staff.kode akun login.' USING ERRCODE='42501';
        ELSIF v_tentor_count > 1 THEN
            RAISE EXCEPTION 'Pemetaan tentor tidak unik: lebih dari satu master_tentor.staff_kode cocok dengan staff.kode akun login.' USING ERRCODE='42501';
        END IF;
        SELECT mt.kode INTO v_tentor
          FROM public.master_tentor mt
         WHERE mt.staff_kode::text=actor.actor_kode::text;
    ELSE
        v_tentor := p_tentor_kode;
    END IF;
    IF v_tentor IS NULL OR NOT EXISTS (
        SELECT 1
          FROM public.master_tentor mt
          JOIN public.staff t ON t.kode::text=mt.staff_kode::text
         WHERE mt.kode=v_tentor AND t.level IN (1,2)
    ) THEN
        RAISE EXCEPTION 'Tentor tidak ditemukan.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.master_jenis_bimbingan j WHERE j.kode=p_jenis_kode AND j.aktif=true) THEN
        RAISE EXCEPTION 'Jenis bimbingan tidak aktif atau tidak ditemukan.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.kelompok_belajar g WHERE g.kode=p_kelompok_kode AND g.aktif=true AND g.jenis_bimbingan_kode=p_jenis_kode) THEN
        RAISE EXCEPTION 'Kelompok tidak aktif atau jenisnya tidak sesuai.';
    END IF;
    IF NOT coalesce(p_jam_kosong,false) AND (p_jam_selesai IS NULL OR p_jam_selesai <= p_jam_mulai OR nullif(btrim(p_materi),'') IS NULL) THEN
        RAISE EXCEPTION 'KBM biasa memerlukan jam selesai setelah jam mulai dan materi.';
    END IF;
    v_code := public.kbm_next_code(p_jenis_kode,p_tanggal);
    INSERT INTO public.kbm(kode,tanggal,jam_mulai,jam_selesai,kelompok_belajar_kode,tentor_kode,jam_kosong,materi,catatan,batal,created_at,created_by,updated_at,updated_by)
    VALUES(v_code,p_tanggal,p_jam_mulai,CASE WHEN p_jam_kosong THEN NULL ELSE p_jam_selesai END,p_kelompok_kode,v_tentor,coalesce(p_jam_kosong,false),nullif(btrim(p_materi),''),nullif(btrim(p_catatan),''),false,now(),actor.actor_kode,now(),actor.actor_kode);
    RETURN v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.kbm_update(
    p_kode varchar, p_tanggal date, p_jenis_kode varchar, p_kelompok_kode varchar,
    p_tentor_kode varchar, p_jam_mulai time, p_jam_selesai time,
    p_jam_kosong boolean, p_materi text, p_catatan text
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor record; old_row public.kbm%ROWTYPE; v_tentor varchar; v_tentor_count integer; v_today date;
BEGIN
    SELECT * INTO actor FROM public.kbm_actor();
    SELECT * INTO old_row FROM public.kbm WHERE kode=p_kode FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'KBM tidak ditemukan.'; END IF;
    v_today := (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
    IF (actor.actor_level IN (2, 3) AND p_tanggal < v_today - 2) OR p_tanggal > v_today THEN
        RAISE EXCEPTION 'Tanggal KBM melewati batas tanggal yang diizinkan untuk level akun.' USING ERRCODE='22007';
    END IF;
    IF NOT coalesce(actor.is_admin,false) AND (
        NOT EXISTS (
            SELECT 1 FROM public.master_tentor mt
             WHERE mt.kode::text=old_row.tentor_kode::text
               AND mt.staff_kode::text=actor.actor_kode::text
        )
        OR (old_row.created_at AT TIME ZONE 'Asia/Jakarta')::date
           <> (now() AT TIME ZONE 'Asia/Jakarta')::date
    ) THEN
        RAISE EXCEPTION 'Tentor hanya dapat mengubah KBM miliknya pada hari input.' USING ERRCODE='42501';
    END IF;
    IF old_row.batal THEN RAISE EXCEPTION 'KBM yang sudah batal tidak dapat diedit.'; END IF;
    IF coalesce(actor.is_admin,false) THEN
        v_tentor := p_tentor_kode;
    ELSE
        SELECT count(*) INTO v_tentor_count
          FROM public.master_tentor mt
         WHERE mt.staff_kode::text=actor.actor_kode::text;
        IF v_tentor_count = 0 THEN
            RAISE EXCEPTION 'Pemetaan tentor tidak ditemukan: master_tentor.staff_kode tidak cocok dengan staff.kode akun login.' USING ERRCODE='42501';
        ELSIF v_tentor_count > 1 THEN
            RAISE EXCEPTION 'Pemetaan tentor tidak unik: lebih dari satu master_tentor.staff_kode cocok dengan staff.kode akun login.' USING ERRCODE='42501';
        END IF;
        SELECT mt.kode INTO v_tentor
          FROM public.master_tentor mt
         WHERE mt.staff_kode::text=actor.actor_kode::text;
    END IF;
    IF p_tanggal IS NULL OR p_jam_mulai IS NULL OR NOT EXISTS (
        SELECT 1
          FROM public.master_tentor mt
          JOIN public.staff t ON t.kode::text=mt.staff_kode::text
         WHERE mt.kode=v_tentor AND t.level IN (1,2)
    ) THEN RAISE EXCEPTION 'Tanggal, jam mulai, dan tentor wajib valid.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.master_jenis_bimbingan j WHERE j.kode=p_jenis_kode AND j.aktif=true) OR NOT EXISTS (SELECT 1 FROM public.kelompok_belajar g WHERE g.kode=p_kelompok_kode AND g.aktif=true AND g.jenis_bimbingan_kode=p_jenis_kode) THEN RAISE EXCEPTION 'Jenis atau kelompok tidak aktif/tidak sesuai.'; END IF;
    IF NOT coalesce(p_jam_kosong,false) AND (p_jam_selesai IS NULL OR p_jam_selesai<=p_jam_mulai OR nullif(btrim(p_materi),'') IS NULL) THEN RAISE EXCEPTION 'KBM biasa memerlukan jam selesai dan materi yang valid.'; END IF;
    UPDATE public.kbm SET tanggal=p_tanggal,jam_mulai=p_jam_mulai,jam_selesai=CASE WHEN p_jam_kosong THEN NULL ELSE p_jam_selesai END,kelompok_belajar_kode=p_kelompok_kode,tentor_kode=v_tentor,jam_kosong=coalesce(p_jam_kosong,false),materi=nullif(btrim(p_materi),''),catatan=nullif(btrim(p_catatan),''),updated_at=now(),updated_by=actor.actor_kode WHERE kode=p_kode;
END;
$$;

CREATE OR REPLACE FUNCTION public.kbm_cancel(p_kode varchar)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE actor record; old_row public.kbm%ROWTYPE;
BEGIN
    SELECT * INTO actor FROM public.kbm_actor();
    SELECT * INTO old_row FROM public.kbm WHERE kode=p_kode FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'KBM tidak ditemukan.'; END IF;
    IF NOT coalesce(actor.is_admin,false) AND (
        NOT EXISTS (
            SELECT 1 FROM public.master_tentor mt
             WHERE mt.kode::text=old_row.tentor_kode::text
               AND mt.staff_kode::text=actor.actor_kode::text
        )
        OR (old_row.created_at AT TIME ZONE 'Asia/Jakarta')::date
           <> (now() AT TIME ZONE 'Asia/Jakarta')::date
    ) THEN RAISE EXCEPTION 'Anda tidak berhak membatalkan KBM ini.' USING ERRCODE='42501'; END IF;
    UPDATE public.kbm SET batal=true,updated_at=now(),updated_by=actor.actor_kode WHERE kode=p_kode;
END;
$$;

REVOKE ALL ON FUNCTION public.kbm_create(date,varchar,varchar,varchar,time,time,boolean,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kbm_update(varchar,date,varchar,varchar,varchar,time,time,boolean,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kbm_cancel(varchar) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kbm_create(date,varchar,varchar,varchar,time,time,boolean,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_update(varchar,date,varchar,varchar,varchar,time,time,boolean,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kbm_cancel(varchar) TO authenticated;

-- Periksa terlebih dahulu potensi benturan nomor di data lama dan inisialisasi
-- counter secara manual bila KBM dengan format BMBL/{jenis}/{YYMM}/{nnnnnn}
-- sudah pernah dibuat sebelum modul web. Tidak menggunakan MAX(kode)+1 saat runtime.
