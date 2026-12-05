-- ALLES IN EINEM: Datenbank einrichten + Testdaten. Komplett kopieren und im Supabase SQL Editor ausführen.
-- Achtung: Erneutes Ausführen löscht alle Daten und legt die Testdaten neu an.

-- Korfu Törn App: komplette Datenbank-Einrichtung für Supabase.
-- Einmal im Supabase SQL Editor ausführen. Mehrfaches Ausführen setzt ALLES zurück
-- (Testdaten werden neu angelegt).

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- alte Versionen der öffentlichen Funktionen entfernen (für erneutes Ausführen)
drop function if exists public.api_ping(), public.api_check_code(text), public.api_names(text),
  public.api_login(text,text,text), public.api_register(text,text,text), public.api_logout(text),
  public.api_photo(text,int), public.api_state(text,bigint), public.api_act(text,text,jsonb);

drop schema if exists korfu cascade;
create schema korfu;
revoke all on schema korfu from public;

-- ---------------------------------------------------------------- Tabellen
create table korfu.trip (
  id int primary key default 1 check (id = 1),
  s jsonb not null,
  code_hash text not null,
  rev bigint not null default 1
);

create table korfu.boats (
  id serial primary key,
  name text not null unique,
  type text not null default '',
  color text not null default '#2bb3c0',
  sort int not null default 0,
  skipper_id int,
  quiz int not null default 0
);

create table korfu.people (
  id serial primary key,
  name text not null,
  pin_hash text not null,
  boat_id int references korfu.boats on delete set null,
  is_admin boolean not null default false,
  is_orga boolean not null default false,
  rsvp text check (rsvp in ('ja','vielleicht','nein')),
  crew_sent boolean not null default false,
  paid jsonb not null default '{}',
  done jsonb not null default '{}',
  pack int[] not null default '{}',
  acc jsonb,
  fails int not null default 0,
  locked_until timestamptz,
  must_change boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen timestamptz
);
create unique index people_name_ci on korfu.people (lower(name));
alter table korfu.boats add foreign key (skipper_id) references korfu.people on delete set null;

