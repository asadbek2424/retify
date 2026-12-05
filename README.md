# Rentify — Telegram Mini App

Telegram sovg'alarini sotib olish, ijaraga olish, kundalik spin, VIP, vazifalar va referal bonuslar.
Dizayn: Dark Purple Luxury (qora + binafsha, glassmorphism, 3D obyektlar).

## Texnologiyalar
- **Backend:** Node.js 22.5+ · Express 5 · PostgreSQL (`pg`)
- **Frontend:** vanilla JS (ES modules), build bosqichi yo'q — `public/` papkasi to'g'ridan-to'g'ri beriladi
- **Auth:** Telegram WebApp `initData` har so'rovda serverda HMAC bilan tekshiriladi
- **To'lov:** Telegram Stars, karta orqali avto to'lov (CardXabar), admin orqali qo'lda to'ldirish
- **Xizmatlar:** Stars va Premium (Marketapp + TON), Nakrutka va TG Pro (SMM panel), virtual raqamlar (SMS provayder), o'yinlar va obunalar (admin yetkazadi)

## Ishga tushirish
```bash
npm install
cp .env.example .env      # qiymatlarni to'ldiring
npm start
```
Lokal PostgreSQL kerak (`DATABASE_URL`, standart: `postgres://rentify:rentify@localhost:5432/rentify_dev`). Jadvallar ishga tushganda o'zi yaratiladi.
Lokal test (Telegramsiz): `DEV_AUTH=1 npm start` va `http://localhost:3000` ni oching.
Testlar: `npm test` (23 ta test; har fayl o'zining vaqtinchalik bazasida ishlaydi, `TEST_PG_URL` — CREATE DATABASE huquqi bor ulanish). Marketapp, SMM panel va SMS provayder testlarda soxta server bilan almashtiriladi.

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

**Userbot'ni ulash:** my.telegram.org → API development tools → `TG_API_ID`, `TG_API_HASH` ni env'ga qo'ying. Botga `/userbot` yozing, kelgan QR'ni CardXabar xabarlarini oladigan akkauntda skanerlang: Sozlamalar → Qurilmalar → Qurilmani ulash. 2 bosqichli parol so'ralsa, parolni shu chatga oddiy xabar qilib yozing (xabar darhol o'chiriladi). Sessiya PostgreSQL bazaga saqlanadi, deploydan keyin ham saqlanib qoladi.

## Muhim qoidalar (kodda)
- Balans faqat serverda o'zgaradi, har bir harakat `ledger` jadvaliga yoziladi.
- Har bir xarid/ijara/spin/VIP so'rovi `Idempotency-Key` bilan keladi: bir xil so'rov ikki marta bajarilmaydi.
- Spin sovrini serverda `crypto.randomInt` bilan aniqlanadi; kunlik limit Toshkent vaqti bo'yicha (VIP: 2 marta).
- Narxlar, chegirmalar, spin ehtimollari: `src/api.js` boshida va `src/seed.js` da.

