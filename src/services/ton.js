// Server TON wallet that pays Marketapp transactions.
// Env: TON_MNEMONIC (24 words, a SEPARATE wallet holding only working money), TON_WALLET_VERSION (w5 | v4),
//      TONCENTER_API_KEY (from @tonapibot; optional but avoids rate limits), TONCENTER_ENDPOINT (optional).
const { HttpError } = require('../errors');

let walletP = null;
let chain = Promise.resolve(); // sends are serialised: every transfer needs the next seqno

const configured = () => (process.env.TON_MNEMONIC || '').trim().split(/\s+/).length >= 12;

async function wallet() {
  if (!configured()) throw new HttpError(503, 'TON_OFF', 'TON hamyon sozlanmagan (TON_MNEMONIC)');
  walletP = walletP || (async () => {
    const { TonClient, WalletContractV4, WalletContractV5R1 } = require('@ton/ton');
    const { mnemonicToPrivateKey } = require('@ton/crypto');
    const key = await mnemonicToPrivateKey(process.env.TON_MNEMONIC.trim().split(/\s+/));
    const W = (process.env.TON_WALLET_VERSION || 'w5').toLowerCase().startsWith('v4') ? WalletContractV4 : WalletContractV5R1;
    const contract = W.create({ workchain: 0, publicKey: key.publicKey });
    const client = new TonClient({
      endpoint: process.env.TONCENTER_ENDPOINT || 'https://toncenter.com/api/v2/jsonRPC',
      apiKey: process.env.TONCENTER_API_KEY || undefined,
    });
    return { key, contract, client, opened: client.open(contract) };
  })().catch((e) => { walletP = null; throw e; });
  return walletP;
}

async function info() {
  const w = await wallet();
  const balance = await w.client.getBalance(w.contract.address);
  return { address: w.contract.address.toString({ bounceable: false }), balanceTon: Number(balance) / 1e9 };
}

/** Total TON (nanotons) a Marketapp transaction asks for. */
const totalNano = (tx) => (tx.messages || []).reduce((s, m) => s + BigInt(m.amount), 0n);

/**
 * Signs and sends a Marketapp transaction. Checks the safety cap and the balance first,
 * then waits until the wallet's seqno moves (the transfer is accepted on chain).
 */
function send(tx, maxTon) {
  const run = async () => {
    const { Address, Cell, beginCell, internal, SendMode, loadStateInit } = require('@ton/core');
    const w = await wallet();
    if (!tx || !Array.isArray(tx.messages) || !tx.messages.length) throw new Error("Marketapp bo'sh tranzaksiya qaytardi");
    const nano = totalNano(tx);
    if (Number(nano) / 1e9 > maxTon) throw new Error(`Xavfsizlik chegarasi: ${Number(nano) / 1e9} TON > ${maxTon} TON (/narx ton_max)`);
    if (tx.validUntil && tx.validUntil * 1000 < Date.now()) throw new Error("Tranzaksiya muddati o'tgan");
    const bal = await w.client.getBalance(w.contract.address);
    if (bal < nano + 50_000_000n) throw new Error(`Hamyonda TON yetarli emas: ${Number(bal) / 1e9} TON bor, ${Number(nano) / 1e9} TON kerak`);
    const messages = tx.messages.map((m) => internal({
      to: Address.parse(m.address),
      value: BigInt(m.amount),
      bounce: false,
      body: m.payload ? Cell.fromBase64(m.payload) : beginCell().endCell(),
      init: m.stateInit ? loadStateInit(Cell.fromBase64(m.stateInit).beginParse()) : undefined,
    }));
    const seqno = await w.opened.getSeqno();
    await w.opened.sendTransfer({ seqno, secretKey: w.key.secretKey, messages, sendMode: SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS });
    for (let i = 0; i < 30; i++) { // up to ~90 s
      await new Promise((r) => setTimeout(r, 3000));
      const s = await w.opened.getSeqno().catch(() => seqno);
      if (s > seqno) return { seqno, ton: Number(nano) / 1e9 };
    }
    // Not confirmed in time: it may still land. The caller must NOT refund automatically.
    const err = new Error('TON tranzaksiya hali tasdiqlanmadi (seqno ' + seqno + ')');
    err.unconfirmed = true; err.seqno = seqno;
    throw err;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

module.exports = { configured, info, send, totalNano };