create table korfu.sessions (
  hash text primary key,
  person_id int not null references korfu.people on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create table korfu.news (
  id serial primary key,
  at timestamptz not null default now(),
  text text not null,
  boat_id int references korfu.boats on delete cascade,
  author_id int references korfu.people on delete set null
);

create table korfu.items (
  id serial primary key,
  boat_id int not null references korfu.boats on delete cascade,
  text text not null,
  qty text not null default '',
  buyer_id int references korfu.people on delete set null,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create table korfu.wishes (
  id serial primary key,
  text text not null,
  author_id int references korfu.people on delete set null,
  created_at timestamptz not null default now()
);
create table korfu.wish_votes (
  wish_id int references korfu.wishes on delete cascade,
  person_id int references korfu.people on delete cascade,
  primary key (wish_id, person_id)
);

create table korfu.duties (
  boat_id int references korfu.boats on delete cascade,
  role text not null,
  person_id int references korfu.people on delete cascade,
  primary key (boat_id, role)
);

create table korfu.challenges (
  id serial primary key,
  title text not null,
  created_at timestamptz not null default now()
);
create table korfu.entries (
  id serial primary key,
  challenge_id int not null references korfu.challenges on delete cascade,
  boat_id int not null references korfu.boats on delete cascade,
  caption text not null default '',
  img text,
  hue int,
  by_id int references korfu.people on delete set null,
  at timestamptz not null default now(),
  unique (challenge_id, boat_id)
);
create table korfu.challenge_votes (
  challenge_id int references korfu.challenges on delete cascade,
  person_id int references korfu.people on delete cascade,
  boat_id int not null references korfu.boats on delete cascade,
  primary key (challenge_id, person_id)
);

create table korfu.awards (
  id serial primary key,
  title text not null,
  created_at timestamptz not null default now()
);
create table korfu.award_votes (
  award_id int references korfu.awards on delete cascade,
  voter_id int references korfu.people on delete cascade,
  nominee_id int not null references korfu.people on delete cascade,
  primary key (award_id, voter_id)
);

create table korfu.logs (
  id serial primary key,
  boat_id int not null references korfu.boats on delete cascade,
  day date not null,
  nm numeric not null default 0,
  place text not null
);

create table korfu.push_subs (
  id serial primary key,
  person_id int not null references korfu.people on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create table korfu.keys (
  id int primary key default 1 check (id = 1),
  vapid jsonb not null
);

-- Niemand außer den Funktionen unten darf an die Tabellen.
revoke all on all tables in schema korfu from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema korfu from anon, authenticated';
    execute 'revoke all on schema korfu from anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------- Hilfsfunktionen
create function korfu.fail(msg text) returns void language plpgsql as $$
begin raise exception using message = msg, errcode = 'P0001'; end $$;

create function korfu.bump() returns void language sql as $$
  update korfu.trip set rev = rev + 1 where id = 1;
$$;

create function korfu.hash_pin(pin text) returns text language sql as $$
  select extensions.crypt(pin, extensions.gen_salt('bf', 8));
$$;

create function korfu.check_pin(pin text, h text) returns boolean language sql as $$
  select h = extensions.crypt(pin, h);
$$;

create function korfu.check_code(code text) returns boolean language sql as $$
  select korfu.check_pin(upper(regexp_replace(coalesce(code,''), '\s+', '', 'g')), code_hash) from korfu.trip where id = 1;
$$;

create function korfu.new_session(pid int) returns text language plpgsql as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into korfu.sessions(hash, person_id) values (encode(extensions.digest(t, 'sha256'), 'hex'), pid);
  delete from korfu.sessions where person_id = pid and last_seen < now() - interval '365 days';
  return t;
end $$;

-- Liefert die angemeldete Person oder bricht ab.
create function korfu.me(token text) returns korfu.people language plpgsql as $$
declare p korfu.people; h text := encode(extensions.digest(coalesce(token,''), 'sha256'), 'hex');
begin
  select pp.* into p from korfu.sessions s join korfu.people pp on pp.id = s.person_id where s.hash = h;
  if not found then perform korfu.fail('Bitte neu anmelden.'); end if;
  update korfu.sessions set last_seen = now() where hash = h and last_seen < now() - interval '10 minutes';
  update korfu.people set last_seen = now() where id = p.id and (last_seen is null or last_seen < now() - interval '10 minutes');
  return p;
end $$;

create function korfu.is_skipper(pid int) returns boolean language sql stable as $$
  select exists (select 1 from korfu.boats where skipper_id = pid);
$$;

-- Darf Zahlungen, Zusagen und Crewdaten-Status aller sehen
create function korfu.privileged(p korfu.people) returns boolean language sql stable as $$
  select p.is_orga or p.is_admin or korfu.is_skipper(p.id);
$$;

create function korfu.valid_name(n text) returns text language plpgsql as $$
begin
  n := regexp_replace(trim(coalesce(n,'')), '\s+', ' ', 'g');
  if length(n) < 2 or length(n) > 30 then perform korfu.fail('Der Name muss 2 bis 30 Zeichen haben.'); end if;
  return n;
end $$;

create function korfu.valid_pin(pin text) returns void language plpgsql as $$
begin
  if coalesce(pin,'') !~ '^\d{4,6}$' then perform korfu.fail('Die PIN muss aus 4 bis 6 Ziffern bestehen.'); end if;
  if pin ~ '^(\d)\1+$' or pin in ('1234','12345','123456','4321','654321') then
    perform korfu.fail('Bitte eine weniger leicht zu ratende PIN wählen.');
  end if;
end $$;

create function korfu.txt(v text, maxlen int) returns text language plpgsql as $$
begin
  v := trim(coalesce(v,''));
  if v = '' then perform korfu.fail('Bitte etwas eingeben.'); end if;
  if length(v) > maxlen then perform korfu.fail('Der Text ist zu lang (höchstens ' || maxlen || ' Zeichen).'); end if;
  return v;
end $$;

-- ---------------------------------------------------------------- Öffentliche API
create function public.api_ping() returns text language sql security definer set search_path = korfu, public as $$
  select 'ok'::text;
$$;

create function public.api_check_code(code text) returns boolean
language plpgsql security definer set search_path = korfu, public as $$
begin
  perform pg_sleep(0.3);
  return korfu.check_code(code);
end $$;

create function public.api_names(code text) returns json
language plpgsql security definer set search_path = korfu, public as $$
begin
  if not korfu.check_code(code) then perform pg_sleep(0.5); perform korfu.fail('Gruppen-Code stimmt nicht.'); end if;
  return (select coalesce(json_agg(name order by lower(name)), '[]') from korfu.people);
end $$;

create function public.api_login(code text, name text, pin text) returns json
language plpgsql security definer set search_path = korfu, public as $$
declare p korfu.people;
begin
  if not korfu.check_code(code) then perform pg_sleep(0.5); return json_build_object('error','Gruppen-Code stimmt nicht.'); end if;
  select * into p from korfu.people where lower(people.name) = lower(trim(api_login.name));
  if not found then return json_build_object('error','Diesen Namen gibt es nicht. Bist du schon registriert?'); end if;
  if p.locked_until is not null and p.locked_until > now() then
    return json_build_object('error', 'Zu viele falsche Versuche. Gesperrt bis ' ||
      to_char(p.locked_until at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr. Die Orga oder Marcel kann dich entsperren.');
  end if;
  if not korfu.check_pin(coalesce(pin,''), p.pin_hash) then
    update korfu.people set fails = case when fails + 1 >= 5 then 0 else fails + 1 end,
      locked_until = case when fails + 1 >= 5 then now() + interval '15 minutes' else null end
    where id = p.id;
    if p.fails + 1 >= 5 then
      return json_build_object('error','Fünfmal falsch. Anmeldung für 15 Minuten gesperrt.');
    end if;
    return json_build_object('error','PIN falsch. Noch ' || (5 - p.fails - 1) || case when p.fails = 3 then ' Versuch.' else ' Versuche.' end);
  end if;
  update korfu.people set fails = 0, locked_until = null where id = p.id;
  return json_build_object('token', korfu.new_session(p.id));
end $$;

create function public.api_register(code text, name text, pin text) returns json
language plpgsql security definer set search_path = korfu, public as $$
declare n text; b int; pid int;
begin
  if not korfu.check_code(code) then perform pg_sleep(0.5); perform korfu.fail('Gruppen-Code stimmt nicht.'); end if;
  n := korfu.valid_name(name);
  perform korfu.valid_pin(pin);
  if exists (select 1 from korfu.people where lower(people.name) = lower(n)) then
    perform korfu.fail('Diesen Namen gibt es schon. Bitte z. B. mit Nachnamen-Initial ergänzen.');
  end if;
  if (select count(*) from korfu.people) >= 60 then perform korfu.fail('Die Reise ist voll. Bitte melde dich bei der Orga.'); end if;
  select bo.id into b from korfu.boats bo left join korfu.people pp on pp.boat_id = bo.id
    group by bo.id, bo.sort order by count(pp.id), bo.sort limit 1;
  insert into korfu.people(name, pin_hash, boat_id) values (n, korfu.hash_pin(pin), b) returning id into pid;
  perform korfu.bump();
  return json_build_object('token', korfu.new_session(pid));
end $$;

create function public.api_logout(token text) returns void
language sql security definer set search_path = korfu, public as $$
  delete from korfu.sessions where hash = encode(extensions.digest(coalesce(token,''), 'sha256'), 'hex');
$$;

create function public.api_photo(token text, entry int) returns text
language plpgsql security definer set search_path = korfu, public as $$
begin
  perform korfu.me(token);
  return (select img from korfu.entries where id = entry);
end $$;

create function public.api_state(token text, known bigint default 0) returns json
language plpgsql security definer set search_path = korfu, public as $$
declare p korfu.people; priv boolean; r bigint; res json; first_dep int;
begin
  p := korfu.me(token);
  select rev into r from korfu.trip where id = 1;
  if known = r then return json_build_object('rev', r, 'same', true); end if;
  priv := korfu.privileged(p);
  select id into first_dep from korfu.people where paid ? 'dep' order by (paid->>'dep')::timestamptz, id limit 1;
  select json_build_object(
    'rev', r,
    'me', json_build_object('id', p.id, 'name', p.name, 'boat', p.boat_id, 'admin', p.is_admin, 'orga', p.is_orga,
           'skipper', korfu.is_skipper(p.id), 'priv', priv, 'must_change', p.must_change,
           'rsvp', p.rsvp, 'crew_sent', p.crew_sent, 'paid', p.paid, 'done', p.done, 'pack', to_json(p.pack),
           'first_pay', first_dep = p.id,
           'push', (select count(*) from korfu.push_subs where person_id = p.id)),
    'trip', (select s from korfu.trip where id = 1),
    'boats', (select json_agg(json_build_object('id', id, 'name', name, 'type', type, 'color', color,
              'skipper', skipper_id, 'quiz', quiz) order by sort, id) from korfu.boats),
    'yes', (select count(*) from korfu.people where rsvp = 'ja'),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'boat', x.boat_id, 'acc', x.acc)
              || case when priv then jsonb_build_object('rsvp', x.rsvp, 'paid', x.paid, 'crew_sent', x.crew_sent, 'orga', x.is_orga)
                 else '{}'::jsonb end
              || case when p.is_admin then jsonb_build_object('admin', x.is_admin, 'locked', x.locked_until > now(),
                   'must_change', x.must_change, 'seen', x.last_seen, 'push', (select count(*) from korfu.push_subs ps where ps.person_id = x.id))
                 else '{}'::jsonb end
              order by lower(x.name)), '[]') from korfu.people x),
    'news', (select coalesce(json_agg(json_build_object('id', n.id, 'at', n.at, 'text', n.text, 'boat', n.boat_id,
              'by', (select name from korfu.people where id = n.author_id), 'by_id', n.author_id) order by n.at desc), '[]')
             from (select * from korfu.news where boat_id is null or boat_id = p.boat_id or p.is_admin or p.is_orga
                   order by at desc limit 60) n),
    'items', (select coalesce(json_agg(json_build_object('id', i.id, 'boat', i.boat_id, 'text', i.text, 'qty', i.qty,
              'buyer', i.buyer_id, 'done', i.done) order by i.created_at, i.id), '[]') from korfu.items i),
    'wishes', (select coalesce(json_agg(json_build_object('id', w.id, 'text', w.text, 'by', w.author_id,
              'votes', (select coalesce(json_agg(person_id), '[]') from korfu.wish_votes v where v.wish_id = w.id))
              order by w.created_at), '[]') from korfu.wishes w),
    'duties', (select coalesce(json_object_agg(boat_id || ':' || role, person_id), '{}') from korfu.duties),
    'challenges', (select coalesce(json_agg(json_build_object('id', c.id, 'title', c.title,
              'entries', (select coalesce(json_agg(json_build_object('id', e.id, 'boat', e.boat_id, 'caption', e.caption,
                          'img', e.img is not null, 'hue', e.hue, 'v', md5(coalesce(e.img,''))::text)), '[]')
                          from korfu.entries e where e.challenge_id = c.id),
              'votes', (select coalesce(json_object_agg(boat_id, n), '{}') from
                          (select boat_id, count(*) n from korfu.challenge_votes cv where cv.challenge_id = c.id group by boat_id) t),
              'voters', (select count(*) from korfu.challenge_votes cv where cv.challenge_id = c.id),
              'mine', (select boat_id from korfu.challenge_votes cv where cv.challenge_id = c.id and cv.person_id = p.id))
              order by c.created_at, c.id), '[]') from korfu.challenges c),
    'awards', (select coalesce(json_agg(json_build_object('id', a.id, 'title', a.title,
              'voters', (select count(*) from korfu.award_votes av where av.award_id = a.id),
              'mine', (select nominee_id from korfu.award_votes av where av.award_id = a.id and av.voter_id = p.id),
              'result', case when coalesce(((select s from korfu.trip)->>'awards_open')::boolean, false) then
                 (select coalesce(json_agg(json_build_object('id', nominee_id, 'n', n) order by n desc), '[]') from
                   (select nominee_id, count(*) n from korfu.award_votes av where av.award_id = a.id group by nominee_id) t)
                 else null end)
              order by a.created_at, a.id), '[]') from korfu.awards a),
    'logs', (select coalesce(json_agg(json_build_object('id', id, 'boat', boat_id, 'day', day, 'nm', nm, 'place', place)
              order by day, id), '[]') from korfu.logs)
  ) into res;
  return res;
end $$;

-- Alle Änderungen laufen hier durch. Jede Aktion prüft die Rechte selbst.
create function public.api_act(token text, kind text, a jsonb default '{}') returns json
language plpgsql security definer set search_path = korfu, public as $$
declare
  p korfu.people;
  priv boolean;
  sk_boat int;          -- Boot, dessen Skipper ich bin
  x int; y int; t text; v jsonb; tmp text;
  roles text[] := array['co','buy','cook','cash','log'];
begin
  p := korfu.me(token);
  priv := korfu.privileged(p);
  select id into sk_boat from korfu.boats where skipper_id = p.id limit 1;

  if p.must_change and kind <> 'pin' then perform korfu.fail('Bitte zuerst eine neue PIN festlegen.'); end if;

  case kind
  -- ---------- eigene Daten
  when 'rsvp' then
    if a->>'v' not in ('ja','vielleicht','nein') then perform korfu.fail('Ungültige Antwort.'); end if;
    update korfu.people set rsvp = a->>'v' where id = p.id;
  when 'done' then
    if a->>'k' not in ('fly') then perform korfu.fail('Unbekannter Punkt.'); end if;
    update korfu.people set done = case when coalesce((a->>'on')::boolean, true)
      then done || jsonb_build_object(a->>'k', now()) else done - (a->>'k') end where id = p.id;
  when 'crew_sent' then
    update korfu.people set crew_sent = coalesce((a->>'on')::boolean, false) where id = p.id;
  when 'pack' then
    x := (a->>'i')::int;
    if x < 0 or x > 99 then perform korfu.fail('Ungültig.'); end if;
    update korfu.people set pack = case when coalesce((a->>'on')::boolean, false)
      then (select array_agg(distinct e order by e) from unnest(pack || x) e)
      else array_remove(pack, x) end where id = p.id;
  when 'acc' then
    v := jsonb_build_object('pre', a->'pre', 'post', a->'post');
    if jsonb_typeof(v->'pre') not in ('null','array') or jsonb_typeof(v->'post') not in ('null','array') then
      perform korfu.fail('Ungültiger Zeitraum.'); end if;
    if (v->'pre' <> 'null' and (v->'pre'->>0)::date > (v->'pre'->>1)::date)
       or (v->'post' <> 'null' and (v->'post'->>0)::date > (v->'post'->>1)::date) then
      perform korfu.fail('„von“ muss vor „bis“ liegen.'); end if;
    update korfu.people set acc = v where id = p.id;
  when 'pin' then
    if not korfu.check_pin(coalesce(a->>'old',''), p.pin_hash) then perform korfu.fail('Die bisherige PIN stimmt nicht.'); end if;
    perform korfu.valid_pin(a->>'new');
    update korfu.people set pin_hash = korfu.hash_pin(a->>'new'), must_change = false where id = p.id;
    delete from korfu.sessions where person_id = p.id
      and hash <> encode(extensions.digest(token, 'sha256'), 'hex');
  when 'push_sub' then
    insert into korfu.push_subs(person_id, endpoint, p256dh, auth)
      values (p.id, korfu.txt(a->>'endpoint', 1000), korfu.txt(a->>'p256dh', 200), korfu.txt(a->>'auth', 100))
      on conflict (endpoint) do update set person_id = excluded.person_id, p256dh = excluded.p256dh, auth = excluded.auth;
  when 'push_unsub' then
    delete from korfu.push_subs where person_id = p.id and (endpoint = a->>'endpoint' or a->>'endpoint' is null);

  -- ---------- Einkaufsliste (nur eigenes Boot)
  when 'item_add' then
    if p.boat_id is null then perform korfu.fail('Du bist noch keinem Boot zugeteilt.'); end if;
    if (select count(*) from korfu.items where boat_id = p.boat_id) >= 300 then perform korfu.fail('Die Liste ist voll.'); end if;
    insert into korfu.items(boat_id, text, qty) values (p.boat_id, korfu.txt(a->>'text', 80), left(trim(coalesce(a->>'qty','')), 20));
  when 'item_tpl' then
    if p.boat_id is null then perform korfu.fail('Du bist noch keinem Boot zugeteilt.'); end if;
    insert into korfu.items(boat_id, text)
      select p.boat_id, e from jsonb_array_elements_text((select s->'shopping' from korfu.trip)) e
      where not exists (select 1 from korfu.items i where i.boat_id = p.boat_id and lower(i.text) = lower(e));
  when 'item_done', 'item_take', 'item_del' then
    select boat_id, coalesce(buyer_id, 0) into x, y from korfu.items where id = (a->>'id')::int;
    if x is null or x is distinct from p.boat_id then perform korfu.fail('Nur die Liste deines eigenen Boots kannst du ändern.'); end if;
    if kind = 'item_done' then
      update korfu.items set done = coalesce((a->>'on')::boolean, false) where id = (a->>'id')::int;
    elsif kind = 'item_take' then
      update korfu.items set buyer_id = case when buyer_id = p.id then null else p.id end where id = (a->>'id')::int;
    else
      delete from korfu.items where id = (a->>'id')::int;
    end if;

  -- ---------- Mitteilungen
  when 'news' then
    if coalesce((a->>'boat')::boolean, false) then
      if sk_boat is null then perform korfu.fail('Nur Skipper schreiben an ihre Crew.'); end if;
      insert into korfu.news(text, boat_id, author_id) values (korfu.txt(a->>'text', 500), sk_boat, p.id) returning id into x;
    else
      if not (sk_boat is not null or p.is_orga or p.is_admin) then perform korfu.fail('Nur Skipper und Orga schreiben an alle.'); end if;
      insert into korfu.news(text, author_id) values (korfu.txt(a->>'text', 500), p.id) returning id into x;
    end if;
    perform korfu.bump();
    return json_build_object('news_id', x, 'state', public.api_state(token, 0));
  when 'news_del' then
    delete from korfu.news where id = (a->>'id')::int and (author_id = p.id or p.is_admin);

  -- ---------- Routenwünsche
  when 'wish' then
    if (select count(*) from korfu.wishes) >= 200 then perform korfu.fail('Es gibt schon sehr viele Wünsche.'); end if;
    insert into korfu.wishes(text, author_id) values (korfu.txt(a->>'text', 120), p.id) returning id into x;
    insert into korfu.wish_votes values (x, p.id);
  when 'wish_vote' then
    x := (a->>'id')::int;
    if exists (select 1 from korfu.wish_votes where wish_id = x and person_id = p.id) then
      delete from korfu.wish_votes where wish_id = x and person_id = p.id;
    elsif exists (select 1 from korfu.wishes where id = x) then
      insert into korfu.wish_votes values (x, p.id);
    end if;
  when 'wish_del' then
    delete from korfu.wishes where id = (a->>'id')::int and (author_id = p.id or sk_boat is not null or p.is_admin);

  -- ---------- Aufgaben an Bord (Skipper des Boots)
  when 'duty' then
    if sk_boat is null then perform korfu.fail('Aufgaben vergibt der Skipper.'); end if;
    if not (a->>'role' = any(roles)) then perform korfu.fail('Unbekannte Aufgabe.'); end if;
    if coalesce(a->>'person','') = '' then
      delete from korfu.duties where boat_id = sk_boat and role = a->>'role';
    else
      if not exists (select 1 from korfu.people where id = (a->>'person')::int and boat_id = sk_boat) then
        perform korfu.fail('Diese Person ist nicht in deiner Crew.'); end if;
      insert into korfu.duties values (sk_boat, a->>'role', (a->>'person')::int)
        on conflict (boat_id, role) do update set person_id = excluded.person_id;
    end if;

  -- ---------- Zahlungen (nur Reise-Orga)
  when 'paid' then
    if not p.is_orga then perform korfu.fail('Zahlungen hakt nur die Reise-Orga ab.'); end if;
    if a->>'k' not in ('dep','rest') then perform korfu.fail('Ungültig.'); end if;
    update korfu.people set paid = case when coalesce((a->>'on')::boolean, false)
      then paid || jsonb_build_object(a->>'k', now()) else paid - (a->>'k') end
      where id = (a->>'id')::int;

  -- ---------- Wertung
  when 'cvote' then
    x := (a->>'id')::int; y := (a->>'boat')::int;
    if y = p.boat_id then perform korfu.fail('Fürs eigene Boot kannst du nicht stimmen.'); end if;
    if exists (select 1 from korfu.challenge_votes where challenge_id = x and person_id = p.id and boat_id = y) then
      delete from korfu.challenge_votes where challenge_id = x and person_id = p.id;
    else
      if not exists (select 1 from korfu.entries where challenge_id = x and boat_id = y) then
        perform korfu.fail('Dieses Boot hat noch kein Foto eingereicht.'); end if;
      insert into korfu.challenge_votes values (x, p.id, y)
        on conflict (challenge_id, person_id) do update set boat_id = excluded.boat_id;
    end if;
  when 'entry' then
    if p.boat_id is null then perform korfu.fail('Du bist noch keinem Boot zugeteilt.'); end if;
    t := a->>'img';
    if t is null or t !~ '^data:image/(jpeg|png|webp);base64,' or length(t) > 400000 then
      perform korfu.fail('Das Foto ist zu groß oder ungültig.'); end if;
    insert into korfu.entries(challenge_id, boat_id, caption, img, by_id)
      values ((a->>'id')::int, p.boat_id, left(trim(coalesce(a->>'caption', 'Foto von ' || p.name)), 80), t, p.id)
      on conflict (challenge_id, boat_id) do update set caption = excluded.caption, img = excluded.img,
        by_id = excluded.by_id, at = now();
  when 'challenge' then
    if not priv then perform korfu.fail('Challenges legen Skipper und Orga an.'); end if;
    insert into korfu.challenges(title) values (korfu.txt(a->>'title', 60));
  when 'challenge_del' then
    if not p.is_admin then perform korfu.fail('Nur der App-Admin.'); end if;
    delete from korfu.challenges where id = (a->>'id')::int;
  when 'award_vote' then
    x := (a->>'id')::int;
    if coalesce(a->>'person','') = '' then
      delete from korfu.award_votes where award_id = x and voter_id = p.id;
    else
      if (a->>'person')::int = p.id then perform korfu.fail('Du kannst nicht für dich selbst stimmen.'); end if;
      insert into korfu.award_votes values (x, p.id, (a->>'person')::int)
        on conflict (award_id, voter_id) do update set nominee_id = excluded.nominee_id;
    end if;
  when 'award' then
    if not priv then perform korfu.fail('Awards legen Skipper und Orga an.'); end if;
    insert into korfu.awards(title) values (korfu.txt(a->>'title', 60));
  when 'award_del' then
    if not p.is_admin then perform korfu.fail('Nur der App-Admin.'); end if;
    delete from korfu.awards where id = (a->>'id')::int;
  when 'awards_open' then
    if not (p.is_admin or p.is_orga) then perform korfu.fail('Nur Orga oder App-Admin.'); end if;
    update korfu.trip set s = s || jsonb_build_object('awards_open', coalesce((a->>'on')::boolean, false));
  when 'log' then
    if sk_boat is null then perform korfu.fail('Das Tageslog tragen die Skipper ein.'); end if;
    insert into korfu.logs(boat_id, day, nm, place)
      values (sk_boat, (a->>'day')::date, greatest(0, least(200, coalesce(nullif(replace(a->>'nm', ',', '.'), '')::numeric, 0))),
              korfu.txt(a->>'place', 60));
  when 'log_del' then
    delete from korfu.logs where id = (a->>'id')::int and boat_id = sk_boat;
  when 'quiz' then
    if not (p.is_admin or p.is_orga) then perform korfu.fail('Nur Orga oder App-Admin.'); end if;
    update korfu.boats set quiz = greatest(0, quiz + (a->>'d')::int) where id = (a->>'boat')::int;

  -- ---------- Orga und Admin
  when 'move' then
    if not (p.is_orga or p.is_admin) then perform korfu.fail('Boote teilt die Orga zu.'); end if;
    if exists (select 1 from korfu.boats where skipper_id = (a->>'id')::int) then perform korfu.fail('Skipper bleiben auf ihrem Boot.'); end if;
    update korfu.people set boat_id = (a->>'boat')::int where id = (a->>'id')::int;
    delete from korfu.duties where person_id = (a->>'id')::int;
  when 'pin_reset' then
    if not p.is_admin then perform korfu.fail('PINs setzt nur der App-Admin zurück.'); end if;
    tmp := lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');
    update korfu.people set pin_hash = korfu.hash_pin(tmp), must_change = true, fails = 0, locked_until = null
      where id = (a->>'id')::int;
    delete from korfu.sessions where person_id = (a->>'id')::int;
    perform korfu.bump();
    return json_build_object('pin', tmp, 'state', public.api_state(token, 0));
  when 'unlock' then
    if not (p.is_admin or p.is_orga) then perform korfu.fail('Nur Orga oder App-Admin.'); end if;
    update korfu.people set fails = 0, locked_until = null where id = (a->>'id')::int;
  when 'person_del' then
    if not p.is_admin then perform korfu.fail('Konten löscht nur der App-Admin.'); end if;
    if (a->>'id')::int = p.id then perform korfu.fail('Du kannst dich nicht selbst löschen.'); end if;
    delete from korfu.people where id = (a->>'id')::int;
  when 'role' then
    if not p.is_admin then perform korfu.fail('Rollen vergibt nur der App-Admin.'); end if;
    if a->>'r' = 'orga' then
      update korfu.people set is_orga = coalesce((a->>'on')::boolean, false) where id = (a->>'id')::int;
    elsif a->>'r' = 'admin' then
      if (a->>'id')::int = p.id and not coalesce((a->>'on')::boolean, false) then
        perform korfu.fail('Du kannst dir die Admin-Rolle nicht selbst nehmen.'); end if;
      update korfu.people set is_admin = coalesce((a->>'on')::boolean, false) where id = (a->>'id')::int;
    elsif a->>'r' = 'skipper' then
      -- a.boat = Boot, a.id = neue Skipperin / neuer Skipper
      update korfu.boats set skipper_id = (a->>'id')::int where id = (a->>'boat')::int;
      update korfu.people set boat_id = (a->>'boat')::int where id = (a->>'id')::int;
    else perform korfu.fail('Unbekannte Rolle.');
    end if;
  when 'trip' then
    if not (p.is_admin or p.is_orga) then perform korfu.fail('Reisedaten ändern Orga und App-Admin.'); end if;
    v := a->'s';
    if jsonb_typeof(v) <> 'object' or length(v::text) > 20000 then perform korfu.fail('Ungültige Daten.'); end if;
    -- nur bekannte Felder übernehmen
    update korfu.trip set s = s || (select coalesce(jsonb_object_agg(k, v->k), '{}') from jsonb_object_keys(v) k
      where k in ('name','start','end','port','charter','persons','bordkasse','iban','holder','purpose','splid',
                  'deadlines','infos','route','emergency'));
    if coalesce(trim(a->>'code'), '') <> '' then
      if length(trim(a->>'code')) < 6 then perform korfu.fail('Der Gruppen-Code braucht mindestens 6 Zeichen.'); end if;
      update korfu.trip set code_hash = korfu.hash_pin(upper(trim(a->>'code')));
    end if;
  when 'noop' then
    null;
  else
    perform korfu.fail('Unbekannte Aktion.');
  end case;

  perform korfu.bump();
  return json_build_object('state', public.api_state(token, 0));
end $$;

-- ---------------------------------------------------------------- Für den Push-Dienst (nur Server)
-- Liefert Empfänger und Text. Prüft die Rechte des Absenders.
create function korfu.push_plan(token text, kind text, ref int) returns json
language plpgsql security definer set search_path = korfu, public as $$
declare p korfu.people; n korfu.news; ids int[]; title text; body text; tr jsonb; share numeric;
begin
  p := korfu.me(token);
  select s into tr from korfu.trip;
  if kind = 'news' then
    select * into n from korfu.news where id = ref and author_id = p.id and at > now() - interval '10 minutes';
    if not found then perform korfu.fail('Mitteilung nicht gefunden.'); end if;
    select array_agg(id) into ids from korfu.people where id <> p.id and (n.boat_id is null or boat_id = n.boat_id);
    title := case when n.boat_id is null then p.name || ' an alle'
             else p.name || ' an Crew ' || (select name from korfu.boats where id = n.boat_id) end;
    body := left(n.text, 180);
  elsif kind = 'remind' then
    if not p.is_orga then perform korfu.fail('Erinnerungen schickt die Reise-Orga.'); end if;
    -- alle mit mindestens einem offenen Punkt, dessen Frist in <= 30 Tagen liegt oder überfällig ist
    select array_agg(x.id) into ids from korfu.people x where coalesce(x.rsvp,'') <> 'nein' and exists (
      select 1 from jsonb_array_elements(tr->'deadlines') d
      where (d->>'d')::date <= current_date + 30 and not (
        case d->>'id'
          when 'reg' then x.rsvp = 'ja'
          when 'crew' then x.crew_sent
          when 'dep' then x.paid ? 'dep'
          when 'rest' then x.paid ? 'rest'
          else x.done ? (d->>'id') end));
    title := coalesce(tr->>'name', 'Törn') || ': Erinnerung';
    body := 'Bei dir ist noch etwas offen. Schau kurz in die App.';
  elsif kind = 'test' then
    ids := array[p.id];
    title := 'Push funktioniert';
    body := 'So sehen Mitteilungen der Skipper aus.';
  else
    perform korfu.fail('Unbekannt.');
  end if;
  return json_build_object('title', title, 'body', body, 'count', coalesce(array_length(ids, 1), 0),
    'subs', (select coalesce(json_agg(json_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)), '[]')
             from korfu.push_subs where person_id = any(coalesce(ids, '{}'))));
