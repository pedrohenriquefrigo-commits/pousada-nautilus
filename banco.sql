-- Pousada Nautilus: banco do app de pedidos (Supabase). Pode rodar de novo sem perder dados.
create table if not exists public.docs (
  col text not null check (col in ('orders','closings','rooms','items','users')),
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  data jsonb,                       -- nulo = apagado
  updated_at timestamptz not null default clock_timestamp(),
  primary key (col, id));
create index if not exists docs_updated on public.docs (updated_at);
create table if not exists public.menu (id text primary key, name text not null, price numeric not null, opts text[]);
create table if not exists public.staff_key (id boolean primary key default true check (id), hash text not null); -- só o resumo da chave

insert into public.menu (id, name, price, opts) values
  ('fritas','Fritas',40,null),
  ('isca','Isca de peixe',80,null),
  ('pq','Pastel de queijo (6 uni.)',55,null),
  ('pc','Pastel de camarão (6 uni.)',90,null),
  ('cevc','Ceviche de camarão',115,null),
  ('cevl','Ceviche de camarão e lula',115,null),
  ('emp','Camarão empanado',160,null),
  ('alho','Camarão alho e óleo',170,null),
  ('lula','Lula a dorê',115,null),
  ('vieiras','Vieiras (12 unidades)',240,null),
  ('risoto','Risoto de camarão',270,null),
  ('moqueca','Moqueca de lula e camarão',270,null),
  ('espag','Espaguete de camarão',180,null),
  ('exec','Executivo',80,array['Peixe','Frango']),
  ('agua','Água',6,null),
  ('gas','Água com gás',7,null),
  ('refri','Refrigerante lata',10,null),
  ('suco','Suco natural',15,null),
  ('clata','Cerveja lata',12,null),
  ('clong','Cerveja longneck',18,null),
  ('caipi','Caipirinha',35,array['Limão','Maracujá','Abacaxi']),
  ('caipk','Caipiroska',35,array['Limão','Maracujá','Abacaxi']),
  ('batida','Batida',35,array['Coco','Maracujá']),
  ('esp','Espumante',135,null),
  ('tinto','Vinho tinto',135,null),
  ('branco','Vinho branco',135,null),
  ('caifa','Caipirinha Papagalia',35,array['Limão','3 Limões','Maracujá, Manjericão e Rapadura']),
  ('jorge','Jorge Amado',35,null),
  ('basil','Basil Smash',35,null),
  ('spritz','Spritz',35,array['Limoncello','Sabugueiro','Alkermes']),
  ('negroni','Negroni',40,null),
  ('boule','Boulevardier',40,null),
  ('sacole','Sacolé',12,null),
  ('cafe','Café da manhã',40,null)
on conflict (id) do update set name = excluded.name, price = excluded.price, opts = excluded.opts;

create or replace function public.touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before insert or update on public.docs for each row execute function public.touch();

create or replace function public.is_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff_key where hash = encode(sha256(convert_to(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-equipe', ''), 'utf8')), 'hex')) $$;

alter table public.docs enable row level security;
alter table public.menu enable row level security;   -- sem política: só as funções abaixo leem
alter table public.staff_key enable row level security;
drop policy if exists equipe on public.docs;
create policy equipe on public.docs for all to anon, authenticated using ((select public.is_staff())) with check ((select public.is_staff()));
drop policy if exists publico on public.docs;
create policy publico on public.docs for select to anon, authenticated using (col in ('rooms','items','users'));
revoke all on public.docs, public.menu, public.staff_key from anon, authenticated;
grant select, insert, update on public.docs to anon, authenticated; -- gravar só passa pela política da equipe

-- pedido do hóspede: confere tudo e usa o preço do banco, não o que veio do celular
create or replace function public.place_order(p_id text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare it jsonb; out jsonb := '[]'; m public.menu; o jsonb; q int; v text; rm int; gr int; agora numeric := floor(extract(epoch from clock_timestamp()) * 1000); hr numeric;
begin
  if exists (select 1 from public.docs where col = 'orders' and id = p_id) then return; end if;  -- reenvio do mesmo pedido
  if (select count(*) from public.docs where col = 'orders' and updated_at > now() - interval '1 minute') >= 60 then raise exception 'muitos pedidos agora'; end if;
  rm := (p ->> 'room')::int; gr := coalesce((p ->> 'group')::int, 0);
  if rm is null or not (rm between 3 and 6 or rm between 8 and 25 or rm in (101,102,701,702,901,902,903,904)) or gr not between 0 and 80 then raise exception 'quarto invalido'; end if;
  -- pedido feito sem internet chega depois: vale o horário do aparelho, se for dos últimos 3 dias
  hr := case when jsonb_typeof(p -> 'at') = 'number' then floor((p ->> 'at')::numeric) end;
  if hr is null or hr < agora - 259200000 or hr > agora then hr := agora; end if;
  if coalesce(p ->> 'code','') !~ '^[A-Z][0-9]{2}$' then raise exception 'codigo invalido'; end if;
  if jsonb_typeof(p -> 'items') is distinct from 'array' or jsonb_array_length(p -> 'items') not between 1 and 60 then raise exception 'itens invalidos'; end if;
  for it in select * from jsonb_array_elements(p -> 'items') loop
    select * into m from public.menu where id = it ->> 'id';
    if not found then raise exception 'item invalido'; end if;
    q := (it ->> 'q')::int; v := coalesce(it ->> 'v','');
    if q is null or q not between 1 and 99 then raise exception 'quantidade invalida'; end if;
    if (m.opts is null and v <> '') or (m.opts is not null and not (v = any (m.opts))) then raise exception 'opcao invalida'; end if;
    select data into o from public.docs where col = 'items' and id = m.id;
    if coalesce((o ->> 'off')::boolean, false) then raise exception 'item em falta'; end if;
    out := out || jsonb_build_object('id', m.id, 'name', m.name, 'v', v, 'q', q, 'price', coalesce((o ->> 'price')::numeric, m.price), 'ok', false);
    o := null;
  end loop;
  insert into public.docs (col, id, data) values ('orders', p_id, jsonb_build_object('code', p ->> 'code', 'who', left(coalesce(p ->> 'who',''), 60),
    'room', rm, 'group', gr, 'items', out, 'note', left(coalesce(p ->> 'note',''), 400), 'status', 'novo', 'at', hr));
end $$;

create or replace function public.add_user(p_id text, p_name text) returns void language plpgsql security definer set search_path = '' as $$
declare n text := btrim(regexp_replace(coalesce(p_name,''), '\s+', ' ', 'g'));
begin
  if length(n) not between 2 and 40 then raise exception 'nome invalido'; end if;
  if (select count(*) from public.docs where col = 'users' and data is not null) >= 300 then raise exception 'lista cheia'; end if;
  if exists (select 1 from public.docs where col = 'users' and data is not null and lower(data ->> 'name') = lower(n)) then raise exception 'nome repetido'; end if;
  insert into public.docs (col, id, data) values ('users', p_id, jsonb_build_object('name', n, 'at', floor(extract(epoch from clock_timestamp()) * 1000)));
end $$;

create or replace function public.codes_today() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(distinct data ->> 'code'), '[]') from public.docs where col = 'orders' and data ->> 'code' <> ''
    and (data ->> 'at')::numeric >= extract(epoch from date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') * 1000 $$;

revoke execute on function public.touch(), public.is_staff(), public.place_order(text, jsonb), public.add_user(text, text), public.codes_today() from public;
grant execute on function public.is_staff(), public.place_order(text, jsonb), public.add_user(text, text), public.codes_today() to anon, authenticated;
