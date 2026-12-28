-- DRAFT MIGRASI MANUAL UNTUK REVIEW DAN PENERAPAN DI SUPABASE.
-- Belum dijalankan. Verifikasi ulang hasil audit, lalu jalankan dalam transaksi.
-- RPC pembayaran mempertahankan advisory lock, unik tentor/periode, dan total
-- dari saldo_tentor. Jenis saldo 9 dicadangkan untuk kompensasi jam kosong.

ALTER TABLE public.pembayaran_tentor
    ADD COLUMN IF NOT EXISTS metode_pembayaran text,
    ADD COLUMN IF NOT EXISTS no_rekening character varying,
    ADD COLUMN IF NOT EXISTS bank_rekening character varying,
    ADD COLUMN IF NOT EXISTS nama_rekening character varying;

DO $migration$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.pembayaran_tentor'::regclass
          AND conname = 'pembayaran_tentor_metode_snapshot_check'
    ) THEN
        ALTER TABLE public.pembayaran_tentor
            ADD CONSTRAINT pembayaran_tentor_metode_snapshot_check CHECK (
                metode_pembayaran IS NULL
                OR (metode_pembayaran = 'tunai'
                    AND no_rekening IS NULL AND bank_rekening IS NULL AND nama_rekening IS NULL)
                OR (metode_pembayaran = 'transfer'
                    AND nullif(btrim(no_rekening), '') IS NOT NULL
                    AND nullif(btrim(bank_rekening), '') IS NOT NULL
                    AND nullif(btrim(nama_rekening), '') IS NOT NULL)
            );
    END IF;
END;
$migration$;

-- Kontrak baru wajib menerima status training supaya baris master_fee reguler
-- dan training tidak pernah tercampur.
CREATE OR REPLACE FUNCTION public.get_fee(
    p_mode integer,
    p_grade character varying,
    p_jenis_bimbingan character varying,
    p_tingkat integer,
    p_istraining boolean
) RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $function$
DECLARE
    v_fee numeric;
BEGIN
    SELECT CASE WHEN p_mode = 0 THEN mf.kompensasi WHEN p_mode = 1 THEN mf.fee END
      INTO v_fee
      FROM public.master_fee AS mf
     WHERE mf.aktif = true
       AND mf.berlaku_mulai <= CURRENT_DATE
       AND mf.grade = p_grade
       AND mf.jenis_bimbingan_kode = p_jenis_bimbingan
       AND mf.tingkat = p_tingkat
       AND mf.istraining = coalesce(p_istraining, false)
     ORDER BY mf.berlaku_mulai DESC
     LIMIT 1;
    RETURN coalesce(v_fee, 0);
END;
$function$;

-- Hapus kontrak lama agar pemanggil yang belum mengirim metode tidak dapat
-- mencatat pembayaran dengan data yang tidak lengkap. Frontend memakai nama
-- argumen dari signature baru di bawah.
DROP FUNCTION IF EXISTS public.pembayaran_tentor_create(
    character varying, date, date, text
);

CREATE OR REPLACE FUNCTION public.pembayaran_tentor_create(
    p_tentor_kode character varying,
    p_periode date,
    p_tanggal_bayar date,
    p_metode_pembayaran text,
    p_catatan text DEFAULT NULL,
    p_no_rekening character varying DEFAULT NULL,
    p_bank_rekening character varying DEFAULT NULL,
    p_nama_rekening character varying DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_email text := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));
    v_actor public.staff%ROWTYPE;
    v_match_count integer;
    v_total_hak numeric;
    v_total_kasbon numeric;
    v_nominal_transfer numeric;
    v_kode varchar;
    v_periode_akhir date;
    v_no_rekening varchar;
    v_bank_rekening varchar;
    v_nama_rekening varchar;