end $$;

create function korfu.push_drop(ep text) returns void language sql security definer set search_path = korfu, public as $$
  delete from korfu.push_subs where endpoint = ep;
$$;

-- Nur die api_-Funktionen sind von außen aufrufbar.
revoke execute on all functions in schema korfu from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on all functions in schema korfu from anon, authenticated';
    execute 'grant execute on function public.api_ping(), public.api_check_code(text), public.api_names(text),
      public.api_login(text,text,text), public.api_register(text,text,text), public.api_logout(text),
      public.api_photo(text,int), public.api_state(text,bigint), public.api_act(text,text,jsonb) to anon, authenticated';
  end if;
end $$;

-- Testdaten (Dummy). Läuft direkt nach setup.sql.
-- Gruppen-Code: KORFU27
-- PINs: Janine 1111, Bernd 2222, Marcel 3333, alle anderen 1234 (nur Testdaten!)

insert into korfu.trip(s, code_hash) values (jsonb_build_object(
  'name', 'Korfu Törn 2027',
  'start', '2027-06-12', 'end', '2027-06-19',
  'port', 'Marina Gouvia (Beispiel)',
  'charter', 14400, 'persons', 24, 'bordkasse', 150,
  'iban', 'DE00 1234 5678 9012 3456 78', 'holder', 'Bernd (Reise-Orga)', 'purpose', 'Korfu27',
  'splid', 'https://splid.app',
  'awards_open', false,
  'deadlines', jsonb_build_array(
    jsonb_build_object('id','reg','t','Verbindlich zusagen','d','2026-12-31'),
    jsonb_build_object('id','dep','t','Anzahlung Charter überweisen','d','2027-01-15','pay',0.5),
    jsonb_build_object('id','fly','t','Flug buchen','d','2027-02-28'),
    jsonb_build_object('id','rest','t','Restzahlung Charter überweisen','d','2027-04-15','pay',0.5),
    jsonb_build_object('id','crew','t','Crewdaten an deinen Skipper schicken','d','2027-05-15')),
  'pack', jsonb_build_array('Personalausweis oder Pass','Segelschein (falls vorhanden)','Weiche Reisetasche, kein Koffer',
    'Bootsschuhe mit heller Sohle','Ölzeug oder Regenjacke','Stirnlampe','Sonnenbrille mit Band','Sonnencreme LSF 50',
    'Badesachen und Handtuch','Powerbank und 12-V-Ladekabel','Reisetabletten','Schlafsack oder Laken'),
  'shopping', jsonb_build_array('Wasser 6×1,5 l','Kaffee','Nudeln','Tomatensoße','Brot','Olivenöl','Salz & Pfeffer',
    'Spülmittel','Klopapier','Müllbeutel','Sonnencreme','Obst'),
  'infos', jsonb_build_array(
    jsonb_build_array('Hafen','Marina Gouvia (Beispiel)'),
    jsonb_build_array('Check-in Boote','Sa 12. Jun, ab 17 Uhr (Beispiel)'),
    jsonb_build_array('Check-out','Sa 19. Jun, bis 9 Uhr (Beispiel)'),
    jsonb_build_array('Charter-Kontakt','+30 000 000 0000 (Beispiel)'),
    jsonb_build_array('Flughafen','Korfu (CFU), Taxi zur Marina ca. 20 Min (Beispiel)')),
  'route', 'Gouvia → Paxos → Antipaxos → Parga → Sivota → Gouvia'
), korfu.hash_pin('KORFU27'));

