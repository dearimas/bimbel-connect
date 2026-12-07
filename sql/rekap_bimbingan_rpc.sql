-- DRAFT UNTUK REVIEW DAN PENERAPAN MANUAL.
-- Tidak dijalankan otomatis oleh aplikasi atau GitHub Pages.
-- Identitas tentor diambil dari staff yang cocok dengan email sesi Supabase Auth.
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
    v_match_count integer;
    v_tentor public.master_tentor.kode%type;
    v_items jsonb;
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
    if not found or coalesce(v_actor.level, 0) not in (1, 2, 3, 4) then
        raise exception 'Profil staff tidak ditemukan atau tidak memiliki akses.'
            using errcode = '42501';
    end if;

    select count(*) into v_match_count
      from public.master_tentor mt
     where mt.staff_kode = v_actor.kode;
    if v_match_count <> 1 then
        raise exception 'Akun login belum terhubung secara unik ke data tentor.'
            using errcode = '42501';
    end if;
    select mt.kode into v_tentor
      from public.master_tentor mt
     where mt.staff_kode = v_actor.kode;

    if p_tanggal_awal is null or p_tanggal_akhir is null
       or p_tanggal_awal > p_tanggal_akhir then
        raise exception 'Rentang tanggal tidak valid.' using errcode = '22007';
    end if;

    select coalesce(
        jsonb_agg(
            jsonb_build_object(
                'kode', k.kode,
                'tanggal', k.tanggal,
                'jam_mulai', k.jam_mulai,
                'jam_selesai', k.jam_selesai,
                'kelompok_belajar_kode', k.kelompok_belajar_kode,
                'kelompok_belajar', kb.nama,
                'kelompok_tingkat', kb.tingkat,
                'kelompok_catatan', kb.catatan,
                'jenis_bimbingan_kode', kb.jenis_bimbingan_kode,
                'jenis_bimbingan', mjb.nama,
                'tentor_kode', k.tentor_kode,
                'tentor', mt.nama,
                'jam_kosong', k.jam_kosong,
                'materi', k.materi,
                'catatan', k.catatan,
                'batal', k.batal,
                'created_at', k.created_at,
                'created_by', k.created_by,
                'updated_at', k.updated_at,
                'updated_by', k.updated_by
            )
            order by k.tanggal asc, k.jam_mulai asc, k.kode asc
        ),
        '[]'::jsonb
    )
      into v_items
      from public.kbm k
      left join public.kelompok_belajar kb
        on kb.kode = k.kelompok_belajar_kode
      left join public.master_jenis_bimbingan mjb
        on mjb.kode = kb.jenis_bimbingan_kode
      left join public.master_tentor mt
        on mt.kode = k.tentor_kode
     where k.tentor_kode = v_tentor
       and k.tanggal between p_tanggal_awal and p_tanggal_akhir;

    return jsonb_build_object('items', v_items);
end;
$$;

revoke all on function public.rekap_bimbingan(date, date) from public, anon;
grant execute on function public.rekap_bimbingan(date, date) to authenticated;
