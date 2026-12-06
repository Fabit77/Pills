alter table public.private_poap_archive
  add column testnet_token_id bigint unique check (testnet_token_id between 1 and 4294967295),
  add column testnet_contract_address text check (testnet_contract_address ~ '^C[A-Z2-7]{55}$'),
  add column testnet_tx_hash text check (testnet_tx_hash ~ '^[a-f0-9]{64}$'),
  add column testnet_minted_at timestamptz,
  add constraint private_poap_confirmed_testnet_mint check (
    testnet_minted_at is null or num_nonnulls(testnet_token_id, testnet_contract_address, testnet_tx_hash) = 3
  );