insert into korfu.boats(name, type, color, sort) values
  ('Kalypso','Bavaria C50','#ff7a59',1), ('Nausikaa','Lagoon 46','#f2b230',2), ('Ithaka','Dufour 470','#2bb3c0',3);

do $$
declare
  crews jsonb := '{"Kalypso":["Bernd","Lena","Jonas","Paul","Clara","Max","Lea","Niklas"],
                   "Nausikaa":["Janine","Tim","Anna","Sophie","Hannah","Jan","Emma","David"],
                   "Ithaka":["Marcel","Felix","Mara","Laura","Lukas","Julia","Moritz","Nina"]}';
  b record; nm text; i int := 0; sk boolean; h1234 text := korfu.hash_pin('1234');
  acc jsonb[] := array['{"pre":["2027-06-10","2027-06-12"],"post":null}','{"pre":null,"post":["2027-06-19","2027-06-21"]}',
    '{"pre":["2027-06-11","2027-06-12"],"post":["2027-06-19","2027-06-20"]}',null,null,
    '{"pre":["2027-06-09","2027-06-12"],"post":null}',null,'{"pre":null,"post":["2027-06-19","2027-06-22"]}']::jsonb[];
  r text;
begin
  for b in select * from korfu.boats order by sort loop
    for nm in select jsonb_array_elements_text(crews->b.name) loop
      sk := nm in ('Bernd','Janine','Marcel');
      r := case when sk then 'ja' when i % 7 = 4 then 'vielleicht' when i % 9 = 6 then null else 'ja' end;
      insert into korfu.people(name, pin_hash, boat_id, rsvp, is_orga, is_admin, crew_sent, paid, done, acc)
      values (nm,
        case nm when 'Janine' then korfu.hash_pin('1111') when 'Bernd' then korfu.hash_pin('2222')
                when 'Marcel' then korfu.hash_pin('3333') else h1234 end,
        b.id, r, nm = 'Bernd', nm = 'Marcel', (i % 4 = 0 or sk),
        case when r = 'ja' and (sk or i % 3 <> 1) then jsonb_build_object('dep', now() - (i || ' hours')::interval) else '{}' end,
        case when i % 2 = 0 then '{"fly":"2026-11-30"}'::jsonb else '{}' end,
        acc[(i % 8) + 1]);
      i := i + 1;
    end loop;
    update korfu.boats set skipper_id = (select id from korfu.people where name = case b.name
      when 'Kalypso' then 'Bernd' when 'Nausikaa' then 'Janine' else 'Marcel' end) where id = b.id;
  end loop;
