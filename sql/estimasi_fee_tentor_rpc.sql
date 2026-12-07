-- DRAFT UNTUK REVIEW DAN PENERAPAN MANUAL.
-- Tidak dijalankan otomatis oleh aplikasi atau GitHub Pages.
-- Fee KBM memakai public.get_fee; bonus memakai nominal tentor_bonus.
-- Identitas tentor diambil dari staff pada sesi Auth melalui staff_kode.
create or replace function public.estimasi_fee_tentor(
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
    v_actor public.staff%rowtype;
    v_tentor public.master_tentor%rowtype;
    v_match_count integer;
    v_items jsonb;
    v_total numeric;
begin
    if auth.uid() is null or v_email = '' then
        raise exception 'Sesi login tidak sah.' using errcode = '42501';
    end if;

    select count(*) into v_match_count
      from public.staff s
     where lower(s.email) = v_email;
    if v_match_count <> 1 then
        raise exception 'Profil staff tidak ditemukan atau email login tidak unik.'
            using errcode = '42501';
    end if;

    select s.* into v_actor
      from public.staff s
     where lower(s.email) = v_email;
    if not found or coalesce(v_actor.level, 0) not in (1, 2) then
        raise exception 'Akun ini tidak memiliki akses estimasi fee tentor.'
            using errcode = '42501';
    end if;

    select count(*) into v_match_count
      from public.master_tentor mt
     where mt.staff_kode = v_actor.kode;
    if v_match_count <> 1 then
        raise exception 'Akun login belum terhubung secara unik ke data tentor.'
            using errcode = '42501';
    end if;
    select mt.* into v_tentor
      from public.master_tentor mt
     where mt.staff_kode = v_actor.kode;

    if p_tanggal_awal is null or p_tanggal_akhir is null
       or p_tanggal_awal > p_tanggal_akhir then
        raise exception 'Rentang tanggal tidak valid.' using errcode = '22007';
    end if;

    with source_rows as (
        select
            k.tanggal,
            k.kode::varchar as kode,
            'KBM'::text as tipe_data,
            mjb.nama::text as jenis_bimbingan,
            kb.nama::text as kelompok_belajar,
            kb.kode::varchar as kelompok_belajar_kode,
            case when k.jam_kosong then 'Jam Kosong'
                 else to_char(k.jam_mulai, 'HH24:MI') || ' - ' ||
                      to_char(k.jam_selesai, 'HH24:MI')
            end::text as waktu_bimbingan,
            k.materi::text as materi,
            k.catatan::text as catatan,
            null::varchar as kbm_kode,
            public.get_fee(1, v_tentor.grade_fee, kb.jenis_bimbingan_kode, kb.tingkat)::numeric
                as estimasi_fee
        from public.kbm k
        inner join public.kelompok_belajar kb
            on kb.kode = k.kelompok_belajar_kode
        inner join public.master_jenis_bimbingan mjb
            on mjb.kode = kb.jenis_bimbingan_kode
        where k.tentor_kode = v_tentor.kode
          and k.batal = false
          and k.tanggal between p_tanggal_awal and p_tanggal_akhir

        union all

        select
            tb.tanggal,
            tb.kode::varchar as kode,
            'BONUS'::text as tipe_data,
            'Bonus tentor'::text as jenis_bimbingan,
            null::text as kelompok_belajar,
            null::varchar as kelompok_belajar_kode,
            null::text as waktu_bimbingan,
            null::text as materi,
            tb.catatan::text as catatan,
            tb.kbm_kode::varchar as kbm_kode,
            tb.nominal::numeric as estimasi_fee
        from public.tentor_bonus tb
        where tb.tentor_kode = v_tentor.kode
          and tb.batal = false
          and tb.tanggal between p_tanggal_awal and p_tanggal_akhir
    )
    select coalesce(
               jsonb_agg(
                   to_jsonb(x)
                   order by x.tanggal asc, x.kode asc
               ),
               '[]'::jsonb
           ),
           coalesce(sum(x.estimasi_fee), 0)
      into v_items, v_total
      from source_rows x;

    return jsonb_build_object(
        'items', v_items,
        'total_estimasi_fee', v_total
    );
end;
$$;

revoke all on function public.estimasi_fee_tentor(date, date) from public, anon;
grant execute on function public.estimasi_fee_tentor(date, date) to authenticated;
