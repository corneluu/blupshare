-- ═══════════════════════════════════════════════════════════════════════
-- BlupShare · 003 · indoor mode (etajul într-un mall)
-- Rulează O SINGURĂ DATĂ în Supabase → SQL Editor, după 001 și 002.
--  • locations.venue — clădirea în care ai ales „Sunt la X” (ex. 'iulius'); null = GPS normal
--  • locations.floor — etajul din clădire (ex. 'parter', 'etaj'); null = GPS normal
-- Amândouă sau niciuna. RLS și drepturile rămân cele din 001 (grant-ul e pe tot tabelul).
-- Aplicația merge și fără 003: dacă coloanele lipsesc, trimite poziția fără ele.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.locations
  add column venue text check (venue ~ '^[a-z0-9-]{1,32}$'),
  add column floor text check (floor ~ '^[a-z0-9-]{1,16}$'),
  add constraint locations_venue_floor_together check ((venue is null) = (floor is null));
