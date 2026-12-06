create table public.social_profile_settings (
  user_id uuid primary key references public.public_usernames(user_id) on delete cascade,
  is_public boolean not null default false,
  palette text not null default 'pills' check (palette in ('pills','aurora','sunset','forest')),
  colors text[] check (
    colors is null or (array_ndims(colors) = 1 and cardinality(colors) = 2
    and colors[1] is not null and colors[2] is not null
    and colors[1] ~ '^#[0-9a-fA-F]{6}$' and colors[2] ~ '^#[0-9a-fA-F]{6}$')
  )
);

create table public.social_follows (
  follower_id uuid not null references public.public_usernames(user_id) on delete cascade,
  followed_id uuid not null references public.public_usernames(user_id) on delete cascade,
  accepted_at timestamptz,
  requested_at timestamptz not null default now(),
  primary key (follower_id, followed_id),
  check (follower_id <> followed_id)
);
create index social_follows_incoming_idx on public.social_follows(followed_id, accepted_at, follower_id);
alter table public.social_profile_settings enable row level security;
alter table public.social_follows enable row level security;
revoke all on public.social_profile_settings, public.social_follows from public, anon, authenticated;

create function public.search_social_profiles(term text)
returns table(username text, display_name text, avatar_url text, is_public boolean)
language sql stable security definer set search_path = '' as $$
  select u.username, case when s.is_public then coalesce(nullif(btrim(p.full_name), ''), u.username) else u.username end, p.avatar_url, coalesce(s.is_public,false)
  from public.public_usernames u
  join public.profiles p on p.id = u.user_id and p.account_status = 'active'
  left join public.social_profile_settings s on s.user_id = u.user_id
  cross join (select lower(left(ltrim(btrim(coalesce(term,'')), '@'), 64)) as q) query
  where length(query.q) >= 2
    and (strpos(lower(u.username), query.q) > 0 or (s.is_public and strpos(lower(coalesce(p.full_name,'')), query.q) > 0))
  order by (u.username = query.q) desc, u.username
  limit 30;
$$;

