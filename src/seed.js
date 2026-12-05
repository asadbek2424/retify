// Initial catalogue. Each part runs only when its table (or product type) is empty, so later DB edits are kept.
// Prices are starting values: change them here before the first launch, or in the DB afterwards.
const { one, q, tx } = require('./db');

const A = '/assets/rentify/';
const empty = async (sql) => !(await one(sql)).n;
const INS_PRODUCT = `INSERT INTO products
  (type,name,description,category,image,price,old_price,rent_day,stock,rent_units,is_new,popularity,needs_input,sort)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

async function seed() {
  await tx(async () => {
    await q("SELECT pg_advisory_xact_lock(hashtext('seed'))");
    if (await empty("SELECT COUNT(*) n FROM products WHERE type IN ('gift','game')")) {
      const gifts = [
        ['Heart Gem', "Qizil yurak-tosh. Sevgi izhori uchun eng ko'p tanlanadigan sovg'a.", 'love', 'gifts/heart-gem.png', 89000, null, 4500, 20, 5, false, 95, 1],
        ['Royal Crown', "Oltin toj — profilingizdagi eng hashamatli belgi.", 'luxury', 'gifts/royal-crown.png', 149000, 169000, 7900, 8, 3, false, 88, 2],
        ['Love Bear', "Yurak ushlagan ayiqcha. Yaqin insoningizga iliq sovg'a.", 'love', 'gifts/love-bear.png', 99000, null, 4900, 15, 4, true, 80, 3],
        ['Star Sign', "Yorqin oltin yulduz — omad va muvaffaqiyat ramzi.", 'classic', 'gifts/star-sign.png', 79000, 89000, 3900, 25, 6, false, 70, 4],
        ['Sapphire', "Moviy yoqut. Kam uchraydigan kolleksiya sovg'asi.", 'luxury', 'gifts/sapphire.png', 119000, null, 5900, 6, 2, true, 60, 5],
        ['Rose', "Qizil atirgul — klassik va nafis.", 'love', 'gifts/rose.png', 59000, null, 2900, 30, 6, true, 75, 6],
      ];
      for (const g of gifts) await q(INS_PRODUCT, ['gift', g[0], g[1], g[2], A + g[3], g[4], g[5], g[6], g[7], g[8], g[9], g[10], null, g[11]]);
      const games = [
        ['PUBG Mobile 60 UC', "O'yinchi ID raqamingizga tushiriladi.", 'pubg', 12000],
        ['PUBG Mobile 325 UC', "O'yinchi ID raqamingizga tushiriladi.", 'pubg', 58000],
        ['PUBG Mobile 660 UC', "O'yinchi ID raqamingizga tushiriladi.", 'pubg', 112000],
        ['Free Fire 100 olmos', "O'yinchi ID raqamingizga tushiriladi.", 'freefire', 13000],
        ['Free Fire 520 olmos', "O'yinchi ID raqamingizga tushiriladi.", 'freefire', 62000],
      ];
      let i = 0;
      for (const g of games) { await q(INS_PRODUCT, ['game', g[0], g[1], g[2], A + 'categories/games.png', g[3], null, null, 999, 0, false, 50 - i, 'player_id', 100 + i]); i++; }
    }
    if (await empty("SELECT COUNT(*) n FROM products WHERE type='sub'")) {
      // Subscriptions are delivered by an admin to the client's e-mail (/done ORDER_ID).
      const subs = [
        ['Notion Plus · 1 oy', "Notion Plus obunasi e-mail manzilingizga ulanadi.", 'notion', 'subs/notion.svg', 69000],
        ['Gemini Advanced · 1 oy', "Google AI Pro (Gemini Advanced) obunasi e-mail manzilingizga.", 'gemini', 'subs/gemini.svg', 119000],
        ['CapCut Pro · 1 oy', "CapCut Pro obunasi e-mail manzilingizga.", 'capcut', 'subs/capcut.svg', 59000],
      ];
      let i = 0;
      for (const s of subs) { await q(INS_PRODUCT, ['sub', s[0], s[1], s[2], A + s[3], s[4], null, null, 999, 0, true, 40 - i, 'email', 200 + i]); i++; }
    }
    if (await empty('SELECT COUNT(*) n FROM vip_plans')) {
      for (const p of [[1, 49000], [3, 129000], [12, 399000]]) await q('INSERT INTO vip_plans (months, price) VALUES (?,?)', p);
    }
    if (await empty('SELECT COUNT(*) n FROM tasks')) {
      const ins = 'INSERT INTO tasks (kind,title,target,reward,xp,sort) VALUES (?,?,?,?,?,?)';
      // Channel tasks need the bot to be an admin of that channel. Replace @rentify_uz with your channel.
      await q(ins, ['channel', "@rentify_uz kanaliga obuna bo'ling", '@rentify_uz', 1000, 50, 1]);
      await q(ins, ['first_purchase', 'Birinchi xaridni qiling', null, 2000, 100, 2]);
      await q(ins, ['invite', "3 ta do'stingizni taklif qiling", '3', 5000, 200, 3]);
    }
    if (await empty('SELECT COUNT(*) n FROM banners')) {
      const ins = 'INSERT INTO banners (title,subtitle,image,target,sort) VALUES (?,?,?,?,?)';
      await q(ins, ['Royal Crown −12%', "Faqat shu hafta! 169 000 so'm o'rniga 149 000 so'm", A + 'banners/crown-purple.png', 'product:2', 1]);
      await q(ins, ["Sovg'ani ijaraga oling", "Kuniga 2 900 so'mdan, 1–30 kun", A + 'gifts/gift-box-purple.png', 'page:rent', 2]);
    }
  });
}

module.exports = { seed };
