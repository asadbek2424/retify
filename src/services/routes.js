// /api/services/* — used by the Mini App service pages.
const { all } = require('../db');
const { HttpError } = require('../errors');
const core = require('./core');
const marketapp = require('./marketapp');
const O = require('../orders');

function mount(r, idempotent) {
  r.get('/services', async (_req, res) => res.json(await core.prices()));

  // Shows the recipient's name/photo before paying (needs Marketapp).
  r.post('/services/recipient', async (req, res) => {
    const { service, username } = req.body || {};
    const u = marketapp.cleanUsername(username);
    if (!/^[A-Za-z0-9_]{4,32}$/.test(u)) throw new HttpError(400, 'BAD_USERNAME', "Telegram username noto'g'ri");
    if (!marketapp.configured()) return res.json({ username: u, name: null, photo: null, checked: false });
    try {
      const x = service === 'premium' ? await marketapp.premiumRecipient(u) : await marketapp.starsRecipient(u);
      res.json({ username: u, name: x.name || null, photo: x.photo || null, checked: true });
    } catch (e) {
      throw new HttpError(404, 'NO_RECIPIENT', "Bunday foydalanuvchi topilmadi yoki unga yuborib bo'lmaydi");
    }
  });

  r.get('/services/smm', async (req, res) => {
    const section = String(req.query.section || '');
    if (!core.SECTIONS[section]) throw new HttpError(400, 'BAD_SECTION', "Bo'lim noto'g'ri");
    const rows = await all('SELECT * FROM smm_services WHERE section=? ORDER BY category, rate', [section]);
    const items = [];
    for (const r0 of rows) items.push({ id: r0.id, title: r0.title || r0.name, category: r0.category, min: r0.min, max: r0.max, per1000: (await core.smmPrice(r0, 1000)).per1000 });
    res.json({ section, title: core.SECTIONS[section], items });
  });

  r.get('/services/numbers', async (_req, res) => res.json({ items: await core.numberCountries() }));

  r.post('/services/quote', async (req, res) => {
    const qt = await core.quote(await O.getUser(req.userId), req.body || {});
    res.json({ amount: qt.amount, ...core.describe(qt.request) });
  });

  r.post('/services/orders', idempotent(async (req) => {
    const o = await core.placeOrder(req.userId, req.body || {});
    return { ok: true, order: core.publicOrder(o), balance: (await O.getUser(req.userId)).balance };
  }));

  const own = async (req) => {
    const o = await core.getOrder(req.params.id);
    if (!o || o.user_id !== req.userId) throw new HttpError(404, 'NOT_FOUND', 'Buyurtma topilmadi');
    return o;
  };
  r.get('/services/orders/:id', async (req, res) => res.json({ order: core.publicOrder(await own(req)) }));
  r.post('/services/orders/:id/cancel', async (req, res) => res.json({ ok: true, order: await core.cancelNumber(req.userId, (await own(req)).id) }));
}

module.exports = { mount, availability: core.availability, userOrders: core.userOrders };