create function public.get_social_profile(profile_username text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := auth.uid();
  profile record;
  relationship record;
  can_view boolean;
begin
  select u.user_id, u.username, p.full_name, p.avatar_url, p.bio,
    coalesce(s.is_public, false) as is_public, coalesce(s.palette, 'pills') as palette, s.colors
    into profile
  from public.public_usernames u
  join public.profiles p on p.id = u.user_id and p.account_status = 'active'
  left join public.social_profile_settings s on s.user_id = u.user_id
  where lower(u.username) = lower(profile_username);
  if not found then return null; end if;

  select f.accepted_at into relationship
  from public.social_follows f where f.follower_id = viewer and f.followed_id = profile.user_id;
  can_view := profile.is_public or coalesce(viewer = profile.user_id, false) or relationship.accepted_at is not null;

  return jsonb_build_object(
    'username', profile.username,
    'display_name', case when can_view then nullif(btrim(profile.full_name),'') end,
    'avatar_url', profile.avatar_url,
    'bio', case when can_view then profile.bio end,
    'is_public', profile.is_public,
    'palette', profile.palette,
    'colors', profile.colors,
    'is_self', coalesce(viewer = profile.user_id,false),
    'can_view', can_view,
    'relationship', case when relationship.accepted_at is not null then 'following'
      when exists(select 1 from public.social_follows f where f.follower_id = viewer and f.followed_id = profile.user_id) then 'pending'
      else 'none' end,
    'followers', (select count(*) from public.social_follows f join public.profiles p on p.id = f.follower_id and p.account_status = 'active' where f.followed_id = profile.user_id and f.accepted_at is not null),
    'following', (select count(*) from public.social_follows f join public.profiles p on p.id = f.followed_id and p.account_status = 'active' where f.follower_id = profile.user_id and f.accepted_at is not null),
    'mutuals', (
      select coalesce(jsonb_agg(m), '[]'::jsonb)
      from (
        select u.username, p.avatar_url
        from public.social_follows a join public.social_follows b on a.follower_id = b.follower_id
        join public.public_usernames u on u.user_id = a.follower_id
        join public.profiles p on p.id = u.user_id and p.account_status = 'active'
        where can_view and viewer <> profile.user_id
          and a.followed_id = viewer and b.followed_id = profile.user_id
          and a.accepted_at is not null and b.accepted_at is not null
        order by u.username limit 20
      ) m
    ),
    'pills', (
      select coalesce(jsonb_agg(v order by v.sort_date desc), '[]'::jsonb)
      from (
        select c.public_slug, c.name, c.artwork_url, coalesce(c.starts_at, cl.created_at) as sort_date
        from public.collectible_claims cl join public.campaigns c on c.id = cl.campaign_id
        join public.profiles creator on creator.id = c.created_by and creator.account_status = 'active'
        where can_view and cl.collector_id = profile.user_id and cl.removed_from_collection_at is null
          and cl.visibility = 'active' and c.review_status = 'approved' and not c.is_paused
          and c.claimed_count > 0 and c.public_slug is not null
        order by coalesce(c.starts_at, cl.created_at) desc limit 60
      ) v
    )
  );
end;
$$;

create function public.get_social_follow_requests()
returns table(username text, avatar_url text)
language sql stable security definer set search_path = '' as $$
  select u.username, p.avatar_url from public.social_follows f
  join public.public_usernames u on u.user_id = f.follower_id
  join public.profiles p on p.id = u.user_id and p.account_status = 'active'
  where f.followed_id = auth.uid() and f.accepted_at is null
    and exists(select 1 from public.profiles me where me.id = auth.uid() and me.account_status = 'active')
  order by f.requested_at, u.username;
$$;

create function public.save_social_profile(public_profile boolean, selected_palette text, selected_colors text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and account_status = 'active') then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  insert into public.social_profile_settings(user_id, is_public, palette, colors)
    values (auth.uid(), public_profile, selected_palette, selected_colors)
  on conflict (user_id) do update set is_public = excluded.is_public, palette = excluded.palette, colors = excluded.colors;
end;
$$;

create function public.change_social_follow(target_username text, follow_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := auth.uid();
  target uuid;
  target_public boolean;
begin
  if not exists (
    select 1 from public.public_usernames u join public.profiles p on p.id = u.user_id
    where p.id = viewer and p.account_status = 'active'
  ) then raise exception 'Access denied' using errcode = '42501'; end if;
  select u.user_id into target from public.public_usernames u join public.profiles p on p.id = u.user_id
  where lower(u.username) = lower(target_username) and p.account_status = 'active';
  if target is null or target = viewer then raise exception 'Invalid profile' using errcode = '22023'; end if;

  case follow_action
    when 'follow' then
      insert into public.social_profile_settings(user_id) values (target) on conflict (user_id) do nothing;
      select s.is_public into target_public from public.social_profile_settings s where s.user_id = target for update;
      insert into public.social_follows(follower_id, followed_id, accepted_at)
        values(viewer, target, case when target_public then now() end)
        on conflict (follower_id, followed_id) do update
        set accepted_at = coalesce(social_follows.accepted_at, excluded.accepted_at);
    when 'unfollow' then
      delete from public.social_follows where follower_id = viewer and followed_id = target;
    when 'accept' then
      update public.social_follows set accepted_at = now()
      where follower_id = target and followed_id = viewer and accepted_at is null;
    when 'reject' then
      delete from public.social_follows where follower_id = target and followed_id = viewer and accepted_at is null;
    else raise exception 'Invalid action' using errcode = '22023';
  end case;
end;
$$;

revoke all on function public.search_social_profiles(text), public.get_social_profile(text),
  public.get_social_follow_requests(), public.save_social_profile(boolean,text,text[]),
  public.change_social_follow(text,text) from public;
grant execute on function public.search_social_profiles(text), public.get_social_profile(text) to anon, authenticated;
grant execute on function public.get_social_follow_requests(), public.save_social_profile(boolean,text,text[]),
  public.change_social_follow(text,text) to authenticated;
