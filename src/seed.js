// Initial catalogue. Runs only when tables are empty, so edits made later in the DB are kept.
// Prices are starting values: change them here before the first launch, or in the DB afterwards.
const { db } = require('./db');

const A = '/assets/rentify/';

function seed() {
  if (!db.prepare('SELECT COUNT(*) n FROM products').get().n) {
    const ins = db.prepare(`INSERT INTO products
      (type,name,description,category,image,price,old_price,rent_day,stock,rent_units,is_new,popularity,needs_input,sort)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const gifts = [
      ['Heart Gem', "Qizil yurak-tosh. Sevgi izhori uchun eng ko'p tanlanadigan sovg'a.", 'love', 'gifts/heart-gem.png', 89000, null, 4500, 20, 5, 0, 95, 1],
      ['Royal Crown', "Oltin toj — profilingizdagi eng hashamatli belgi.", 'luxury', 'gifts/royal-crown.png', 149000, 169000, 7900, 8, 3, 0, 88, 2],
      ['Love Bear', "Yurak ushlagan ayiqcha. Yaqin insoningizga iliq sovg'a.", 'love', 'gifts/love-bear.png', 99000, null, 4900, 15, 4, 1, 80, 3],
      ['Star Sign', "Yorqin oltin yulduz — omad va muvaffaqiyat ramzi.", 'classic', 'gifts/star-sign.png', 79000, 89000, 3900, 25, 6, 0, 70, 4],
      ['Sapphire', "Moviy yoqut. Kam uchraydigan kolleksiya sovg'asi.", 'luxury', 'gifts/sapphire.png', 119000, null, 5900, 6, 2, 1, 60, 5],
      ['Rose', "Qizil atirgul — klassik va nafis.", 'love', 'gifts/rose.png', 59000, null, 2900, 30, 6, 1, 75, 6],
    ];
    for (const g of gifts) ins.run('gift', g[0], g[1], g[2], A + g[3], g[4], g[5], g[6], g[7], g[8], g[9], g[10], null, g[11]);
    const games = [
      ['PUBG Mobile 60 UC', "O'yinchi ID raqamingizga tushiriladi.", 'pubg', 12000],
      ['PUBG Mobile 325 UC', "O'yinchi ID raqamingizga tushiriladi.", 'pubg', 58000],
      ['PUBG Mobile 660 UC', "O'yinchi ID raqamingizga tushiriladi.", 'pubg', 112000],
      ['Free Fire 100 olmos', "O'yinchi ID raqamingizga tushiriladi.", 'freefire', 13000],
      ['Free Fire 520 olmos', "O'yinchi ID raqamingizga tushiriladi.", 'freefire', 62000],
    ];
    games.forEach((g, i) => ins.run('game', g[0], g[1], g[2], A + 'categories/games.png', g[3], null, null, 999, 0, 0, 50 - i, 'player_id', 100 + i));
  }
  if (!db.prepare('SELECT COUNT(*) n FROM vip_plans').get().n) {
    const ins = db.prepare('INSERT INTO vip_plans (months, price) VALUES (?,?)');
    [[1, 49000], [3, 129000], [12, 399000]].forEach((p) => ins.run(...p));
  }
  if (!db.prepare('SELECT COUNT(*) n FROM tasks').get().n) {
    const ins = db.prepare('INSERT INTO tasks (kind,title,target,reward,xp,sort) VALUES (?,?,?,?,?,?)');
    // Channel tasks need the bot to be an admin of that channel. Replace @rentify_uz with your channel.
    ins.run('channel', '@rentify_uz kanaliga obuna bo\'ling', '@rentify_uz', 1000, 50, 1);
    ins.run('first_purchase', "Birinchi xaridni qiling", null, 2000, 100, 2);
    ins.run('invite', "3 ta do'stingizni taklif qiling", '3', 5000, 200, 3);
  }
  if (!db.prepare('SELECT COUNT(*) n FROM banners').get().n) {
    const ins = db.prepare('INSERT INTO banners (title,subtitle,image,target,sort) VALUES (?,?,?,?,?)');
    ins.run('Royal Crown −12%', "Faqat shu hafta! 169 000 so'm o'rniga 149 000 so'm", A + 'banners/crown-purple.png', 'product:2', 1);
    ins.run("Sovg'ani ijaraga oling", "Kuniga 2 900 so'mdan, 1–30 kun", A + 'gifts/gift-box-purple.png', 'page:rent', 2);
  }
}

module.exports = { seed };