end $$;

create temp table pid as select name, id from korfu.people;
create temp table bid as select name, id from korfu.boats;

update korfu.people set pack = '{0,1,2,5}' where name = 'Marcel';

insert into korfu.duties
select bo.id, d.role, p.id from (values
  ('Kalypso','co','Lena'),('Kalypso','buy','Jonas'),('Kalypso','cook','Paul'),('Kalypso','cash','Clara'),('Kalypso','log','Max'),
  ('Nausikaa','co','Tim'),('Nausikaa','buy','Anna'),('Nausikaa','cook','Sophie'),('Nausikaa','cash','Hannah'),('Nausikaa','log','Jan'),
  ('Ithaka','co','Felix'),('Ithaka','buy','Mara'),('Ithaka','cook','Laura'),('Ithaka','cash','Lukas'),('Ithaka','log','Julia')
) d(boat, role, person) join bid bo on bo.name = d.boat join pid p on p.name = d.person;

insert into korfu.items(boat_id, text, qty, buyer_id, done) values
  ((select id from bid where name='Kalypso'), 'Wasser 6×1,5 l', '4', (select id from pid where name='Lena'), false),
  ((select id from bid where name='Kalypso'), 'Kaffee', '2', (select id from pid where name='Bernd'), true),
  ((select id from bid where name='Kalypso'), 'Nudeln', '3', null, false),
  ((select id from bid where name='Nausikaa'), 'Brot', '2', (select id from pid where name='Tim'), false);