BEGIN
    IF auth.uid() IS NULL OR v_email = '' THEN
        RAISE EXCEPTION 'Sesi login tidak sah.' USING ERRCODE = '42501';
    END IF;

    SELECT count(*) INTO v_match_count
      FROM public.staff s
     WHERE lower(btrim(s.email)) = v_email AND s.aktif = true;
    IF v_match_count <> 1 THEN
        RAISE EXCEPTION 'Profil staff tidak ditemukan atau email tidak unik.' USING ERRCODE = '42501';
    END IF;
    SELECT s.* INTO v_actor
      FROM public.staff s
     WHERE lower(btrim(s.email)) = v_email AND s.aktif = true;
    IF v_actor.level <> 4 THEN
        RAISE EXCEPTION 'Hanya Owner yang dapat mencatat pembayaran.' USING ERRCODE = '42501';
    END IF;

    IF p_tentor_kode IS NULL OR btrim(p_tentor_kode) = '' OR p_periode IS NULL
       OR p_tanggal_bayar IS NULL OR extract(day FROM p_periode) <> 1
       OR p_metode_pembayaran NOT IN ('tunai', 'transfer') THEN
        RAISE EXCEPTION 'Tentor, periode, tanggal, dan metode pembayaran wajib valid.';
    END IF;
    IF p_tanggal_bayar < p_periode THEN
        RAISE EXCEPTION 'Tanggal pembayaran tidak boleh sebelum periode fee.';
    END IF;

    v_no_rekening := nullif(btrim(p_no_rekening), '');
    v_bank_rekening := nullif(btrim(p_bank_rekening), '');
    v_nama_rekening := nullif(btrim(p_nama_rekening), '');
    IF p_metode_pembayaran = 'transfer'
       AND (v_no_rekening IS NULL OR v_bank_rekening IS NULL OR v_nama_rekening IS NULL) THEN
        RAISE EXCEPTION 'Nomor rekening, bank, dan nama pemilik wajib diisi untuk transfer.';
    END IF;
    IF p_metode_pembayaran = 'tunai' THEN
        v_no_rekening := NULL;
        v_bank_rekening := NULL;
        v_nama_rekening := NULL;
    END IF;

    v_periode_akhir := (p_periode + interval '1 month')::date;
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(p_tentor_kode),
        pg_catalog.hashtext(pg_catalog.to_char(p_periode, 'YYYY-MM'))
    );
    IF EXISTS (SELECT 1 FROM public.pembayaran_tentor pt
               WHERE pt.tentor_kode = p_tentor_kode AND pt.periode = p_periode) THEN
        RAISE EXCEPTION 'Pembayaran tentor untuk periode ini sudah tercatat.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.master_tentor mt WHERE mt.kode = p_tentor_kode) THEN
        RAISE EXCEPTION 'Data tentor tidak ditemukan.';
    END IF;

    SELECT coalesce(sum(st.nominal), 0)
      INTO v_total_hak
      FROM public.saldo_tentor st
     WHERE st.tentor_kode = p_tentor_kode
       AND st.tanggal >= p_periode AND st.tanggal < v_periode_akhir
       AND st.jenis <> 8;
    SELECT coalesce(sum(abs(st.nominal)), 0)
      INTO v_total_kasbon
      FROM public.saldo_tentor st
     WHERE st.tentor_kode = p_tentor_kode
       AND st.tanggal >= p_periode AND st.tanggal < v_periode_akhir
       AND st.jenis = 8;
    IF v_total_hak < 0 OR v_total_kasbon < 0 OR v_total_kasbon > v_total_hak THEN
        RAISE EXCEPTION 'Nilai saldo pembayaran tidak valid.';
    END IF;
    v_nominal_transfer := v_total_hak - v_total_kasbon;
    v_kode := public.pembayaran_tentor_next_code(p_tanggal_bayar);

    INSERT INTO public.pembayaran_tentor (
        kode, tentor_kode, periode, total_hak, total_kasbon, nominal_transfer,
        tanggal_bayar, catatan, metode_pembayaran, no_rekening, bank_rekening,
        nama_rekening, created_at, created_by
    ) VALUES (
        v_kode, p_tentor_kode, p_periode, v_total_hak, v_total_kasbon,
        v_nominal_transfer, p_tanggal_bayar, nullif(btrim(p_catatan), ''),
        p_metode_pembayaran, v_no_rekening, v_bank_rekening, v_nama_rekening,
        now(), v_actor.kode
    );

    RETURN jsonb_build_object(
        'success', true, 'kode', v_kode, 'tentor_kode', p_tentor_kode,
        'periode', p_periode, 'total_hak', v_total_hak,
        'total_kasbon', v_total_kasbon, 'nominal_transfer', v_nominal_transfer,
        'tanggal_bayar', p_tanggal_bayar, 'metode_pembayaran', p_metode_pembayaran,
        'no_rekening', v_no_rekening, 'bank_rekening', v_bank_rekening,
        'nama_rekening', v_nama_rekening
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.pembayaran_tentor_create(
    character varying, date, date, text, text, character varying, character varying, character varying
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pembayaran_tentor_create(
    character varying, date, date, text, text, character varying, character varying, character varying
) TO authenticated;

-- Catatan: setelah audit and review, perbarui pembayaran_tentor_rekap,
-- keuangan_tentor_saya, get_fee callers, generate_saldo_tentor_periode,
-- dan RPC validasi fee dalam migrasi terpisah sebelum mengaktifkan frontend.
