-- Preserve the existing visibility of accounts created before this change.
lock table public.public_usernames in share row exclusive mode;

insert into public.social_profile_settings (user_id, is_public)
select user_id, false from public.public_usernames
on conflict (user_id) do nothing;

alter table public.social_profile_settings alter column is_public set default true;

create function public.initialize_social_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.social_profile_settings (user_id)
  values (new.user_id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.initialize_social_profile() from public, anon, authenticated;

create trigger initialize_social_profile
after insert on public.public_usernames
for each row execute function public.initialize_social_profile();

-- Unpublish the confirmed test drops while retaining their issued copies.
update public.campaigns c
set is_paused = true, paused_at = now(), updated_at = now()
from (values
  (1, 'pill-legacy-fe80e6d4'),
  (2, 'asado-uruguay-sape'),
  (3, 'alf-cumple-chile'),
  (4, 'desbloqueo-santiago-fabio'),
  (5, 'yapo-ql-que'),
  (7, 'saroshi-un-tipazo'),
  (8, 'noki-24-chile'),
  (9, 'partio-partido-partido'),
  (16, 'rapy3w-wo40zh-1wjy6x')
) as test_drop(drop_id, slug)
where c.drop_id = test_drop.drop_id
  and c.public_slug = test_drop.slug
  and c.review_status = 'approved'
  and not c.is_paused
  and exists (
    select 1
    from public.collectible_claims cl
    join public.public_usernames u on u.user_id = cl.collector_id
    where cl.campaign_id = c.id
      and u.username = 'fabit'
      and cl.removed_from_collection_at is not null
  );
