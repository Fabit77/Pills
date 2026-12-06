alter table public.collectible_claims add column removed_from_collection_at timestamptz;

create or replace function public.get_my_pills()
returns table (
  claim_id uuid, campaign_id uuid, method text, claimed_at timestamptz,
  name text, artwork_url text, event_type text, starts_at timestamptz
) language sql stable security definer set search_path = '' as $$
  select cl.id, cl.campaign_id, cl.method, cl.created_at,
    c.name, c.artwork_url, c.event_type, c.starts_at
  from public.collectible_claims cl
  join public.campaigns c on c.id = cl.campaign_id
  where cl.collector_id = auth.uid() and cl.removed_from_collection_at is null
  order by cl.created_at desc;
$$;
