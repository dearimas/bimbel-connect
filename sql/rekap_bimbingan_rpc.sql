-- DRAFT UNTUK REVIEW DAN PENERAPAN MANUAL.
-- Pemetaan yang diasumsikan dari project: staff.kode = master_tentor.kode.
-- Verifikasi asumsi ini terhadap schema/data aktual sebelum penerapan.
-- Tidak dijalankan otomatis oleh aplikasi atau GitHub Pages.
-- Drop overload lama agar parameter tentor dari browser tidak tetap dapat dipanggil.
drop function if exists public.rekap_bimbingan(date, date, varchar);
create or replace function public.rekap_bimbingan(
    p_tanggal_awal date,
    p_tanggal_akhir date
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_actor public.staff%rowtype;
    v_tentor public.master_tentor.kode%type;
    v_items jsonb;
    v_total numeric;
begin
    if auth.uid() is null or v_email = '' then
        raise exception 'Sesi login tidak sah.' using errcode = '42501';
    end if;
    select s.* into v_actor
      from public.staff s
     where lower(s.email) = v_email
     limit 1;
    if not found or coalesce(v_actor.level, 0) not in (1, 2, 3, 4) then
        raise exception 'Profil staff tidak ditemukan atau tidak memiliki akses.' using errcode = '42501';
    end if;
    if p_tanggal_awal is null or p_tanggal_akhir is null or p_tanggal_awal > p_tanggal_akhir then
        raise exception 'Rentang tanggal tidak valid.' using errcode = '22007';
    end if;
    -- Semua level, termasuk admin, hanya boleh melihat rekap untuk identitasnya sendiri.
    select mt.kode into v_tentor
      from public.master_tentor mt
     where mt.kode::text = v_actor.kode::text;
    if not found then
        raise exception 'Akun login belum terhubung ke data tentor.' using errcode = '42501';
    end if;

    with source_rows as (
        select
            k.kode::varchar as kode_bimbingan,
            k.tanggal,
            case when k.jam_kosong then 'Jam Kosong'
                 else to_char(k.jam_mulai, 'HH24.MI') || ' - ' || to_char(k.jam_selesai, 'HH24.MI')
            end::text as waktu_bimbingan,
            mjb.nama::text as jenis_bimbingan,
            kb.nama::text as siswa,
            k.materi::text as materi,
            k.catatan::text as catatan,
            public.get_fee(1, kb.jenis_bimbingan_kode, t.grade_fee)::numeric as estimasi_fee,
            k.jam_kosong,
            'KBM'::text as tipe_data,
            k.tentor_kode::varchar as tentor_kode,
            k.created_at,
            k.batal
        from public.kbm k
        inner join public.master_tentor t on k.tentor_kode = t.kode
        inner join public.kelompok_belajar kb on k.kelompok_belajar_kode = kb.kode
        inner join public.master_jenis_bimbingan mjb on kb.jenis_bimbingan_kode = mjb.kode
        where k.batal = false
          and k.tanggal between p_tanggal_awal and p_tanggal_akhir
          and k.tentor_kode = v_tentor
        union all
        select
            tb.kode::varchar as kode_bimbingan,
            tb.tanggal,
            ''::text as waktu_bimbingan,
            ''::text as jenis_bimbingan,
            'ADMIN'::text as siswa,
            ''::text as materi,
            tb.catatan::text as catatan,
            tb.nominal::numeric as estimasi_fee,
            false as jam_kosong,
            'BONUS'::text as tipe_data,
            tb.tentor_kode::varchar as tentor_kode,
            null::timestamptz as created_at,
            tb.batal
        from public.tentor_bonus tb
        where tb.batal = false
          and tb.tanggal between p_tanggal_awal and p_tanggal_akhir
          and tb.tentor_kode = v_tentor
    )
    select coalesce(jsonb_agg(to_jsonb(x) order by x.tanggal asc, x.kode_bimbingan asc), '[]'::jsonb),
           coalesce(sum(x.estimasi_fee), 0)
      into v_items, v_total
      from source_rows x;
    return jsonb_build_object('items', v_items, 'total_estimasi_fee', v_total);
end;
$$;

revoke all on function public.rekap_bimbingan(date, date) from public, anon;
grant execute on function public.rekap_bimbingan(date, date) to authenticated;

-- Pengamanan ini tidak menggantikan RLS pada tabel yang dapat diakses melalui REST.
-- Jalankan sql/security_audit.sql dan pastikan seluruh tabel berisi data internal
-- hanya dapat diakses authenticated sesuai kepemilikan dan peran.
