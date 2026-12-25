-- DRAFT UNTUK AUDIT DAN PENERAPAN MANUAL DI SUPABASE. JANGAN JALANKAN TANPA
-- MEMERIKSA DEFINISI TABEL/FUNGSI LIVE DAN MENCOCOKKAN TARIF HISTORIS.
-- Tidak memberi SELECT pada master_fee atau tabel sumber kepada semua pengguna.
-- RPC ini hanya mengizinkan staff level 4; RPC self tetap estimasi_fee_tentor.
-- Identitas tentor tidak diterima dari parameter browser.

create or replace function public.estimasi_fee_tentor_semua(
    p_tanggal_awal date,
    p_tanggal_akhir date
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_level integer;
    v_count integer;
    v_result jsonb;
begin
    if auth.uid() is null or v_email = '' then
        raise exception 'Sesi login tidak sah.' using errcode = '42501';
    end if;
    if p_tanggal_awal is null or p_tanggal_akhir is null
       or p_tanggal_awal > p_tanggal_akhir then
        raise exception 'Rentang tanggal tidak valid.' using errcode = '22007';
    end if;

    select count(*), max(s.level::integer)
      into v_count, v_level
      from public.staff s
     where lower(s.email) = v_email;
    if v_count <> 1 or v_level <> 4 then
        raise exception 'RPC ini hanya tersedia untuk Owner.' using errcode = '42501';
    end if;

    with source_rows as (
        select mt.kode::text as tentor_kode,
               mt.nama::text as tentor,
               k.tanggal,
               k.kode::text as kode,
               'KBM'::text as tipe_data,
               mjb.nama::text as jenis_bimbingan,
               kb.nama::text as kelompok_belajar,
               k.materi::text as materi,
               k.catatan::text as catatan,
               public.get_fee(1, mt.grade_fee, kb.jenis_bimbingan_kode,
                              kb.tingkat)::numeric as estimasi_fee
          from public.master_tentor mt
          join public.kbm k on k.tentor_kode = mt.kode
          join public.kelompok_belajar kb on kb.kode = k.kelompok_belajar_kode
          join public.master_jenis_bimbingan mjb on mjb.kode = kb.jenis_bimbingan_kode
         where k.batal = false
           and k.tanggal between p_tanggal_awal and p_tanggal_akhir
        union all
        select mt.kode::text,
               mt.nama::text,
               tb.tanggal,
               tb.kode::text,
               'BONUS'::text,
               'Bonus tentor'::text,
               null::text,
               null::text,
               tb.catatan::text,
               tb.nominal::numeric
          from public.master_tentor mt
          join public.tentor_bonus tb on tb.tentor_kode = mt.kode
         where tb.batal = false
           and tb.tanggal between p_tanggal_awal and p_tanggal_akhir
    ), per_teacher as (
        select mt.kode::text as tentor_kode,
               mt.nama::text as tentor,
               coalesce(jsonb_agg(to_jsonb(r) - 'tentor_kode' - 'tentor'
                   order by r.tanggal, r.kode) filter (where r.kode is not null), '[]'::jsonb) as items,
               coalesce(sum(r.estimasi_fee), 0) as total_estimasi_fee
          from public.master_tentor mt
          left join source_rows r on r.tentor_kode = mt.kode::text
         group by mt.kode, mt.nama
    )
    select coalesce(jsonb_agg(jsonb_build_object(
               'tentor_kode', tentor_kode,
               'tentor', tentor,
               'items', items,
               'total_estimasi_fee', total_estimasi_fee
           ) order by tentor), '[]'::jsonb)
      into v_result
      from per_teacher;

    return v_result;
end;
$$;

revoke all on function public.estimasi_fee_tentor_semua(date, date) from public, anon;
grant execute on function public.estimasi_fee_tentor_semua(date, date) to authenticated;

-- Sebelum apply, pastikan owner function dapat membaca tabel sumber dan
-- mengeksekusi public.get_fee. SECURITY DEFINER menyimpan akses di RPC.
-- Pastikan definisi get_fee dan aturan batal/jam_kosong sesuai laporan lama.