insert into korfu.news(at, text, boat_id, author_id) values
  (now() - interval '1 day', 'Charterverträge sind unterschrieben. Anzahlung bitte bis 15.01.', null, (select id from pid where name='Bernd')),
  (now() - interval '2 days', 'Treffen der Kalypso-Crew zur Einkaufsliste am 10. Mai, Details folgen.', (select id from bid where name='Kalypso'), (select id from pid where name='Bernd')),
  (now() - interval '3 days', 'Nausikaa ist ein Katamaran: bitte nur weiche Taschen mitbringen.', (select id from bid where name='Nausikaa'), (select id from pid where name='Janine')),
  (now() - interval '7 days', 'Boote sind reserviert! Bitte bis 31.12. verbindlich zusagen.', null, (select id from pid where name='Marcel')),
  (now() - interval '33 days', 'Termin steht: 12.–19. Juni 2027 ab Gouvia.', null, (select id from pid where name='Marcel'));

do $$
declare w int; v text;
begin
  for w, v in select * from (values (1,'Antipaxos: Voutoumi-Strand baden|Lena|Lena,Tim,Anna,Marcel'),
      (2,'Abend in Lakka auf Paxos|Tim|Tim,Mara'), (3,'Parga auf dem Festland|Anna|Anna'),
      (4,'Ein Tag nur Ankerbucht, kein Hafen|Mara|Mara,Felix,Lena')) t loop
    insert into korfu.wishes(text, author_id, created_at)
      values (split_part(v,'|',1), (select id from korfu.people where name = split_part(v,'|',2)), now() - (10 - w || ' days')::interval)
      returning id into w;
    insert into korfu.wish_votes select w, id from korfu.people where name = any(string_to_array(split_part(v,'|',3), ','));
  end loop;
