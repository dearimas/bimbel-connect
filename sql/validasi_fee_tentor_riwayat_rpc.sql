-- DRAFT READ-ONLY RPC: audit kolom/tipe dan privilege pada database target sebelum deploy.
-- Frontend tidak memperoleh SELECT langsung pada public.validasi_fee_tentor.
create or replace function public.validasi_fee_tentor_riwayat(
    p_tentor_kode text,
    p_periode date
) returns jsonb
language plpgsql
stable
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
    if nullif(btrim(p_tentor_kode), '') is null or p_periode is null then
        raise exception 'Tentor dan periode wajib dipilih.' using errcode = '22023';
    end if;

    select count(*), max(s.level::integer)
      into v_count, v_level
      from public.staff s
     where lower(s.email) = v_email;
    if v_count <> 1 or v_level <> 4 then
        raise exception 'RPC ini hanya tersedia untuk Owner.' using errcode = '42501';
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
               'tentor_kode', v.tentor_kode,
               'periode', v.periode,
               'sumber', v.sumber,
               'referensi', v.referensi,
               'status', v.status,
               'alasan', v.alasan,
               'nominal_awal', v.nominal_awal,
               'nominal_final', v.nominal_final
           ) order by v.sumber, v.referensi), '[]'::jsonb)
      into v_result
      from public.validasi_fee_tentor v
     where v.tentor_kode::text = p_tentor_kode
       and v.periode::date = p_periode;

    return v_result;
end;
$$;

revoke all on function public.validasi_fee_tentor_riwayat(text, date) from public, anon;
grant execute on function public.validasi_fee_tentor_riwayat(text, date) to authenticated;
