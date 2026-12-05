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
Testlar: `npm test` (18 ta test: auth, xarid, takroriy so'rov, ijara, spin limiti, vazifa, VIP, referal, webhook va karta avto to'lovi — noyob summa, bank xabari, takroriy xabar, chek, muddat).

## Botni ulash
1. Menyu tugmasi server ishga tushganda avtomatik o'rnatiladi (qo'lda: @BotFather → **Bot Settings → Menu Button** → URL: `WEBAPP_URL`).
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
| `/sozlamalar` | Avto to'lov sozlamalari va userbot holati |
| `/karta RAQAM [Ism]` | Do'kon kartasi |
| `/qoshimcha 99` | Noyob qo'shimcha (0 = o'chiq) |
| `/muddat 30` | To'lash uchun daqiqa |
| `/bankbot CardXabarBot,...` | Bank xabari botlari ro'yxati |
| `/kanal @kanal` | Savdo e'lonlari kanali (`-` = o'chiq) |
| `/kutilmoqda` | Ochiq karta to'lovlari |
| `/tolandi ID` · `/rad ID` | Karta to'lovini qo'lda tasdiqlash / rad etish |
| `/userbot` · `/userbot holat` · `/userbot ochir` | Userbot'ni QR orqali ulash, holati, o'chirish |
| `/2fa PAROL` | Userbot 2 bosqichli paroli |
| *bank xabarini forward qilish* | Userbot o'rniga qo'lda yuborish, natija bir xil |

Har bir yangi xarid va ijara adminlarga xabar qilinadi. Ijara muddati tugaganda status avtomatik `Tugagan` bo'ladi, foydalanuvchi va admin xabar oladi.

## Karta orqali avto to'lov
1. **Noyob summa.** Mijoz balans to'ldirmoqchi yoki karta bilan xarid/ijara qilmoqchi bo'lsa, summaga 1–99 so'm qo'shiladi (masalan 50 000 → 50 037). Bir vaqtda ochiq ikki to'lovning summasi hech qachon bir xil bo'lmaydi. Mijozga karta raqami, aynan shu summa va qolgan vaqt ko'rsatiladi (`#/pay/ID` sahifasi).
2. **Bank xabari.** Kartaga ulangan CardXabar (@CardXabarBot) xabar yuboradi. Oddiy bot boshqa botning xabarini o'qiy olmaydi, shuning uchun alohida Telegram akkaunt (userbot, `src/userbot.js`, gramjs — Telethon'ning Node.js varianti) xabarlarni o'qiydi. U hech narsa yubormaydi. Userbot ishlamasa, admin bank xabarini botga **forward** qilsa ham bo'ladi.
3. **Moslashtirish** (`src/cardpay.js`). Summa faqat `➕` qatoridan olinadi, `💵` qoldiq qatoridan emas. Karta oxirgi 4 raqami tekshiriladi. Shu summadagi, hali to'lanmagan va muddati o'tmagan to'lov topilsa: pul balansga tushadi; buyurtma bo'lsa, xarid yoki ijara darhol bajariladi (noyob qo'shimcha balansda qoladi). Mijozga xabar boradi, savdo kanaliga e'lon chiqadi. Har bir bank xabari xeshi bilan saqlanadi: bir xil xabar ikki marta kelsa ham pul bir marta yoziladi.
4. **Avtomatik bo'lmasa.** Mos to'lov topilmasa, xabar adminga boradi (`/tolandi ID` bilan qo'lda tasdiqlanadi). Mijoz chek skrinshotini yuklasa, to'lov «tekshiruvda» holatiga o'tadi va adminlarga ✅ / ❌ tugmali rasm keladi.

Holatlar: `pending` (kutilmoqda) → bank xabari → `paid` → xarid/ijara · `pending` → chek → `review` → ✅ → `paid` · `pending` → vaqt tugadi → `cancelled`. Muddat tugaganidan keyin kelgan, lekin muddat ichida yuborilgan bank xabari ham qabul qilinadi.

**Userbot'ni ulash:** my.telegram.org → API development tools → `TG_API_ID`, `TG_API_HASH` ni env'ga qo'ying. Botga `/userbot` yozing, kelgan QR'ni CardXabar xabarlarini oladigan akkauntda skanerlang: Sozlamalar → Qurilmalar → Qurilmani ulash. 2 bosqichli parol bo'lsa `/2fa PAROL` (xabar darhol o'chiriladi). Sessiya bazaga saqlanadi, shuning uchun Railway'da Volume shart.

## Muhim qoidalar (kodda)
- Balans faqat serverda o'zgaradi, har bir harakat `ledger` jadvaliga yoziladi.
- Har bir xarid/ijara/spin/VIP so'rovi `Idempotency-Key` bilan keladi: bir xil so'rov ikki marta bajarilmaydi.
- Spin sovrini serverda `crypto.randomInt` bilan aniqlanadi; kunlik limit Toshkent vaqti bo'yicha (VIP: 2 marta).
- Narxlar, chegirmalar, spin ehtimollari: `src/api.js` boshida va `src/seed.js` da.

## Railway'ga deploy
1. Railway → **New Project → Deploy from GitHub repo** → shu repo. Start buyrug'i, health check va qayta ishga tushirish `railway.json` da tayyor.
2. Servis → **Settings → Networking → Generate Domain**. Server bu domenni `RAILWAY_PUBLIC_DOMAIN` dan o'zi oladi.
3. Servisga **Volume** qo'shing (mount path masalan `/data`). Baza o'zi `RAILWAY_VOLUME_MOUNT_PATH` ichiga yoziladi. Volume bo'lmasa har deployda baza o'chadi.
4. **Variables** ga faqat ikkitasini kiriting: `BOT_TOKEN` va `ADMIN_IDS`. Userbot uchun `TG_API_ID`, `TG_API_HASH` ham qo'shing.

Qolganini server o'zi aniqlaydi: production rejimi, `WEBAPP_URL`, `DB_PATH`, `WEBHOOK_SECRET` (BOT_TOKEN dan hisoblanadi), `BOT_USERNAME` (Telegram'dan so'raladi). Ishga tushganda webhook va botning menyu tugmasi ham avtomatik o'rnatiladi. Biror narsa yetishmasa, Railway **Deploy Logs** da ⚠️ bilan yoziladi.

Barcha o'zgaruvchilar va izohlari: `.env.example`.

## Assetlar
`public/assets/rentify/` — `logo, gifts, categories, badges, banners, spin-wheel, navigation, ui-elements`.
Hozirgi rasmlar dizayn mockupidan kesib olingan vaqtinchalik versiyalar. Yuqori sifatli PNG'larni **xuddi shu nom bilan** almashtirsangiz, kodni o'zgartirish shart emas.