end $$;

insert into korfu.challenges(title, created_at) values
  ('Schönste Ankerbucht', now() - interval '3 days'), ('Bester Sundowner', now() - interval '2 days'), ('Kreativstes Bordessen', now() - interval '1 day');
insert into korfu.entries(challenge_id, boat_id, caption, hue)
select c.id, b.id, e.cap, e.h from (values
  ('Schönste Ankerbucht','Kalypso','Badestopp vor Antipaxos',178),('Schönste Ankerbucht','Nausikaa','Lakka im Abendlicht',32),
  ('Schönste Ankerbucht','Ithaka','Ankerplatz bei Mourtos',150),('Bester Sundowner','Kalypso','Ouzo am Bug',20),
  ('Bester Sundowner','Ithaka','Sonnenuntergang in Parga',8)) e(ch, boat, cap, h)
join korfu.challenges c on c.title = e.ch join bid b on b.name = e.boat;
insert into korfu.challenge_votes
select c.id, p.id, b.id from (values
  ('Schönste Ankerbucht','Lena','Nausikaa'),('Schönste Ankerbucht','Tim','Ithaka'),('Schönste Ankerbucht','Anna','Kalypso'),
  ('Schönste Ankerbucht','Felix','Nausikaa'),('Schönste Ankerbucht','Mara','Nausikaa'),('Schönste Ankerbucht','Bernd','Ithaka'),
  ('Schönste Ankerbucht','Janine','Kalypso'),('Bester Sundowner','Tim','Ithaka'),('Bester Sundowner','Anna','Kalypso'),
  ('Bester Sundowner','Janine','Ithaka')) v(ch, person, boat)
