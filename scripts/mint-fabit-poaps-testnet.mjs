import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import {
  BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";

const [limitArg] = process.argv.slice(2);
const limit = limitArg === undefined ? 1000 : Number(limitArg);
if (!Number.isSafeInteger(limit) || limit < 1 || process.argv.length > 3) throw new Error("Indica un máximo positivo de emisiones.");
if (process.env.STELLAR_NETWORK !== "testnet") throw new Error("Este script solo permite Stellar Testnet.");
const contractId = process.env.STELLAR_CONTRACT_ID?.trim();
const signer = Keypair.fromSecret(process.env.STELLAR_MINTER_SECRET?.trim() ?? "");
if (signer.publicKey() !== process.env.STELLAR_MINTER_PUBLIC_KEY?.trim()) throw new Error("El emisor configurado no coincide.");
const server = new rpc.Server(process.env.STELLAR_RPC_URL);
const contract = new Contract(contractId);
const signerAddress = nativeToScVal(signer.publicKey(), { type: "address" });
const txStatus = rpc.Api.GetTransactionStatus;
const sql = postgres(process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL, { max: 1, connect_timeout: 10, idle_timeout: 0 });
const digest = (value) => createHash("sha256").update(value).digest();
const u32 = (value) => nativeToScVal(value, { type: "u32" });
const campaignHash = digest("pills:private-poap-testnet:v1:fabit");
const campaignRef = xdr.ScVal.scvBytes(campaignHash);
const expectedOwner = "GDZLWLTYIH76WDVUOSNZ3IXBIIBXOK4GZA6TGQZEEMNMISWGJ764AID5";

async function build(account, method, args) {
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
}

async function read(method, ...args) {
  const account = await server.getAccount(signer.publicKey());
  const result = await server.simulateTransaction(await build(account, method, args));
  if (!rpc.Api.isSimulationSuccess(result) || !result.result) throw new Error(`No se pudo consultar ${method}.`);
  return scValToNative(result.result.retval);
}

async function prepare(method, ...args) {
  const account = await server.getAccount(signer.publicKey());
  const prepared = await server.prepareTransaction(await build(account, method, args));
  prepared.sign(signer);
  return prepared;
}

async function submit(prepared) {
  const hash = prepared.hash().toString("hex");
  const response = await server.sendTransaction(prepared);
  if (response.status === "ERROR") throw new Error(`Stellar rechazó ${hash}: ${response.errorResult?.result()?.switch()?.name ?? response.status}`);
  const result = await server.pollTransaction(hash, { attempts: 20 });
  if (result.status !== txStatus.SUCCESS) throw new Error(`La transacción ${hash} quedó en ${result.status}.`);
  return result;
}

async function confirm(record, result) {
  const ledgerTime = Number(result.createdAt);
  if (!Number.isSafeInteger(ledgerTime) || ledgerTime <= 0) throw new Error("Stellar no devolvió la fecha de emisión.");
  const mintedAt = new Date(ledgerTime * 1000).toISOString();
  const saved = await sql`
    update public.private_poap_archive set testnet_minted_at = ${mintedAt}
    where id = ${record.id} and testnet_tx_hash = ${result.txHash}
  `;
  if (saved.count !== 1) throw new Error("No se pudo confirmar el mint en el archivo.");
  return mintedAt;
}

async function getPriorMint(record) {
  if (!record.testnet_tx_hash) return null;
  const prior = await server.getTransaction(record.testnet_tx_hash);
  if (prior.status === txStatus.SUCCESS) return prior;
  if (prior.status === txStatus.FAILED) return null;
  const onChain = await read("token_campaign", u32(Number(record.testnet_token_id)));
  if (onChain != null) throw new Error(`El token ${record.testnet_token_id} ya existe. Se requiere verificar su transacción antes de reintentar.`);
  const confirmed = await server.pollTransaction(record.testnet_tx_hash, { attempts: 12 });
  if (confirmed.status === txStatus.SUCCESS) return confirmed;
  if (confirmed.status === txStatus.FAILED) return null;
  const finalState = await read("token_campaign", u32(Number(record.testnet_token_id)));
  if (finalState != null) throw new Error("Se encontró una emisión sin fecha confirmada.");
  return null;
}

let locked = false;
try {
  const [network, owner, paused] = await Promise.all([server.getNetwork(), read("owner"), read("paused")]);
  if (network.passphrase !== Networks.TESTNET || owner !== signer.publicKey() || paused) throw new Error("Testnet o el contrato no coincide con el emisor esperado.");
  const accounts = await sql`
    select p.user_id, w.wallet_address from public.public_usernames p
    join auth.users u on u.id = p.user_id
    join public.stellar_wallets w on w.user_id = u.id
    where p.username = 'fabit' and u.email_confirmed_at is not null and u.deleted_at is null
      and w.network = 'testnet' and w.status = 'active'
      and w.deployment_key = ${process.env.STELLAR_DEPLOYMENT_KEY}
  `;
  if (accounts.length !== 1 || accounts[0].wallet_address !== expectedOwner) throw new Error("La wallet Testnet activa de @fabit no coincide.");
  const { user_id: ownerId, wallet_address: wallet } = accounts[0];
  await server.getAccount(wallet);
  const [lock] = await sql`select pg_try_advisory_lock(hashtext('pills-fabit-poap-testnet')) as ok`;
  if (!lock.ok) throw new Error("Ya hay otra importación de Testnet ejecutándose.");
  locked = true;

  const [total] = await sql`select count(*)::int as count from public.private_poap_archive where owner_id = ${ownerId}`;
  if (total.count !== 372) throw new Error("Se esperaba el lote de 372 POAPs de @fabit.");
  const records = await sql`
    select id, poap_token_id, testnet_token_id, testnet_tx_hash, testnet_contract_address
    from public.private_poap_archive
    where owner_id = ${ownerId} and testnet_minted_at is null
    order by original_date, id limit ${limit}
  `;
  if (records.length) {
    const existing = await read("campaign", campaignRef);
    if (!existing) {
      const register = await prepare("register_campaign", signerAddress, campaignRef, xdr.ScVal.scvBytes(campaignHash), u32(total.count));
      const result = await submit(register);
      console.log(JSON.stringify({ campaignRegistered: result.txHash, supply: total.count }));
    } else if (existing.max_supply !== total.count || !Buffer.from(existing.content_hash).equals(campaignHash)) {
      throw new Error("La campaña en Testnet no coincide con el inventario.");
    }
  }
  let confirmed = 0;
  for (const record of records) {
    let completed = false;
    for (let attempt = 0; attempt < 5 && !completed; attempt++) {
      try {
        if (record.testnet_contract_address && record.testnet_contract_address !== contractId) throw new Error("El registro pertenece a otro contrato.");
        if (!record.testnet_token_id) {
          const [reserved] = await sql`
            update public.private_poap_archive
            set testnet_token_id = nextval('public.pills_token_id_seq'), testnet_contract_address = ${contractId}
            where id = ${record.id} and testnet_token_id is null
            returning testnet_token_id
          `;
          record.testnet_token_id = reserved.testnet_token_id;
        }
        let result = await getPriorMint(record);
        if (!result) {
          const prepared = await prepare("mint", signerAddress, nativeToScVal(wallet, { type: "address" }), u32(Number(record.testnet_token_id)), campaignRef);
          record.testnet_tx_hash = prepared.hash().toString("hex");
          await sql`update public.private_poap_archive set testnet_tx_hash = ${record.testnet_tx_hash} where id = ${record.id}`;
          result = await submit(prepared);
        }
        const date = await confirm(record, result);
        completed = true;
        confirmed++;
        if (confirmed === 1 || confirmed % 20 === 0 || confirmed === records.length) {
          console.log(JSON.stringify({ confirmed, thisRun: records.length, poap: record.poap_token_id, token: record.testnet_token_id, hash: result.txHash, date }));
        }
      } catch (error) {
        if (attempt === 4) throw error;
        console.warn(`Testnet token ${record.testnet_token_id ?? "pending"}: ${error.message}. Reintentando.`);
        await delay(2500 * (attempt + 1));
      }
    }
  }
  const [summary] = await sql`
    select count(*)::int as total, count(testnet_minted_at)::int as confirmed
    from public.private_poap_archive where owner_id = ${ownerId}
  `;
  console.log(JSON.stringify(summary));
} finally {
  if (locked) await sql`select pg_advisory_unlock(hashtext('pills-fabit-poap-testnet'))`;
  await sql.end({ timeout: 1 });
}
