create table public.private_poap_archive (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  poap_token_id text not null check (poap_token_id ~ '^[1-9][0-9]*$'),
  poap_drop_id text check (poap_drop_id ~ '^[1-9][0-9]*$'),
  name text not null check (length(btrim(name)) between 1 and 200),
  description text,
  original_date date not null,
  artwork_url text check (artwork_url like 'https://%'),
  artwork_path text,
  imported_at timestamptz not null default now(),
  mainnet_token_id bigint check (mainnet_token_id between 1 and 4294967295),
  mainnet_contract_address text check (mainnet_contract_address ~ '^C[A-Z2-7]{55}$'),
  mainnet_tx_hash text check (mainnet_tx_hash ~ '^[a-f0-9]{64}$'),
  mainnet_minted_at timestamptz,
  constraint private_poap_owner_token_key unique (owner_id, poap_token_id),
  constraint private_poap_mainnet_token_key unique (mainnet_contract_address, mainnet_token_id),
  constraint private_poap_complete_mint check (
    num_nonnulls(mainnet_token_id, mainnet_contract_address, mainnet_tx_hash, mainnet_minted_at) in (0, 4)
  )
);

alter table public.private_poap_archive enable row level security;
revoke all on table public.private_poap_archive from public, anon, authenticated;
grant select on table public.private_poap_archive to authenticated;
grant select, insert, update on table public.private_poap_archive to service_role;

create policy "Owners can read their private POAP archive"
on public.private_poap_archive
for select to authenticated
using ((select auth.uid()) = owner_id);

comment on column public.private_poap_archive.original_date is
  'Calendar date from the original POAP. Independent of import and Stellar issuance.';
comment on column public.private_poap_archive.mainnet_minted_at is
  'Ledger close timestamp of the confirmed Mainnet mint.';

create table public.private_poap_photos (
  archive_id uuid not null references public.private_poap_archive(id) on delete cascade,
  source_media_id uuid not null,
  storage_path text not null,
  description text,
  photographed_at timestamptz,
  primary key (archive_id, source_media_id)
);

alter table public.private_poap_photos enable row level security;
revoke all on table public.private_poap_photos from public, anon, authenticated;
grant select on table public.private_poap_photos to authenticated;
grant select, insert, update on table public.private_poap_photos to service_role;

create policy "Owners can read archived POAP photos"
on public.private_poap_photos for select to authenticated
using (exists (
  select 1 from public.private_poap_archive a
  where a.id = archive_id and a.owner_id = (select auth.uid())
));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('private-poap-archive', 'private-poap-archive', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

create policy "Owners can read private POAP files"
on storage.objects for select to authenticated
using (
  bucket_id = 'private-poap-archive'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