join korfu.challenges c on c.title = v.ch join pid p on p.name = v.person join bid b on b.name = v.boat;

insert into korfu.awards(title, created_at) values
  ('Beste Köchin / bester Koch', now() - interval '3 days'), ('Hat sich am meisten fürs Boot aufgeopfert', now() - interval '2 days'),
  ('Beste Laune bei Flaute', now() - interval '1 day');
insert into korfu.award_votes
select a.id, v1.id, v2.id from (values
  ('Beste Köchin / bester Koch','Lena','Tim'),('Beste Köchin / bester Koch','Bernd','Lena'),('Beste Köchin / bester Koch','Anna','Tim'),
  ('Beste Köchin / bester Koch','Mara','Felix'),('Hat sich am meisten fürs Boot aufgeopfert','Tim','Janine'),
  ('Hat sich am meisten fürs Boot aufgeopfert','Lena','Bernd')) v(aw, voter, nominee)
join korfu.awards a on a.title = v.aw join pid v1 on v1.name = v.voter join pid v2 on v2.name = v.nominee;

insert into korfu.logs(boat_id, day, nm, place)
select b.id, l.d::date, l.nm, l.at from (values
  ('Kalypso','2027-06-13',14,'Lakka, Paxos'),('Kalypso','2027-06-14',9,'Voutoumi, Antipaxos'),
  ('Nausikaa','2027-06-13',16,'Gaios, Paxos'),('Ithaka','2027-06-13',21,'Parga')) l(boat, d, nm, at)
join bid b on b.name = l.boat;

drop table pid; drop table bid;

-- PostgREST soll die neuen Funktionen sofort kennen.
notify pgrst, 'reload schema';
