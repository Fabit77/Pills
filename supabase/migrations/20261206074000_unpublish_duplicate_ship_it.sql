update public.campaigns
set is_paused = true, paused_at = now(), updated_at = now()
where drop_id = 14
  and public_slug = 'tellus-chile-stellar'
  and (created_at at time zone 'America/Santiago')::date = date '2026-10-13'
  and not is_paused;
