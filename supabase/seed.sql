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