## Railway'ga deploy
1. Railway → **New Project → Deploy from GitHub repo** → shu repo. Start buyrug'i, health check va qayta ishga tushirish `railway.json` da tayyor.
2. Servis → **Settings → Networking → Generate Domain**. Server bu domenni `RAILWAY_PUBLIC_DOMAIN` dan o'zi oladi.
3. **SQL baza:** loyihada **+ New → Database → Add PostgreSQL**. Keyin Rentify servisi → **Variables → New Variable**: nomi `DATABASE_URL`, qiymati `${{Postgres.DATABASE_URL}}` (Railway havolasi, parolni qo'lda yozmaysiz). Jadvallar birinchi ishga tushishda o'zi yaratiladi. Eski Volume endi kerak emas.
4. **Variables** ga: `BOT_TOKEN`, `ADMIN_IDS`, `DATABASE_URL` (yuqoridagi havola). Userbot uchun `TG_API_ID`, `TG_API_HASH`. Xizmatlar uchun quyidagi bo'limdagi kalitlar.

Qolganini server o'zi aniqlaydi: production rejimi, `WEBAPP_URL`, `WEBHOOK_SECRET` (BOT_TOKEN dan hisoblanadi), `BOT_USERNAME` (Telegram'dan so'raladi). Ishga tushganda webhook va botning menyu tugmasi ham avtomatik o'rnatiladi. Biror narsa yetishmasa, Railway **Deploy Logs** da ⚠️ bilan yoziladi.

Barcha o'zgaruvchilar va izohlari: `.env.example`.

## Xizmatlar va API'larni qayerdan olish
| Xizmat | Qayerdan | Env |
|---|---|---|
| **Stars, Premium** | [marketapp.org](https://marketapp.org) → TON hamyonni ulang → API bo'limida token yarating. Marketapp Fragment narxida Stars/Premium sotadi, to'lov TON'da | `MARKETAPP_TOKEN` |
| TON hamyon (Stars/Premium to'lovi) | Tonkeeper'da **alohida yangi hamyon** oching, 24 so'zni saqlang, unga ishlash uchun ozroq TON soling. Asosiy hamyoningizni bermang | `TON_MNEMONIC`, `TON_WALLET_VERSION` |
| Toncenter kaliti | Telegram'da @tonapibot → bepul API kalit | `TONCENTER_API_KEY` |
| **Nakrutka, TG Pro** | Istalgan SMM panel (standart "API v2"): ro'yxatdan o'ting, balans to'ldiring, **API** sahifasidan manzil va kalitni oling | `SMM_API_URL`, `SMM_API_KEY` |
| **Raqamlar** | SMS-Activate protokolini (`handler_api.php`, `getNumber`/`getStatus`) qo'llaydigan provayder. Saytidagi API hujjatida shu protokol borligini tekshiring | `SMS_API_URL`, `SMS_API_KEY` |
| O'yinlar (PUBG UC, Free Fire), Obunalar (Notion, Gemini, CapCut) | API shart emas: mijoz ID/e-mail yozadi, sizga botda xabar keladi, yetkazib `/done ID` bosasiz | — |
| Userbot (karta avto to'lovi) | my.telegram.org → API development tools | `TG_API_ID`, `TG_API_HASH` |

Qanday ishlaydi:
- **Stars/Premium:** mijoz balansidan pul yechiladi → Marketapp tranzaksiya qaytaradi → server uni TON hamyondan imzolab yuboradi → Fragment yetkazadi. Xato bo'lsa pul balansga avtomatik qaytadi. `TON_MNEMONIC` bo'lmasa buyurtma adminga keladi (`/xdone` yoki `/xrefund`). Bitta buyurtma `TON_MAX_PER_ORDER` dan ko'p TON yubora olmaydi.
- **Nakrutka/TG Pro:** `/smm sync` → `/smm list telegram` → kerakli xizmatni `/smm on ID nakrutka Telegram obunachi` bilan ilovaga chiqarasiz. Narx = panel narxi × `SMM_RATE_UZS` × (1 + ustama). Panel qisman bajarsa, qolgan qismi pulini server qaytaradi.
- **Raqamlar:** mijoz davlatni tanlaydi → raqam beriladi → SMS kod ilovada va botda chiqadi. 20 daqiqada kod kelmasa yoki mijoz bekor qilsa, pul qaytadi.
- Barcha xizmatlar karta orqali ham to'lanadi (noyob summa, CardXabar).

Admin buyruqlari (xizmatlar): `/xizmatlar` (holat, TON va panel balansi), `/narx stars 230`, `/narx premium3 180000`, `/narx smm_kurs 12800`, `/narx smm_ustama 50`, `/narx sms_kurs 140`, `/narx ton_max 50`, `/smm sync|list|on|off`, `/xorders`, `/xdone ID`, `/xrefund ID`.

## Assetlar
`public/assets/rentify/` — `logo, gifts, categories, badges, banners, spin-wheel, navigation, ui-elements`.
Hozirgi rasmlar dizayn mockupidan kesib olingan vaqtinchalik versiyalar. Yuqori sifatli PNG'larni **xuddi shu nom bilan** almashtirsangiz, kodni o'zgartirish shart emas.
