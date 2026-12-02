-- 배포된 RPC의 참조 스키마. 앱은 배포할 때 이 파일을 실행하지 않는다.
begin;

create table public.cc_doc (
  key text primary key,
  body text not null,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

create table public.cc_secret (
  id int primary key check (id = 1),
  secret text not null
);

alter table public.cc_doc enable row level security;
alter table public.cc_secret enable row level security;
revoke all on table public.cc_doc, public.cc_secret from public, anon, authenticated;

-- 새 환경에서만 아래 자리표시자를 서버의 COFFEECHAT_DB_SECRET 값으로 교체해 등록한다.
-- insert into public.cc_secret (id, secret) values (1, '<COFFEECHAT_DB_SECRET>');

create function public.cc_check(p_secret text)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.cc_secret where id = 1 and secret = p_secret) then
    raise exception 'Invalid storage secret' using errcode = '42501';
  end if;
end;
$$;

create function public.cc_read(p_secret text, p_key text)
returns table (body text, version bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.cc_check(p_secret);
  return query select d.body, d.version from public.cc_doc as d where d.key = p_key;
end;
$$;

create function public.cc_cas(p_secret text, p_key text, p_version bigint, p_body text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.cc_check(p_secret);
  if p_version is null then
    insert into public.cc_doc (key, body) values (p_key, p_body)
    on conflict (key) do nothing;
  else
    update public.cc_doc set body = p_body, version = version + 1, updated_at = now()
    where key = p_key and version = p_version;
  end if;
  return found;
end;
$$;

revoke all on function public.cc_check(text), public.cc_read(text, text),
  public.cc_cas(text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.cc_read(text, text), public.cc_cas(text, text, bigint, text)
  to anon, authenticated;

commit;
