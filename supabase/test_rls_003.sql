-- ═══════════════════════════════════════════════════════════════════════
-- BlupShare · teste pentru 003 (venue / floor). Rulează după 003.
-- Totul se anulează la final (ROLLBACK). Corect = "003 tests passed".
-- ═══════════════════════════════════════════════════════════════════════
begin;

do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  x uuid := gen_random_uuid();  -- attacker, not in the circle
  c1 public.circles;
  n int;
  f text;
  blocked boolean;
begin
  insert into auth.users (id, email, aud, role) values
    (a, 'a@test.local', 'authenticated', 'authenticated'),
    (b, 'b@test.local', 'authenticated', 'authenticated'),
    (x, 'x@test.local', 'authenticated', 'authenticated');

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', a)::text, true);
  c1 := public.create_circle('Mall', false);

  -- A shares an indoor spot (what the app sends: upsert with venue + floor)
  insert into public.locations (user_id, lat, lng, accuracy, venue, floor) values (a, 45.7664, 21.2283, 5, 'iulius', 'parter')
    on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, venue = excluded.venue, floor = excluded.floor;
  update public.locations set floor = 'etaj' where user_id = a;
  get diagnostics n = row_count;
  assert n = 1, 'FAIL: A could not change own floor';

  blocked := false;
  begin
    update public.locations set venue = 'Iulius Mall!' where user_id = a;
  exception when check_violation then blocked := true;
  end;
  assert blocked, 'FAIL: bad venue id accepted';
  blocked := false;
  begin
    update public.locations set venue = null where user_id = a;  -- floor without venue
  exception when check_violation then blocked := true;
  end;
  assert blocked, 'FAIL: floor without venue accepted';
  update public.locations set venue = null, floor = null where user_id = a;  -- back to plain GPS
  update public.locations set venue = 'iulius', floor = 'etaj' where user_id = a;

  -- B, in the same circle, sees A's floor but can't change it
  perform set_config('request.jwt.claims', json_build_object('sub', b)::text, true);
  perform public.join_circle(c1.invite_code);
  select l.floor into f from public.locations l where l.user_id = a;
  assert f = 'etaj', 'FAIL: B does not see A''s floor';
  update public.locations set floor = 'terasa' where user_id = a;
  get diagnostics n = row_count;
  assert n = 0, 'FAIL: B changed A''s floor';

  -- A pauses sharing in the circle: B no longer sees the row
  perform set_config('request.jwt.claims', json_build_object('sub', a)::text, true);
  update public.memberships set sharing_enabled = false where circle_id = c1.id and user_id = a;
  perform set_config('request.jwt.claims', json_build_object('sub', b)::text, true);
  select count(*) into n from public.locations where user_id = a;
  assert n = 0, 'FAIL: B sees A''s floor while A is paused';

  -- X, the attacker
  perform set_config('request.jwt.claims', json_build_object('sub', x)::text, true);
  select count(*) into n from public.locations where venue is not null;
  assert n = 0, 'FAIL: X sees indoor locations';
  update public.locations set floor = 'demisol' where user_id = a;
  get diagnostics n = row_count;
  assert n = 0, 'FAIL: X changed A''s floor';

  perform set_config('role', 'postgres', true);
end $$;

select '003 tests passed' as result;
rollback;
