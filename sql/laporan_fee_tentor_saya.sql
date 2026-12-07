-- DRAFT UNTUK DITINJAU DAN DIPASANG MANUAL DI SUPABASE.
-- Tidak mengubah RPC laporan_fee_tentor yang digunakan laporan admin.
-- Pemetaan laporan fee: staff.kode = master_tentor.kode.
-- Jangan mengambil kode tentor dari parameter browser.
-- Fee memakai public.get_fee(1, master_tentor.grade_fee,
-- kelompok_belajar.jenis_bimbingan_kode, kelompok_belajar.tingkat);
-- rumus get_fee tidak disalin dan definisi public.get_fee tidak diubah.
-- SQL RPC fee lama tidak tersedia di repo untuk mengonfirmasi aturan
-- jam_kosong/batal. Draf ini memakai k.batal = false dan tetap menghitung
-- jam_kosong dengan get_fee; cocokkan predicate tersebut dengan DB sebelum apply.

create or replace function public.laporan_fee_tentor_saya(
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
    v_detail_kbm jsonb;
    v_detail_bonus jsonb;
    v_total_fee_kbm numeric;
    v_total_bonus numeric;
    v_last_update timestamptz;
begin
    if auth.uid() is null or v_email = '' then
        raise exception 'Sesi login tidak sah.' using errcode = '42501';
    end if;

    if p_tanggal_awal is null or p_tanggal_akhir is null
       or p_tanggal_awal > p_tanggal_akhir then
        raise exception 'Rentang tanggal tidak valid.' using errcode = '22007';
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

    -- staff.kode berisi kode tentor; cocokkan dengan master_tentor.kode.
    select count(*) into v_match_count
      from public.master_tentor mt
     where mt.kode::text = v_actor.kode::text;
    if v_match_count <> 1 then
        raise exception 'Akun login belum terhubung secara unik ke data tentor.'
            using errcode = '42501';
    end if;

    select mt.* into v_tentor
      from public.master_tentor mt
     where mt.kode::text = v_actor.kode::text;

    with kbm_rows as (
        select
            k.tanggal,
            k.kode::text as kode,
            mjb.nama::text as jenis_bimbingan,
            kb.nama::text as siswa,
            case when coalesce(k.jam_kosong, false)
                 then 'Jam Kosong'
                 else concat(to_char(k.jam_mulai, 'HH24:MI'), ' - ',
                             to_char(k.jam_selesai, 'HH24:MI'))
            end::text as keterangan,
            k.materi::text as materi,
            k.catatan::text as catatan,
            k.jam_kosong,
            k.tentor_kode::text as tentor_kode,
            'fee'::text as tipe,
            public.get_fee(
                1,
                v_tentor.grade_fee,
                kb.jenis_bimbingan_kode,
                kb.tingkat
            )::numeric as fee
        from public.kbm k
        join public.kelompok_belajar kb
          on kb.kode = k.kelompok_belajar_kode
        join public.master_jenis_bimbingan mjb
          on mjb.kode = kb.jenis_bimbingan_kode
        where k.tentor_kode = v_tentor.kode
          and k.batal = false
          and k.tanggal between p_tanggal_awal and p_tanggal_akhir
    ), bonus_rows as (
        select
            tb.tanggal,
            tb.kode::text as kode,
            'Bonus tentor'::text as jenis_bimbingan,
            ''::text as siswa,
            tb.catatan::text as keterangan,
            ''::text as materi,
            tb.catatan::text as catatan,
            false as jam_kosong,
            tb.tentor_kode::text as tentor_kode,
            'bonus'::text as tipe,
            tb.nominal::numeric as fee
        from public.tentor_bonus tb
        where tb.tentor_kode = v_tentor.kode
          and tb.batal = false
          and tb.tanggal between p_tanggal_awal and p_tanggal_akhir
    ), all_rows as (
        select * from kbm_rows
        union all
        select * from bonus_rows
    )
    select
        coalesce(sum(r.fee) filter (where r.tipe = 'fee'), 0),
        coalesce(sum(r.fee) filter (where r.tipe = 'bonus'), 0),
        coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'tanggal', r.tanggal,
                    'jenis_bimbingan', r.jenis_bimbingan,
                    'kode', r.kode,
                    'siswa', r.siswa,
                    'keterangan', r.keterangan,
                    'materi', r.materi,
                    'catatan', r.catatan,
                    'jam_kosong', r.jam_kosong,
                    'tentor_kode', r.tentor_kode,
                    'fee', r.fee,
                    'tipe', r.tipe
                ) order by r.tanggal, r.kode
            ) filter (where r.tipe = 'fee'),
            '[]'::jsonb
        ),
        coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'tanggal', r.tanggal,
                    'jenis_bimbingan', r.jenis_bimbingan,
                    'kode', r.kode,
                    'siswa', r.siswa,
                    'keterangan', r.keterangan,
                    'materi', r.materi,
                    'catatan', r.catatan,
                    'tentor_kode', r.tentor_kode,
                    'fee', r.fee,
                    'tipe', r.tipe
                ) order by r.tanggal, r.kode
            ) filter (where r.tipe = 'bonus'),
            '[]'::jsonb
        )
      into v_total_fee_kbm, v_total_bonus,
           v_detail_kbm, v_detail_bonus
      from all_rows r;

    select max(k.updated_at) into v_last_update
      from public.kbm k
     where k.tentor_kode = v_tentor.kode
       and k.batal = false
       and k.tanggal between p_tanggal_awal and p_tanggal_akhir;

    return jsonb_build_object(
        'tentor', v_tentor.nama,
        'tentor_kode', v_tentor.kode,
        'periode_awal', p_tanggal_awal,
        'periode_akhir', p_tanggal_akhir,
        'total_fee_kbm', v_total_fee_kbm,
        'total_bonus', v_total_bonus,
        'total_estimasi_fee', v_total_fee_kbm + v_total_bonus,
        'last_update', v_last_update,
        'detail_kbm', v_detail_kbm,
        'detail_bonus', v_detail_bonus
    );
end;
$$;

revoke all on function public.laporan_fee_tentor_saya(date, date)
    from public, anon;
grant execute on function public.laporan_fee_tentor_saya(date, date)
    to authenticated;

-- Pemilik fungsi harus memiliki SELECT pada tabel sumber dan EXECUTE pada
-- public.get_fee. Jangan memberi akses langsung ke anon; pertahankan RLS
-- pada tabel sumber untuk akses selain RPC ini.
