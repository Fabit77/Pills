create table public.personal_pill_collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);

create unique index personal_pill_collections_owner_name_idx
  on public.personal_pill_collections (owner_id, lower(name));

create table public.personal_pill_collection_items (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references public.personal_pill_collections(id) on delete cascade,
  claim_id uuid references public.collectible_claims(id) on delete cascade,
  poap_id uuid references public.private_poap_archive(id) on delete cascade,
  check (num_nonnulls(claim_id, poap_id) = 1),
  unique (collection_id, claim_id),
  unique (collection_id, poap_id)
);

create index personal_pill_collection_items_claim_idx
  on public.personal_pill_collection_items (claim_id) where claim_id is not null;
create index personal_pill_collection_items_poap_idx
  on public.personal_pill_collection_items (poap_id) where poap_id is not null;

alter table public.personal_pill_collections enable row level security;
alter table public.personal_pill_collection_items enable row level security;
revoke all on public.personal_pill_collections, public.personal_pill_collection_items from public, anon, authenticated;

create function public.get_personal_pill_collections()
returns table (id uuid, name text, items text[])
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, array(
    select case when i.claim_id is not null then 'pill:' || i.claim_id::text else 'poap:' || i.poap_id::text end
    from public.personal_pill_collection_items i
    left join public.collectible_claims cl on cl.id = i.claim_id
    where i.collection_id = c.id
      and (i.poap_id is not null or cl.removed_from_collection_at is null)
  )
  from public.personal_pill_collections c
  where c.owner_id = auth.uid()
  order by c.created_at, c.id;
$$;

create function public.create_personal_pill_collection(collection_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := auth.uid();
  id_created uuid;
begin
  if viewer is null or not exists(select 1 from public.profiles p where p.id = viewer and p.account_status = 'active') then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  insert into public.personal_pill_collections(owner_id, name) values (viewer, btrim(collection_name))
  returning id into id_created;
  return id_created;
end;
$$;

create function public.edit_personal_pill_collection(collection uuid, additions text[], removals text[])
returns void language plpgsql security definer set search_path = '' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null or not exists(select 1 from public.profiles p where p.id = viewer and p.account_status = 'active') then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  perform 1 from public.personal_pill_collections
  where id = collection and owner_id = viewer
  for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;

  if additions is null or removals is null or exists (
      select 1 from unnest(additions || removals) as k(key)
      where key is null or key !~ '^(pill|poap):[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    )
  then raise exception 'Invalid items' using errcode = '22023'; end if;

  if exists (
    select 1 from unnest(additions) as k(key)
    left join public.collectible_claims cl
      on split_part(k.key, ':', 1) = 'pill' and cl.id = split_part(k.key, ':', 2)::uuid
      and cl.collector_id = viewer and cl.removed_from_collection_at is null
    left join public.private_poap_archive a
      on split_part(k.key, ':', 1) = 'poap' and a.id = split_part(k.key, ':', 2)::uuid
      and a.owner_id = viewer
    where cl.id is null and a.id is null
  ) then raise exception 'Item unavailable' using errcode = '42501'; end if;

  delete from public.personal_pill_collection_items i where i.collection_id = collection and (
    'pill:' || i.claim_id::text = any(removals) or 'poap:' || i.poap_id::text = any(removals)
  );

  insert into public.personal_pill_collection_items(collection_id, claim_id, poap_id)
  select collection,
    case when split_part(key, ':', 1) = 'pill' then split_part(key, ':', 2)::uuid end,
    case when split_part(key, ':', 1) = 'poap' then split_part(key, ':', 2)::uuid end
  from unnest(additions) as k(key)
  on conflict do nothing;
end;
$$;

revoke all on function public.get_personal_pill_collections(),
  public.create_personal_pill_collection(text), public.edit_personal_pill_collection(uuid,text[],text[])
  from public, anon;
grant execute on function public.get_personal_pill_collections(),
  public.create_personal_pill_collection(text), public.edit_personal_pill_collection(uuid,text[],text[])
  to authenticated;
