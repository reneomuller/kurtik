-- Blok 5 (3. 12. 2026): měření odezvy po kanálech.
-- Ve sdíleném projektu Supabase už je (migrace kurtik_channel_events), znovu ho nespouštějte.
-- Na kurtik_bookings se nesahá: události s rezervacemi nijak nepropojujeme.
--
-- Jedna řádka = jeden krok jednoho anonymního návštěvníka:
--   navsteva → vyber_terminu → formular → rezervace (+ zajem_padel z tlačítka „Dejte vědět“).
-- run      = běh pokusu z odkazu (?r=blok5), aby se zkoušky a hodina nemíchaly
-- channel  = kanál z odkazu (?k=tiktok nebo utm_source=tiktok)
-- medium   = utm_medium, když ho odkaz má (jinak prázdné)
-- session_id = náhodné ID karty prohlížeče (sessionStorage), žádné jméno, e-mail ani IP

create table if not exists public.kurtik_events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  run         text not null check (run ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  channel     text not null check (channel ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  medium      text check (medium is null or medium ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  session_id  uuid not null,
  step        text not null check (
                step in ('navsteva', 'vyber_terminu', 'formular', 'rezervace', 'zajem_padel')
              ),
  -- každý krok se za jednu návštěvu počítá jen jednou (obnovení stránky nic nepřidá)
  constraint kurtik_events_one_per_session_step unique (run, session_id, step)
);

comment on table public.kurtik_events is
  'Kurtík (Blok 5): anonymní kroky návštěvníků po kanálech. Žádné osobní údaje. Čte se jen součtem přes kurtik_funnel().';

alter table public.kurtik_events enable row level security;

-- Práva: v tomhle projektu dostávají nové tabulky automaticky všechno pro anon,
-- proto je nejdřív odebereme a pak povolíme jen to, co aplikace potřebuje.
revoke all on table public.kurtik_events from anon, authenticated, service_role;
-- Veřejnost smí jen vkládat, a jen tyhle sloupce (id a created_at doplní databáze sama).
grant insert (run, channel, medium, session_id, step) on table public.kurtik_events to anon, authenticated;
grant select, insert, update, delete on table public.kurtik_events to service_role;

-- Jediná politika: vložit krok s povolenými hodnotami a délkami. SELECT politika záměrně není.
create policy "kurtik_events: verejnost jen vklada povolene kroky"
  on public.kurtik_events
  for insert
  to anon, authenticated
  with check (
    step in ('navsteva', 'vyber_terminu', 'formular', 'rezervace', 'zajem_padel')
    and char_length(run) between 1 and 40
    and char_length(channel) between 1 and 32
    and (medium is null or char_length(medium) between 1 and 32)
  );

-- Trychtýř pro projektor: počty návštěvníků (sessions) po kanálech a krocích. Žádné řádky, žádná ID.
-- SECURITY DEFINER: funkce vidí tabulku, ven pustí jen součty. Advisor ukáže varování 0028/0029; je to záměr.
create or replace function public.kurtik_funnel(p_run text)
returns table (channel text, step text, sessions bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select e.channel, e.step, count(distinct e.session_id) as sessions
  from public.kurtik_events as e
  where e.run = p_run
  group by e.channel, e.step
  order by e.channel, e.step;
$$;

comment on function public.kurtik_funnel(text) is
  'Kurtík (Blok 5): součty návštěvníků po kanálech a krocích pro jeden běh (run). Žádné osobní údaje.';

-- Seznam běhů pro výběr na projektoru: jen název, počet návštěvníků a čas poslední události.
create or replace function public.kurtik_funnel_runs()
returns table (run text, sessions bigint, last_event timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select e.run, count(distinct e.session_id) as sessions, max(e.created_at) as last_event
  from public.kurtik_events as e
  group by e.run
  order by max(e.created_at) desc
  limit 30;
$$;

comment on function public.kurtik_funnel_runs() is
  'Kurtík (Blok 5): posledních 30 běhů pokusu (název, počet návštěvníků, poslední událost).';

revoke execute on function public.kurtik_funnel(text) from public, anon, authenticated;
revoke execute on function public.kurtik_funnel_runs() from public, anon, authenticated;
grant execute on function public.kurtik_funnel(text) to anon, authenticated, service_role;
grant execute on function public.kurtik_funnel_runs() to anon, authenticated, service_role;
