-- Draft migration only. Review against deployed definitions before running; not executed by the app.
-- Update locks izin_tentor before checking KBM usage so an edit cannot race a new KBM reference.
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
    IF p_tanggal < (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date THEN
        RAISE EXCEPTION 'Tanggal izin tidak boleh kurang dari hari ini.' USING ERRCODE='22007';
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
    IF p_tanggal < (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date THEN
        RAISE EXCEPTION 'Tanggal izin tidak boleh kurang dari hari ini.' USING ERRCODE='22007';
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
    IF v_used THEN
        RAISE EXCEPTION 'Izin sudah digunakan — tidak dapat diedit.' USING ERRCODE='55000';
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

DROP FUNCTION public.izin_tentor_list(varchar);
CREATE FUNCTION public.izin_tentor_list(p_refno varchar DEFAULT NULL)
RETURNS TABLE (
    refno varchar, tanggal date, jam_mulai time,
    kelompok_belajar_kode varchar, kelompok_belajar_nama text,
    tentor_pengaju_kode varchar, tentor_pengaju_nama text,
    tentor_pengganti_kode varchar, tentor_pengganti_nama text,
    alasan text, created_at timestamptz, created_by varchar,
    updated_at timestamptz, updated_by varchar, sudah_digunakan boolean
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
           i.alasan, i.created_at, i.created_by, i.updated_at, i.updated_by,
           EXISTS (SELECT 1 FROM public.kbm k WHERE k.izin_refno = i.refno)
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
REVOKE ALL ON FUNCTION public.izin_tentor_create(date,time,varchar,varchar,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.izin_tentor_update(varchar,date,time,varchar,varchar,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.izin_tentor_list(varchar) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.izin_tentor_create(date,time,varchar,varchar,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.izin_tentor_update(varchar,date,time,varchar,varchar,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.izin_tentor_list(varchar) TO authenticated;