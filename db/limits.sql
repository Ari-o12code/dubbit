-- Daily caps for Dubbit's paid services. Run once in a Supabase project.
-- Then make the secret in Vault and store its hash:
--   do $$ declare s text := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
--   begin perform vault.create_secret(s, 'dubbit_secret');
--   insert into dubbit.config (id, secret_hash) values (1, encode(sha256(convert_to(s, 'UTF8')), 'hex')); end $$;
create schema if not exists dubbit;
revoke all on schema dubbit from public, anon, authenticated;

create table dubbit.services (
  service text primary key,
  enabled boolean not null default true,
  visitor_cap integer not null check (visitor_cap >= 0),
  total_cap integer not null check (total_cap >= 0)
);
comment on table dubbit.services is 'Daily caps per paid service. Set enabled to false to switch one off at once.';

create table dubbit.usage (
  day date not null,
  service text not null references dubbit.services (service),
  visitor text not null,
  units integer not null default 0,
  primary key (day, service, visitor)
);

create table dubbit.config (
  id integer primary key check (id = 1),
  secret_hash text not null
);

alter table dubbit.services enable row level security;
alter table dubbit.usage enable row level security;
alter table dubbit.config enable row level security;

insert into dubbit.services (service, visitor_cap, total_cap) values
  ('translate', 40, 600),
  ('speech', 400, 3000),
  ('upload', 1500, 15000),
  ('compress', 4, 30);

create or replace function public.dubbit_take(p_secret text, p_service text, p_visitor text, p_units integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s dubbit.services%rowtype;
  d date := (now() at time zone 'utc')::date;
  total integer;
  mine integer;
begin
  if p_secret is null or not exists (
    select 1 from dubbit.config
    where id = 1 and secret_hash = encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')
  ) then
    return 'denied';
  end if;
  if p_units = 0 then return 'ready'; end if;
  if p_units is null or p_units < 1 or p_units > 1000 or p_visitor is null or length(p_visitor) > 64 then
    return 'denied';
  end if;

  select * into s from dubbit.services where service = p_service for update;
  if not found then return 'denied'; end if;
  if not s.enabled then return 'off'; end if;

  select coalesce(sum(units), 0) into total from dubbit.usage where day = d and service = p_service;
  if total + p_units > s.total_cap then return 'total'; end if;

  select coalesce(max(units), 0) into mine from dubbit.usage where day = d and service = p_service and visitor = p_visitor;
  if mine + p_units > s.visitor_cap then return 'visitor'; end if;

  insert into dubbit.usage (day, service, visitor, units) values (d, p_service, p_visitor, p_units)
  on conflict (day, service, visitor) do update set units = dubbit.usage.units + excluded.units;

  if random() < 0.01 then
    delete from dubbit.usage where day < d - 7;
  end if;
  return 'ok';
end;
$$;

revoke all on function public.dubbit_take(text, text, text, integer) from public, authenticated;
grant execute on function public.dubbit_take(text, text, text, integer) to anon;
