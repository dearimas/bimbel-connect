-- DRAFT PERUBAHAN AKSES UNTUK REVIEW DAN PERSETUJUAN SEBELUM DIJALANKAN.
-- Dibangun dari definisi live yang diberikan melalui audit.
-- Body perhitungan laporan tetap sama; perubahan hanya validasi aktor/filter.
-- Tidak mengubah tabel, data, nominal, saldo_tentor, atau pembayaran.
--
-- Level 4 memperoleh semua tentor. Level selain 4 harus memiliki tepat satu
-- relasi sesi staff.kode -> master_tentor.staff_kode. Detail tentor non-Owner
-- selalu dipaksa ke relasi sesi; p_tentor_kode dari browser tidak menentukan
-- identitas dan tidak dapat dipakai untuk membuka laporan tentor lain.

create or replace function public.laporan_fee_tentor(
    p_awal date,
    p_akhir date
)
returns table(
    tentor_kode character varying,
    tentor character varying,
    jenis_bimbingan text,
    total_kbm bigint,
    total_jam_kosong bigint,
    total_mengajar bigint,
    fee numeric,
    total_fee_tentor numeric,
    tingkat smallint,
    awal date,
    akhir date,
    last_update timestamp with time zone
)
language plpgsql
set search_path to 'public'
as $function$
declare
    v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_staff_count integer;
    v_actor_kode varchar;
    v_actor_level smallint;
    v_mapping_count integer;
    v_tentor_kode varchar;
begin
    if auth.uid() is null or v_email = '' then
        raise exception 'Sesi login tidak sah.' using errcode = '42501';
    end if;

    if p_awal is null or p_akhir is null then
        raise exception 'Tanggal awal dan tanggal akhir wajib diisi.';
    end if;
    if p_awal > p_akhir then
        raise exception 'Tanggal awal tidak boleh lebih besar dari tanggal akhir.';
    end if;

    select count(*), max(s.kode), max(s.level)
      into v_staff_count, v_actor_kode, v_actor_level
      from public.staff s
     where lower(s.email) = v_email;
    if v_staff_count <> 1 then
        raise exception 'Profil staff tidak ditemukan atau email login tidak unik.'
            using errcode = '42501';
    end if;

    if v_actor_level is distinct from 4 then
        select count(*), max(mt.kode)
          into v_mapping_count, v_tentor_kode
          from public.master_tentor mt
         where mt.staff_kode = v_actor_kode;
        if v_mapping_count <> 1 then
            raise exception 'Akun login belum terhubung secara unik ke data tentor.'
                using errcode = '42501';
        end if;
    end if;

    return query
    with data_laporan as (
        select
            t.kode as tentor_kode,
            t.nama as tentor,
            (j.nama || ' - ' || mk.nama)::text as jenis_bimbingan,
            count(*)::bigint as total_kbm,
            sum(case when k.jam_kosong then 1 else 0 end)::bigint as total_jam_kosong,
            sum(case when not k.jam_kosong then 1 else 0 end)::bigint as total_mengajar,
            sum(coalesce(st.nominal, 0))::numeric as fee,
            mk.tingkat as tingkat,
            max(k.created_at) as last_update
        from public.kbm as k
        join public.master_tentor as t on k.tentor_kode = t.kode
        join public.kelompok_belajar as kb on k.kelompok_belajar_kode = kb.kode
        join public.master_jenis_bimbingan as j on kb.jenis_bimbingan_kode = j.kode
        join public.master_kelas as mk on kb.tingkat = mk.tingkat
        left join public.saldo_tentor as st on k.kode = st.referensi
        where k.batal = false
          and k.tanggal between p_awal and p_akhir
          and (v_actor_level = 4 or k.tentor_kode = v_tentor_kode)
        group by t.kode, t.nama, j.nama, mk.nama, mk.tingkat

        union all

        select
            tnt.kode as tentor_kode,
            tnt.nama as tentor,
            (case tb.jenis
                when 2 then 'Transport'
                when 4 then 'Bonus'
                when 6 then 'Reimbursement'
                when 7 then 'Honorarium'
                else 'Lain-lain'
             end || ' - ' || coalesce(tb.catatan, ''))::text as jenis_bimbingan,
            count(*)::bigint as total_kbm,
            0::bigint as total_jam_kosong,
            0::bigint as total_mengajar,
            sum(coalesce(st.nominal, 0))::numeric as fee,
            null::smallint as tingkat,
            null::timestamp with time zone as last_update
        from public.saldo_tentor as st
        join public.tentor_bonus as tb on st.referensi = tb.kode
        join public.master_tentor as tnt on st.tentor_kode = tnt.kode
        where st.tentor_kode is not null
          and tb.batal = false
          and st.tanggal between p_awal and p_akhir
          and (v_actor_level = 4 or st.tentor_kode = v_tentor_kode)
        group by tnt.kode, tnt.nama,
                 case tb.jenis
                    when 2 then 'Transport'
                    when 4 then 'Bonus'
                    when 6 then 'Reimbursement'
                    when 7 then 'Honorarium'
                    else 'Lain-lain'
                 end,
                 tb.catatan
    ), hasil as (
        select d.tentor_kode, d.tentor, d.jenis_bimbingan,
               sum(d.total_kbm)::bigint as total_kbm,
               sum(d.total_jam_kosong)::bigint as total_jam_kosong,
               sum(d.total_mengajar)::bigint as total_mengajar,
               sum(d.fee)::numeric as fee,
               max(d.tingkat) as tingkat,
               max(d.last_update) as last_update
        from data_laporan d
        group by d.tentor_kode, d.tentor, d.jenis_bimbingan
    )
    select h.tentor_kode, h.tentor, h.jenis_bimbingan,
           h.total_kbm, h.total_jam_kosong, h.total_mengajar, h.fee,
           sum(h.fee) over (partition by h.tentor_kode)::numeric as total_fee_tentor,
           h.tingkat, p_awal as awal, p_akhir as akhir,
           max(h.last_update) over (partition by h.tentor_kode) as last_update
    from hasil h
    order by h.tentor, h.jenis_bimbingan, h.tingkat;
