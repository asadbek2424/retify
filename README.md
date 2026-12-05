# Rentify — Telegram Mini App

Telegram sovg'alarini sotib olish, ijaraga olish, kundalik spin, VIP, vazifalar va referal bonuslar.
Dizayn: Dark Purple Luxury (qora + binafsha, glassmorphism, 3D obyektlar).

## Texnologiyalar
- **Backend:** Node.js 22.5+ · Express · SQLite (Node'ning o'ziga o'rnatilgan `node:sqlite`, alohida baza serveri kerak emas)
- **Frontend:** vanilla JS (ES modules), build bosqichi yo'q — `public/` papkasi to'g'ridan-to'g'ri beriladi
- **Auth:** Telegram WebApp `initData` har so'rovda serverda HMAC bilan tekshiriladi
- **To'lov:** Telegram Stars (faqat `BOT_TOKEN` yetarli) + admin orqali qo'lda to'ldirish

## Ishga tushirish
```bash
npm install
cp .env.example .env      # qiymatlarni to'ldiring
npm start
```
Lokal test (Telegramsiz): `DEV_AUTH=1 npm start` va `http://localhost:3000` ni oching.
Testlar: `npm test` (9 ta test: auth, xarid, takroriy so'rov, ijara, spin limiti, vazifa, VIP, referal, webhook).

## Botni ulash
1. @BotFather → botingiz → **Bot Settings → Menu Button** → URL: `WEBAPP_URL`.
2. (Referal havola uchun) @BotFather → `/newapp` → qisqa nom → `.env` dagi `WEBAPP_SHORT_NAME`.
3. Server ishga tushganda webhook avtomatik o'rnatiladi (`BOT_TOKEN`, `WEBAPP_URL`, `WEBHOOK_SECRET` bo'lsa).
4. Kanal vazifasi ishlashi uchun botni kanalga **admin** qiling va `src/seed.js` dagi `@rentify_uz` ni o'z kanalingizga almashtiring (birinchi ishga tushirishdan oldin).

## Admin buyruqlari (botda, faqat ADMIN_IDS)
| Buyruq | Vazifasi |
|---|---|
| `/add USER_ID SUMMA [izoh]` | Karta orqali pul olgandan keyin balansni to'ldirish |
| `/orders` | Yetkazilishi kutilayotgan buyurtmalar |
| `/done ORDER_ID` | Buyurtma yetkazildi (foydalanuvchiga xabar boradi) |
| `/refund ORDER_ID` | Bekor qilish va pulni qaytarish |

Har bir yangi xarid va ijara adminlarga xabar qilinadi. Ijara muddati tugaganda status avtomatik `Tugagan` bo'ladi, foydalanuvchi va admin xabar oladi.

## Muhim qoidalar (kodda)
- Balans faqat serverda o'zgaradi, har bir harakat `ledger` jadvaliga yoziladi.
- Har bir xarid/ijara/spin/VIP so'rovi `Idempotency-Key` bilan keladi: bir xil so'rov ikki marta bajarilmaydi.
- Spin sovrini serverda `crypto.randomInt` bilan aniqlanadi; kunlik limit Toshkent vaqti bo'yicha (VIP: 2 marta).
- Narxlar, chegirmalar, spin ehtimollari: `src/api.js` boshida va `src/seed.js` da.

## Railway'ga deploy
1. Repo'ni Railway'ga ulang, start buyrug'i: `npm start`.
2. **Volume** qo'shing (masalan `/data`) va `DB_PATH=/data/rentify.db` qiling — aks holda har deployda baza o'chadi.
3. `.env.example` dagi o'zgaruvchilarni Railway Variables'ga kiriting.

## Assetlar
`public/assets/rentify/` — `logo, gifts, categories, badges, banners, spin-wheel, navigation, ui-elements`.
Hozirgi rasmlar dizayn mockupidan kesib olingan vaqtinchalik versiyalar. Yuqori sifatli PNG'larni **xuddi shu nom bilan** almashtirsangiz, kodni o'zgartirish shart emas.