end;
$function$;

create or replace function public.laporan_fee_tentor_detail(
    p_tentor_kode character varying,
    p_tanggal_awal date,
    p_tanggal_akhir date
)
returns table(
    tanggal date,
    jenis_bimbingan text,
    kode character varying,
    siswa character varying,
    keterangan text,
    fee numeric,
    tipe text
)
language plpgsql
set search_path to 'public'
as $function$
declare
    v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_staff_count integer;
    v_actor_kode varchar;
    v_actor_level smallint;
    v_mapping_count integer;
    v_own_tentor_kode varchar;
    v_target_tentor_kode varchar;
begin
    if auth.uid() is null or v_email = '' then
        raise exception 'Sesi login tidak sah.' using errcode = '42501';
    end if;
    if p_tentor_kode is null or trim(p_tentor_kode) = '' then
        raise exception 'Kode tentor wajib diisi.';
    end if;
    if p_tanggal_awal is null or p_tanggal_akhir is null then
        raise exception 'Tanggal awal dan tanggal akhir wajib diisi.';
    end if;
    if p_tanggal_awal > p_tanggal_akhir then
        raise exception 'Tanggal awal tidak boleh lebih besar dari tanggal akhir.';
    end if;

    select count(*), max(s.kode), max(s.level)
      into v_staff_count, v_actor_kode, v_actor_level
      from public.staff s
     where lower(s.email) = v_email;
    if v_staff_count <> 1 then
        raise exception 'Profil staff tidak ditemukan atau email login tidak unik.'
            using errcode = '42501';
    end if;

    if v_actor_level = 4 then
        v_target_tentor_kode := p_tentor_kode;
    else
        select count(*), max(mt.kode)
          into v_mapping_count, v_own_tentor_kode
          from public.master_tentor mt
         where mt.staff_kode = v_actor_kode;
        if v_mapping_count <> 1 then
            raise exception 'Akun login belum terhubung secara unik ke data tentor.'
                using errcode = '42501';
        end if;
        -- Abaikan parameter kode tentor browser untuk semua non-Owner.
        v_target_tentor_kode := v_own_tentor_kode;
    end if;

    return query
    select s.tanggal,
           j.nama || ' - ' || mk.nama as jenis_bimbingan,
           k.kode,
           kb.nama as siswa,
           case when k.jam_kosong then 'Jam Kosong' else 'Jam Efektif' end as keterangan,
           coalesce(s.nominal, 0) as fee,
           'fee'::text as tipe
    from public.saldo_tentor as s
    inner join public.kbm as k on s.referensi = k.kode
    inner join public.kelompok_belajar as kb on k.kelompok_belajar_kode = kb.kode
    inner join public.master_jenis_bimbingan as j on kb.jenis_bimbingan_kode = j.kode
    inner join public.master_kelas as mk on kb.tingkat = mk.tingkat
    where s.tentor_kode = v_target_tentor_kode
      and k.batal = false
      and s.tanggal between p_tanggal_awal and p_tanggal_akhir

    union all

    select s.tanggal,
           (case s.jenis
                when 2 then 'Transport'
                when 4 then 'Bonus'
                when 6 then 'Reimbursement'
                when 7 then 'Honorarium'
                else 'Lain-lain'
            end || ' - ' || coalesce(t.catatan, ''))::text as jenis_bimbingan,
           t.kode,
           null::character varying as siswa,
           null::text as keterangan,
           coalesce(s.nominal, 0) as fee,
           'bonus'::text as tipe
    from public.saldo_tentor as s
    inner join public.tentor_bonus as t on s.referensi = t.kode
    where s.tentor_kode = v_target_tentor_kode
      and t.batal = false
      and s.tanggal between p_tanggal_awal and p_tanggal_akhir
    order by tanggal asc;
end;
$function$;

-- Fungsi lama mengizinkan anon karena ACL default PUBLIC. Tutup anon; tetap
-- izinkan authenticated, sementara fungsi di atas menerapkan batas per aktor.
revoke all on function public.laporan_fee_tentor(date, date) from public, anon;
grant execute on function public.laporan_fee_tentor(date, date) to authenticated;
revoke all on function public.laporan_fee_tentor_detail(varchar, date, date) from public, anon;
grant execute on function public.laporan_fee_tentor_detail(varchar, date, date) to authenticated;

-- Sebelum diterapkan, review seluruh body/perubahan terhadap definisi live.
-- Jalankan pengujian role Level 4, tentor A, dan tentor A dengan parameter B.
