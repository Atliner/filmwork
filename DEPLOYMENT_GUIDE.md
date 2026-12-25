# Filmwork — راهنمای استقرار روی cPanel Linux

این راهنما برای MySQL 8، Node.js 18.18 یا جدیدتر، HTTPS و قابلیت **Setup Node.js App** در cPanel نوشته شده است. برنامه یک سرویس Node دارد که API، رابط وب و هر دو ربات تلگرام را اجرا می‌کند؛ بنابراین فقط یک Application لازم است.

> **نکته امنیتی مهم:** توکن ربات خصوصی در سورس هاردکد نشده است. هاردکد کردن توکن، آن را وارد Git و نسخه‌های پشتیبان می‌کند. `ADMIN_BOT_TOKEN` به‌همراه فهرست بسته `ADMIN_OWNER_IDS` همان جداسازی امنیتی موردنیاز را بدون افشای کلید فراهم می‌کند. کد کنسول مالک نیز بیرون پوشه عمومی است و فقط پس از ورود یک‌بارمصرف ربات خصوصی ارسال می‌شود.

## 1) پیش‌نیازها

- دامنه یا زیردامنه دارای گواهی SSL معتبر، برای مثال `stream.example.com`
- cPanel با Node.js `18.18+` (Node.js 20 LTS پیشنهاد می‌شود)
- MySQL `8.0+`
- دسترسی Terminal یا SSH برای اجرای `npm ci`
- دو ربات جداگانه از BotFather:
  1. ربات عمومی ورود و تحویل فایل
  2. ربات خصوصی مالک/ورود مدیریت/پارسر
- سه کانال خصوصی تلگرام برای نسخه اصلی و دو fallback؛ کانال چهارم اختیاری است

## 2) انتقال کد

کد را با Git Version Control خود cPanel یا SSH در مسیری داخل Home کاربر قرار دهید:

```bash
cd ~
git clone https://github.com/OWNER/REPOSITORY.git filmwork
cd ~/filmwork/backend
npm ci --omit=dev
```

فایل `frontend/styles.css` از قبل build شده و در Git قرار دارد؛ سرور production به Tailwind CLI نیاز ندارد. فقط برای تغییر طراحی و build مجدد CSS اجرا کنید:

```bash
cd ~/filmwork/backend
npm ci
npm run build:css
```

## 3) ساخت دیتابیس

1. از **MySQL Databases** یک database و یک user بسازید.
2. یک رمز تصادفی طولانی برای user تعیین کنید.
3. user را با مجوزهای `SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, EXECUTE` به database متصل کنید.
4. از phpMyAdmin، database را انتخاب و `database/schema.sql` را Import کنید؛ یا در SSH:

```bash
mysql -u CPANEL_DB_USER -p CPANEL_DB_NAME < ~/filmwork/database/schema.sql
```

Schema از InnoDB و `utf8mb4` استفاده می‌کند و جدول‌ها را idempotent می‌سازد. جدول‌های `playback_progress` و `download_history` به‌ترتیب ادامه‌تماشا و تاریخچه ارسال فایل را نگه می‌دارند؛ شماره تلفن یا متن خصوصی تلگرام در این جدول‌ها ذخیره نمی‌شود. برای ارتقای ساختارهای موجود از migrationهای مربوط استفاده کنید؛ اجرای مجدد schema ستون‌های جدید را به جدول موجود اضافه نمی‌کند.

### migrationهای جدید (دسامبر ۲۰۲۶): عکس پروفایل، دعوت دوستان و دستگاه‌های فعال

برای نصب‌های موجود، این فایل را یک‌بار اجرا کنید (اجرای دوباره بی‌خطر است):

```bash
mysql -u CPANEL_DB_USER -p CPANEL_DB_NAME < ~/filmwork/database/migrations/2026-12-profile-referrals-sessions.sql
```

این migration به `users` ستون‌های `tg_photo_url`، `tg_photo_hash`، `tg_photo_synced_at`، `referral_code`، `referred_by` و `referral_rewarded_at` را اضافه می‌کند و جدول‌های `user_sessions` و `referral_rewards` را می‌سازد. تا وقتی این فایل اجرا نشده باشد:

- ورود کاربران همچنان کار می‌کند (توکن‌ها شناسهٔ نشست ندارند و بررسی لغو انجام نمی‌شود)،
- صفحهٔ پروفایل بدون عکس تلگرام، کارت دعوت و فهرست دستگاه‌ها بالا می‌آید و خطا نمی‌دهد.

پس از اجرا، برای هر ورود یک ردیف در `user_sessions` ساخته می‌شود و «پایان دادن به دستگاه» واقعاً توکن آن دستگاه را باطل می‌کند. عکس پروفایل فقط زمانی گرفته می‌شود که `AUTH_BOT_TOKEN` معتبر باشد و کاربر عکس عمومی داشته باشد؛ فایل‌ها در `backend/uploads/profiles/` نوشته می‌شوند و همان مسیر استاتیک `/uploads` آن‌ها را سرو می‌کند. در پایان یک procedure نگه‌داری به نام `promote_media_fallback` ایجاد می‌شود. API برای بازیابی به procedure وابسته نیست و همان جابه‌جایی را داخل transaction و با `SELECT ... FOR UPDATE` انجام می‌دهد. اگر host اجازه `CREATE ROUTINE` نمی‌دهد، فقط بخش بین `DROP PROCEDURE` و آخر فایل را حذف و import را تکرار کنید.

## 4) ساخت کلیدها و `.env`

```bash
cd ~/filmwork/backend
cp .env.example .env
chmod 600 .env
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 32   # AUTH_CODE_PEPPER
openssl rand -hex 32   # PHONE_ENCRYPTION_KEY
```

هر خروجی باید مستقل باشد. سپس `.env` را ویرایش کنید. مهم‌ترین متغیرها:

| متغیر | کاربرد |
|---|---|
| `APP_URL` | URL کامل HTTPS **دامنهٔ اصلی**، بدون slash پایانی |
| `CORS_ORIGINS` | originهای اضافی مجاز، جداشده با کاما (برای دامنه‌های دوم و سوم) |
| `DB_*` | اطلاعات MySQL ساخته‌شده در cPanel |
| `JWT_SECRET` | امضای sessionهای کاربر و مالک |
| `AUTH_CODE_PEPPER` | HMAC کدهای ورود و داده‌های ضدتقلب |
| `PHONE_ENCRYPTION_KEY` | AES-256-GCM شماره تلفن‌ها؛ تغییر آن اطلاعات قبلی را غیرقابل رمزگشایی می‌کند |
| `AUTH_BOT_TOKEN` | token ربات عمومی |
| `AUTH_BOT_USERNAME` | username ربات ورود، بدون `@` |
| `DOWNLOAD_BOT_TOKEN` | توکن ربات سوم، مخصوص تحویل فایل |
| `DOWNLOAD_BOT_USERNAME` | username ربات دریافت فایل، بدون `@` |
| `ADMIN_BOT_TOKEN` | token کاملاً مجزای ربات خصوصی |
| `ADMIN_OWNER_IDS` | Telegram numeric user ID مالک‌ها، با کاما |
| `*_CHAT_ID` | شناسه عددی کانال‌های مخزن، معمولاً با `-100` |

در production باید `NODE_ENV=production`، `TRUST_PROXY=1` و `APP_URL=https://...` باشد.

### نگه‌داری امن شماره تلفن

شماره تلفن در ستون `encrypted_phone` با AES-256-GCM و nonce تصادفی ذخیره می‌شود. API عمومی هرگز Telegram ID، username یا شماره را در دیدگاه‌ها برنمی‌گرداند؛ تنها `account_name` نمایش داده می‌شود. از سه secret فایل `.env` نسخه پشتیبان رمزگذاری‌شده نگه دارید.

## 5) آماده‌سازی تلگرام

### 5.1 ربات عمومی

1. در BotFather ربات ورود بسازید و token/username را در `AUTH_BOT_TOKEN` و `AUTH_BOT_USERNAME` بگذارید. این ربات فقط ورود و صدور کد را انجام می‌دهد.
2. یک ربات سوم بسازید و token/username را در `DOWNLOAD_BOT_TOKEN` و `DOWNLOAD_BOT_USERNAME` بگذارید. کاربران باید پیش از دریافت فایل یک‌بار `/start` را در آن بزنند.
3. ربات دانلود را در همه کانال‌های تنظیم‌شده storage administrator کنید. دسترسی لازم است تا `copyMessage` فایل را برای کاربر کپی کند.
4. ربات خصوصی مدیریت همچنان از `ADMIN_BOT_TOKEN` استفاده می‌کند و مستقل می‌ماند.

### 5.2 ربات خصوصی مدیریت

1. ربات دوم بسازید و token آن را فقط در `ADMIN_BOT_TOKEN` بگذارید.
2. numeric Telegram user ID مالک را در `ADMIN_OWNER_IDS` وارد کنید. پیام افراد دیگر بی‌صدا نادیده گرفته می‌شود.
3. ربات را administrator همه کانال‌های تنظیم‌شده کنید تا فایل را به fallbackها کپی کند.
4. `ADMIN_SOURCE_CHAT_ID` و `TELEGRAM_PRIMARY_CHAT_ID` معمولاً یک کانال هستند.

### 5.3 یافتن chat ID بدون سرویس شخص ثالث

پیش از اجرای production، ربات را به کانال اضافه کنید و یک پیام جدید بفرستید. موقتاً با token خودتان (آن را در chat، ticket یا Git قرار ندهید) اجرا کنید:

```bash
curl -s "https://api.telegram.org/bot${TOKEN}/getUpdates"
```

در JSON مقدار `channel_post.chat.id` را بردارید. بعد از ثبت IDها، برنامه را اجرا کنید. هم‌زمان نباید process دیگری `getUpdates` همان bot را مصرف کند.

### 5.4 لینک‌های private storage

برای کانال خصوصی، برنامه لینک `https://t.me/c/<internal-id>/<message-id>` می‌سازد. بررسی قطعی حذف فایل private با HTTP ممکن نیست؛ به همین دلیل `/api/download` از Telegram Bot API و `copyMessage` به‌عنوان health check قطعی استفاده می‌کند. اگر Telegram اعلام کند پیام حذف شده است، API در transaction:

1. primary معیوب را از رکورد خارج می‌کند؛
2. fallback 1 را به primary ارتقا می‌دهد؛
3. fallback 2 را به fallback 1 می‌برد؛
4. رخداد را در `media_health_events` ثبت می‌کند؛
5. همان درخواست کاربر را با نسخه سالم ادامه می‌دهد.

## 6) ساخت Node.js Application در cPanel

در **Setup Node.js App**:

- **Node.js version:** 20.x (یا حداقل 18.18)
- **Application mode:** Production
- **Application root:** `filmwork/backend`
- **Application URL:** دامنه/زیردامنه موردنظر، بدون sub-path ترجیحاً
- **Application startup file:** `app.js`  ← **نه** `server.js`

> **مهم:** Passenger (که cPanel از آن استفاده می‌کند) فایل startup را با `require()` بارگذاری می‌کند و آن را به‌عنوان ماژول اصلی اجرا نمی‌کند. اگر startup file را روی `server.js` بگذارید، شرط `if (require.main === module)` هرگز برقرار نمی‌شود، هیچ پورتی باز نمی‌شود و دامنه پاسخ **503 Service Unavailable** می‌دهد. فایل `app.js` دقیقاً برای همین ساخته شده و در هر حالتی سرور را بالا می‌آورد.

روی **Create** و سپس **Run NPM Install** بزنید. اگر UI وابستگی dev را نصب می‌کند مشکلی ندارد، ولی در SSH `npm ci --omit=dev` کم‌حجم‌تر است.

متغیرهای `.env` با `dotenv` بارگذاری می‌شوند. اگر سیاست host ذخیره secret در `.env` را منع می‌کند، همان مقادیر را در بخش **Environment Variables** cPanel قرار دهید؛ environment واقعی بر فایل مقدم است.

پس از هر تغییر:

```bash
cd ~/filmwork/backend
mkdir -p tmp
touch tmp/restart.txt
```

یا دکمه **Restart Application** را بزنید.

### یک process برای long polling

هر bot token فقط باید توسط یک process polling شود. تعداد instanceهای Application را روی **1** نگه دارید. اگر host برنامه‌های idle را متوقف می‌کند:

- در صورت دسترسی، `PassengerMinInstances 1` را برای app فعال کنید؛ یا
- هر پنج دقیقه یک cron محلی برای health endpoint بسازید:

```cron
*/5 * * * * /usr/bin/curl -fsS https://stream.example.com/api/health >/dev/null 2>&1
```

Cron جای SSL و process manager سالم را نمی‌گیرد. اگر host اجرای process پایدار Node/Telegram را ممنوع کرده است، بخش backend باید روی VPS/Node host پایدار اجرا شود و frontend همچنان می‌تواند روی cPanel بماند.

## 7) مجوز پوشه uploads

خلاقه‌های آپلودشده تبلیغات در `backend/uploads` قرار می‌گیرند:

```bash
cd ~/filmwork/backend
chmod 750 uploads
```

این پوشه در Git ignore شده است. آن را در برنامه backup cPanel قرار دهید. در استقرار release-based بهتر است پوشه‌ای پایدار بسازید و symlink کنید.

## 8) تست پس از استقرار

### Health check

```bash
curl -i https://stream.example.com/api/health
```

پاسخ مورد انتظار:

```json
{
  "status": "ok",
  "database": { "ok": true, "latencyMs": 3 },
  "bots": { "authentication": true, "administration": true },
  "timestamp": "..."
}
```

اگر دیتابیس در دسترس نباشد، همان endpoint کد `503` و `status: "degraded"` برمی‌گرداند تا مانیتورینگ آن را از 503 دامنه تشخیص دهد. اگر یکی از botها `false` است، `bots.status.lastError` و log اپ را ببینید. اکنون شکست ربات، سایت را از کار نمی‌اندازد: فقط همان ربات در پس‌زمینه هر پنج دقیقه دوباره تلاش می‌کند.

### اگر دامنه 503 داد

1. در cPanel → **Setup Node.js App** مقدار **Application startup file** باید `app.js` باشد؛ اگر `server.js` است عوض کنید و Restart بزنید.
2. دامنه را باز کنید. به‌جای صفحه 503 خالی، صفحه‌ای فارسی با **علت دقیق** و فهرست متغیرهای تنظیم‌نشده نمایش داده می‌شود (هیچ مقدار محرمانه‌ای در آن صفحه نیست). همان متن را رفع کنید و Restart بزنید.
3. اگر پیام `EADDRINUSE` دیدید، یک instance قدیمی هنوز روی پورت است: در cPanel روی **Stop Application** بزنید و دوباره Start کنید.
4. اگر پیام `409 Conflict` دیدید، بیش از یک process همان bot token را poll می‌کند؛ instance را روی 1 نگه دارید.
5. لاگ خطای Passenger در `stderr.log` پوشه Application یا بخش **Errors** در cPanel است.

### تست محلی سورس

```bash
cd ~/filmwork/backend
npm test
node --check app.js
node --check server.js
```

### مسیر کامل تست عملی

1. یک پست metadata را برای ربات خصوصی forward کنید، متن آن را paste کنید، یا لینک عمومی `t.me/channel/message` را بفرستید. نمونه قالب قابل تشخیص:

   ```text
   عنوان: Dune Part Two
   IMDb: 8.7
   سال انتشار: 2024
   ژانر: علمی تخیلی، ماجراجویی
   خلاصه داستان: متن خلاصه
   ```

2. ربات UUID اثر را برمی‌گرداند.
3. در Channel 1 دستور زیر را بفرستید:

   ```text
   #اثر 550e8400-e29b-41d4-a716-446655440000 #نسخه DigiMovies #نوع سافتساب #زیرنویس مجزا #رزولوشن 1080p #سریال S01.E01 #کیفیت WEB-DL #انکودر x265
   ```

4. ویدیو و، برای `#زیرنویس مجزا`، فایل `.srt` را حداکثر ده ثانیه بعد بفرستید.
5. وجود پیام در همه کانال‌های تنظیم‌شده و کارت نسخه در سایت را بررسی کنید.
6. در سایت، ربات عمومی را باز کنید، contact را share کنید و کد شش‌رقمی را وارد کنید.
7. یک download را انتخاب کنید؛ پس از pre-roll و هشدار، فایل باید در گفت‌وگوی ربات عمومی کپی شود.
8. برای آزمون recovery، فقط پیام primary را حذف کنید و همان download را بزنید. رکورد باید خودکار به fallback 1 ارتقا یابد.

## 9) کنسول مالک و تبلیغ‌دهندگان

کنسول مالک URL عمومی یا bundle عمومی ندارد:

1. در **ربات خصوصی** دستور `/panel` را بزنید.
2. ربات یک URL تصادفی یک‌بارمصرف با اعتبار پنج دقیقه می‌دهد.
3. API token را مصرف می‌کند، cookie `HttpOnly + SameSite=Strict + Secure` می‌سازد و سپس فایل‌های کنسول را تحویل می‌دهد.
4. بخش‌های کنسول: **داشبورد** (آمار عددی و نموداری)، **همه محتوا** (کارت با پوستر، سال، فصل/قسمت، کیفیت‌ها، بازدید، ویرایش و حذف)، **افزودن محتوا** (خواندن خودکار از لینک/متن پست تلگرام، ساخت نسخه‌های زیرنویس و دوبله و لینک‌ها)، **کاربران**، **تبلیغات** و **راهنمای ربات**.
5. از کنسول می‌توان اثرها و تبلیغات را publish/approve کرد، نقش کاربر را به advertiser تغییر داد و کیف پول را شارژ کرد.
6. فقط برای نصب‌های قدیمی فاقد ساختار پنل نسخه ۲، پس از بکاپ و بررسی ستون‌ها، مایگریشن زیر اجرا شود. این فایل تکرارپذیر نیست و اجرای مجدد روی دیتابیس جدید یا نیمه‌مهاجرت‌شده ممکن است خطای ستون تکراری بدهد:
   `mysql -u USER -p DATABASE < database/migrations/2026-11-owner-console-v2.sql`

کاربر عادی هرگز نقش admin از ربات عمومی نمی‌گیرد؛ enum عمومی فقط `user` و `advertiser` است. routeهای مالک برای درخواست بدون cookie معتبر عمداً پاسخ 404 می‌دهند.

چرخه تبلیغات:

1. مالک نقش کاربر را در کنسول به **advertiser** تغییر می‌دهد و کیف پول را شارژ می‌کند.
2. تبلیغ‌دهنده از Hub جایگاه، بودجه، creative و زمان را انتخاب می‌کند.
3. بودجه با row lock از wallet رزرو و campaign با وضعیت `pending` ساخته می‌شود.
4. مالک آن را `active` می‌کند.
5. pre-roll، timed banner و pause overlay توسط player سرو می‌شوند؛ landing tunnel محتوای ثبت‌شده را بدون باز کردن Telegram نمایش می‌دهد.

## 10) سخت‌سازی production

- AutoSSL و اجبار HTTPS را فعال کنید.
- `.env` نباید داخل `public_html` یا Git باشد؛ mode آن `600` بماند.
- token ربات‌ها را هرگز در URL قابل‌مشاهده، screenshot یا log عمومی قرار ندهید.
- MySQL را فقط روی localhost باز نگه دارید و user برنامه را به همان database محدود کنید.
- backup روزانه MySQL، `backend/uploads` و secrets رمزگذاری‌شده را تنظیم کنید.
- logها را برای `MEDIA_UNAVAILABLE`، خطای Bot API و `media_health_events` مانیتور کنید.
- `CORS_ORIGINS` را به دامنه واقعی محدود کنید؛ از `*` استفاده نکنید.
- حداکثر upload و مدت session را متناسب با plan host تنظیم کنید.
- برای CDN خارجی creativeها، CORS لازم نیست؛ برای فایل SRT خارجی که player مستقیماً fetch می‌کند، سرور فایل باید `Access-Control-Allow-Origin` مناسب برگرداند.
- فقط محتوایی را منتشر و توزیع کنید که مجوز قانونی آن را دارید و سیاست حریم خصوصی/حذف حساب متناسب با حوزه فعالیت ارائه کنید.

## 11) به‌روزرسانی بدون File Manager (گیت‌هاب ← هاست)

هدف: هر تغییری در گیت‌هاب می‌دهید، بدون باز کردن File Manager و کپی دستی فایل‌ها، روی هاست اعمال شود. سه راه دارید؛ اولی سریع‌ترین است.

### چند دامنه روی یک هاست

می‌توانید چند دامنه (مثلاً `example.com` و `www.example.com` یا یک دامنهٔ قدیمی و یکی جدید) را به همین برنامه وصل کنید.

- **`APP_URL` فقط یک مقدار می‌گیرد**: دامنهٔ اصلی. این مقدار در production اجباری است و برای ساخت لینک‌های مطلق (تصاویر تبلیغات، لینک دعوت) استفاده می‌شود. برای همین باید دامنه‌ای باشد که همیشه فعال و روی HTTPS است.
- **دامنه‌های دیگر نیازی به تنظیم ندارند.** برنامه هر درخواستی را که `Origin` آن با `Host` همان درخواست یکی باشد مجاز می‌داند؛ یعنی هر دامنه‌ای که به این سرور اشاره کند کار می‌کند. اگر خواستید صریحاً هم اضافه کنید:
  ```env
  CORS_ORIGINS=https://example.com,https://www.example.com,https://old-domain.com
  ```
- در cPanel برای **هر** دامنه یک alias روی همان Node App تعریف کنید (Domains → Node.js App → Add Domain)، وگرنه وب‌سرور درخواست را به برنامه نمی‌رساند و صفحه اصلاً لود نمی‌شود.
- اگر بعد از افزودن دامنه صفحه **سفید/نیمه‌لود** می‌ماند، اول کنسول مرورگر (F12) را ببینید: خطای `ORIGIN_REJECTED` یعنی CORS، و نبودِ هیچ درخواستی یعنی cPanel دامنه را به برنامه وصل نکرده است. در لاگ Node خط `CORS allowlist: ...` نشان می‌دهد برنامه چه originهایی را پذیرفته است.

### راه ۱ — دکمه داخل کنسول مالک (پیشنهادی)

1. در `.env` روی هاست این خط‌ها را اضافه کنید:
   ```env
   GITHUB_REPO=Atliner/filmwork
   GITHUB_BRANCH=main
   GITHUB_TOKEN=github_pat_...   # فقط برای مخزن خصوصی
   ```
2. سرویس Node را ری‌استارت کنید.
3. کنسول مالک → منوی **به‌روزرسانی از گیت‌هاب** → اول «پیش‌نمایش تغییرات» و بعد «اعمال روی هاست».

#### ساخت `GITHUB_TOKEN` (مخزن خصوصی)

ساخت توکن در تنظیمات **حساب شخصی** است، نه تنظیمات مخزن. صفحهٔ Deploy keys / Secrets and variables که در تنظیمات مخزن می‌بینید ربطی به این کار ندارد.

1. روی عکس پروفایل (بالا سمت راست) بزنید → **Settings**.
2. در ستون کنار، پایین‌ترین گزینه: **Developer settings**.
3. **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   (میان‌بر: `https://github.com/settings/personal-access-tokens/new`)
4. **Resource owner** = حساب خودتان؛ **Repository access** = Only select repositories → `Atliner/filmwork`.
5. **Permissions** → **Repository permissions** → **Contents** = **Read-only**. چیز دیگری لازم نیست.
6. **Generate token** و همان لحظه کپی کنید (توکن فقط یک‌بار نمایش داده می‌شود).

> **Deploy keys جایگزین این توکن نیست.** آن کلید SSH برای `git` است، ولی این دکمه API گیت‌هاب را با هدر `Authorization: Bearer` صدا می‌زند. برای `git pull` در راه ۲ مفید است، برای دکمهٔ کنسول نه.

این کار فقط سه پوشه `backend/`، `frontend/` و `database/` را از آخرین کامیت شاخه انتخابی می‌گیرد و فایل‌های تغییرکرده را جایگزین می‌کند. `.env`، `node_modules` و `uploads` هرگز دست نمی‌خورند. اگر `frontend/tailwind.css` تغییر کرده باشد، یک‌بار `npm run build:css` لازم است.

**اگر دکمه «اعمال روی هاست» خطا داد، پیام خطا را بخوانید — کد خطا علت را مشخص می‌کند:**

| کد | معنی و راه‌حل |
|---|---|
| `GITHUB_TLS` (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`) | گواهی TLS رد شده، نه قطعی شبکه؛ `curl` و `git` روی همین هاست کار می‌کنند. CA هاست قدیمی است: `DEPLOY_TLS=relaxed` را در `.env` بگذارید و سرویس Node را ری‌استارت کنید، یا CA هاست را به‌روز کنید. |
| `GITHUB_UNREACHABLE` (`ENOTFOUND`/`ECONNREFUSED`) | DNS یا خروج به گیت‌هاب مسدود است. از راه ۲ یا ۳ استفاده کنید. |
| `GITHUB_TIMEOUT` | اتصال کند/مسدود؛ `DEPLOY_TIMEOUT_MS` را افزایش دهید یا از راه ۲ استفاده کنید. |
| `GITHUB_BRANCH_NOT_FOUND` | نام شاخه یا `GITHUB_REPO` غلط است. |
| `DEPLOY_NOT_CONFIGURED` | `GITHUB_REPO` تنظیم نشده یا سرویس Node بعد از تغییر `.env` ری‌استارت نشده است. |
| 502 خالی (HTML، بدون JSON) | پاسخ به پلتفرم نرسید (پروسه وسط کار ری‌استارت شد). یک‌بار دیگر امتحان کنید؛ اگر تکرار شد لاگ Node را ببینید. |

> ری‌استارت دیگر وسط درخواست انجام نمی‌شود: ابتدا پاسخ کامل برمی‌گردد و بعد `tmp/restart.txt` نوشته می‌شود. پس مرورگر نباید ۵۰۲ ببیند.

> دکمه کنسول فقط `backend/`، `frontend/`، `database/` و چند فایل ریشه را همگام می‌کند؛ **`apps/` را نه**. فایل‌های APK/EXE از artifactهای گردش‌کار `build-apps.yml` می‌آیند.

### راه بدون گیت (وقتی `git fetch` احراز هویت نمی‌شود)

اگر شاخه خصوصی است یا `git` روی هاست کار نمی‌کند، این تک‌خطی کد شاخه را مستقیم از گیت‌هاب می‌گیرد و در همان پوشه باز می‌کند. مخزن الان عمومی است، پس توکن لازم نیست:

```bash
cd ~/filmwork && curl -fsSL https://codeload.github.com/Atliner/filmwork/tar.gz/refs/heads/arena/dcc32b92-filmwork | tar -xz --strip-components=1 --exclude='backend/.env*' --exclude='backend/uploads/*' -C . && mkdir -p backend/tmp && touch backend/tmp/restart.txt
```

`--exclude` تضمین می‌کند `.env` و `uploads` دست نخورند.

> **این جایگزین `git pull` نیست، یک راه نجات است.** هر بار کل کد را روی فایل‌های موجود بازنویسی می‌کند و تاریخچه‌ای نگه نمی‌دارد. اگر بعداً خواستید `git pull` هم داشته باشید، یک‌بار پوشه را به مخزن تبدیل کنید (بخش بعد).

### چرا سایت روی لودینگ می‌ماند و چطور مطمئن شویم کد جدید روی هاست است

**علت واقعی (دی ۱۴۰۴):** صفحهٔ سفارشیِ اسپلش (لوگوی ویزوستن + «فیلم، سریال، هرجا») با `position:fixed; z-index:2000` تمام صفحه را می‌پوشاند و فقط یک `<script>` **inline** آن را برمی‌داشت. سرور هدر `Content-Security-Policy: script-src 'self'` می‌فرستد و CSP اسکریپت inline را بی‌صدا رد می‌کند؛ نتیجه: برنامه سالم بالا می‌آمد ولی تا ابد زیر اسپلش پنهان می‌ماند. فایل‌ها همه ۲۰۰ برمی‌گرداندند، پس از بیرون «سایت خراب» به نظر می‌رسید.

اصلاح: منطق اسپلش به `frontend/boot.js` منتقل شد (فایل جدا، مجاز تحت `script-src 'self'`)، و یک failsafe در CSS اضافه شد که اسپلش را در هر حال بعد از ۸ ثانیه محو می‌کند.

**تستِ «کد جدید رسیده یا نه» بدون ورود به پنل:** این آدرس را باز کنید:

```
https://namdarcompost.ir/api/health
```

باید `build.id` و `build.assetVersions` را ببینید. اگر نبود، کد قدیمی روی هاست است و هیچ ری‌استارتی آن را عوض نمی‌کند.

### اگر پوشهٔ هاست مخزن گیت نیست (خطای `not a git repository`)

اگر فایل‌ها را با File Manager آپلود کرده‌اید یا cPanel آن‌ها را کپی کرده، پوشهٔ `~/filmwork` فایل دارد ولی `.git` ندارد؛ در این حالت **هیچ** فرمان `git` کار نمی‌کند. یک‌بار پوشه را به مخزن تبدیل کنید (فایل‌های فعلی مثل `.env` و `uploads` حفظ می‌شوند).

> **هر دستور را در یک خط بزنید.** اگر یک بلوک چندخطی را یک‌جا بچسبانید، git وقتی رمز می‌پرسد خط بعدی را به‌جای نام کاربری می‌خورد و پیام عجیبی مثل `Password for 'https://git%20reset%20--mixed%20FETCH_HEAD@github.com'` می‌دهد.

**مرحلهٔ ۱ — تبدیل به مخزن:**

```bash
cd ~/filmwork && git init && git remote add origin https://github.com/Atliner/filmwork.git && git fetch --depth 1 origin arena/dcc32b92-filmwork
```

برای **مخزن خصوصی** این مرحله با `Authentication failed` متوقف می‌شود، چون git نمی‌تواند رمز بپرسد. توکن را داخل آدرس بگذارید و همان خط را دوباره بزنید:

```bash
cd ~/filmwork && git remote set-url origin https://YOUR_TOKEN@github.com/Atliner/filmwork.git && git fetch --depth 1 origin arena/dcc32b92-filmwork
```

اگر نمی‌خواهید توکن داخل `.git/config` ذخیره شود، به‌جایش این را بزنید (توکن ذخیره نمی‌شود):

```bash
cd ~/filmwork && git -c http.extraheader="Authorization: Basic $(printf 'x:%s' YOUR_TOKEN | base64 -w0)" fetch --depth 1 origin arena/dcc32b92-filmwork
```

**مرحلهٔ ۲ — هم‌تراز کردن فایل‌ها** (پس از موفق شدن fetch):

```bash
cd ~/filmwork && git reset --mixed FETCH_HEAD && git checkout FETCH_HEAD -- . && git checkout -B arena/dcc32b92-filmwork FETCH_HEAD && mkdir -p backend/tmp && touch backend/tmp/restart.txt
```

`git reset --mixed` عمداً استفاده شده: `--hard` فایل‌های ویرایش‌نشده را بازنویسی می‌کند، ولی `--mixed` فقط ایندکس می‌سازد و به فایل‌های روی دیسک دست نمی‌زند. `.env` و `uploads` در گیت نیستند و در هر حالت دست‌نخورده می‌مانند.

از این پس **راه ۲** (و دکمهٔ کنسول) کار می‌کند و دیگر نیازی به این مراحل نیست.

### راه ۲ — `git pull` در Terminal cPanel (بدون هیچ تنظیمی)

```bash
cd ~/filmwork
git fetch origin
git reset --hard origin/main      # فقط کد؛ .env و uploads خارج از گیت هستند
cd backend && npm ci --omit=dev   # فقط اگر package.json تغییر کرده
mkdir -p tmp && touch tmp/restart.txt   # ری‌استارت Passenger
```

اگر استایل‌ها تغییر کرده‌اند: `cd ~/filmwork/backend && npm run build:css` (نیازمند `npm ci` کامل).

### راه ۳ — Git Version Control خود cPanel

cPanel → **Git™ Version Control** → مخزن را clone/ثبت کنید → دکمه **Update from Remote** → سپس Restart سرویس Node. همان نتیجه راه ۲ را بدون ترمینال می‌دهد.

### بعد از هر به‌روزرسانی

| کار | چرا |
|---|---|
| `npm ci --omit=dev` | اگر `package.json` تغییر کرده |
| `npm run build:css` | اگر `frontend/tailwind.css` تغییر کرده |
| ری‌استارت سرویس Node | کد جدید بارگذاری شود |
| اجرای `database/migrations/*.sql` جدید | تغییر ساختار دیتابیس (فایل‌ها را یک‌بار به ترتیب تاریخ اجرا کنید) |
| کنسول → **بررسی سرور** (داشبورد) | تأیید نسخه دیتابیس، جداول و اینکه همه بخش‌ها سالم خوانده می‌شوند |
| `database/migrations/2026-11-ad-settings.sql` | جایگاه‌های جدید تبلیغات (۸ جایگاه)، ستون‌های مدت/فایل/بررسی کمپین و جدول `app_settings` برای تنظیمات تبلیغات؛ بدون این فایل صفحه «تنظیمات تبلیغات» و سرو تبلیغ کار نمی‌کند |
| `database/migrations/2026-11-fix-ad-placement-enums.sql` | پس از migration تنظیمات تبلیغات اجرا شود: جایگاه‌های قدیمی و جدید را سازگار و کمپین‌های `post_play` را بدون حذف تاریخچه به `timed_banner` منتقل می‌کند؛ قبل از اجرا پشتیبان بگیرید. |
| `database/migrations/2026-11-advertiser-coupons.sql` | کدهای افزایش موجودی کیف پول تبلیغ‌دهندگان؛ جدول کدها و مصرف‌ها و نوع تراکنش `coupon_credit` را اضافه می‌کند |
| `database/migrations/2026-12-advertiser-site-analytics.sql` | ثبت idempotent شروع پخش در اپ Android؛ برای آمار تجمیعی بازدید/دانلود/پخش به تفکیک فیلم و سریال در داشبورد تبلیغ‌دهنده لازم است. پس از بکاپ و پیش از انتشار اجرا شود |

## 12) رفع اشکال سریع

| نشانه | بررسی |
|---|---|
| `503` روی دامنه | startup file روی `app.js` تنظیم شده باشد؛ log اپ، نسخه Node، syntax `.env` و اتصال MySQL |
| `502` پس از restart | log اپ، نسخه Node، syntax `.env` و اتصال MySQL |
| bot با `409 Conflict` | process دیگری همان token را poll می‌کند؛ instance را به 1 کاهش دهید |
| فایل به کاربر کپی نمی‌شود | ربات عمومی باید در channel مربوط administrator و کاربر قبلاً `/start` کرده باشد |
| لینک `/c/` باز نمی‌شود | کاربر عضو کانال نیست؛ delivery خودکار با `copyMessage` را بررسی کنید |
| کد ورود منقضی است | ساعت سرور/NTP و `AUTH_CODE_TTL_MINUTES` را بررسی کنید |
| SRT نمایش داده نمی‌شود | URL فایل باید HTTPS و دارای CORS باشد؛ parser از SRT و WebVTT timestamp پشتیبانی می‌کند |
| console مالک 404 می‌دهد | URL باید تازه و یک‌بارمصرف باشد؛ دوباره `/panel` بزنید |
| campaign ساخته نمی‌شود | نقش advertiser، موجودی wallet، حداقل بودجه و تاریخ پایان را بررسی کنید؛ اگر «در انتظار تأیید» است، کنسول → تنظیمات تبلیغات → صف بررسی |
| تبلیغ در سایت نمایش داده نمی‌شود | جایگاه در «تنظیمات تبلیغات» خاموش است، کمپین تأیید نشده، یا دامنه لینک در allow-list نیست |
| فایل تبلیغ پاک نمی‌شود | پوشه `backend/uploads` باید برای کاربر Node قابل نوشتن باشد؛ در غیر این صورت رد کردن کمپین با خطا ماندگار می‌شود |
| داشبورد می‌گوید «بارگذاری ناموفق بود» | کنسول → دکمه **بررسی سرور**: نسخه دیتابیس (MySQL یا MariaDB)، وجود جدول‌ها و وجود ساختار موردنیاز پنل را بررسی می‌کند (نه سابقهٔ اجرای فایل؛ در صورت نقص پس از بکاپ ستون‌های ناقص جداگانه بررسی شوند) |
| کارت‌های آمار صفر است ولی محتوا هست | معمولاً مهاجرت نسخه ۲ اجرا نشده یا ستون‌های جدید (`genres`, `content_versions`) ندارید؛ همان migration را import کنید |

### هماهنگی اجرای ربات‌ها پس از انتشار

در نسخه جدید، راه‌اندازی و توقف polling هر سه ربات به‌درستی پیگیری می‌شود؛ یک اتصال اختصاصی MySQL با قفل نام‌دار، workerهای نسخه جدید را برای یک دیتابیس هماهنگ می‌کند. workerهای دیگر در حالت انتظار قرار می‌گیرند و پس از آزاد شدن قفل تلاش مجدد می‌کنند (فاصله `BOT_RETRY_SECONDS` بین ۵ تا ۳۰ ثانیه، پیش‌فرض ۱۰). ارسال فایل از API در worker منتظر هم امکان‌پذیر است. قطع ارتباط یا timeout بررسی قفل باعث توقف polling آن worker و تلاش مجدد می‌شود. برای این هماهنگی دیتابیس باید قابل دسترسی و `GET_LOCK` در MySQL/MariaDB مجاز باشد. نیازی به migration ندارد.

**ارتقای اولیه مهم:** این قفل نمی‌تواند فرایند قدیمی یا برنامه مستقل دیگری را که از این سازوکار پشتیبانی نمی‌کند متوقف کند، خصوصاً اگر از دیتابیس دیگری استفاده کند. پیش از راه‌اندازی نسخه جدید، از کنترل‌پنل یا پشتیبانی هاست بخواهید همه instanceهای قدیمی با همین توکن‌ها را شناسایی و متوقف کند؛ بدون شناسایی، هیچ پردازش یا پوشه‌ای را حذف نکنید. سپس فقط یک سرویس مدیریت‌شده برای این برنامه راه‌اندازی و لاگ را از نظر 409 بررسی کنید. برنامه‌های متوقف‌شده ممکن است پیام‌های تلگرام را در صف نگه دارند و پس از شروع پاسخ دهند.

دکمه «اعمال روی هاست» پس از نوشتن فایل‌ها `backend/tmp/restart.txt` را برای Passenger می‌نویسد، حتی اگر فایل‌ها قبلاً یکسان بوده باشند. این فقط **درخواست** ری‌استارت برای برنامه همان مسیر است و موفقیت راه‌اندازی یا توقف نسخه‌های مستقل را تضمین نمی‌کند؛ PM2/systemd و processهای دیگر باید جداگانه مدیریت شوند. در پنل، تطابق فایل‌های ربات و وضعیت رهبر فقط مربوط به پردازشی است که همان درخواست را پاسخ داده و نشان‌دهنده وضعیت همه سرورها نیست. پس از انتشار و یک درخواست وب، وضعیت و هر سه ربات را آزمایش کنید. فایل‌ها مستقیماً جایگزین می‌شوند و انتشار اتمیک نیست؛ پیش از تغییرات وابسته به migration، از داده‌ها بکاپ و دستورهای مهاجرت را اجرا کنید.

### Timed deletion of download bot messages
Before enabling this feature apply `database/migrations/2026-11-telegram-deletion-queue.sql` and restart all application workers. The default is off. A persistent database queue retries deletes after restarts; Telegram's deletion time limits and downtime mean deletion cannot be guaranteed. Expired jobs remain marked `failed` in `telegram_deletion_queue` and errors are logged. It never deletes storage-channel messages. Telegram delivery and database insertion are not atomic; an insertion failure triggers a best-effort immediate deletion and a log entry.

### نسخه دستی تلگرام و کانال مخزن چهارم
پس از بکاپ قابل‌بازیابی و توقف تمام workerها، به‌ترتیب فایل‌های `database/migrations/2026-11-fourth-telegram-replica.sql` و `database/migrations/2026-11-manual-telegram-downloads.sql` را اجرا کنید، سپس کد را منتشر کنید. اگر از procedure قدیمی `promote_media_fallback` به‌صورت دستی استفاده می‌کنید، فایل اختیاری `2026-11-fourth-telegram-procedure-optional.sql` را نیز با دسترسی ساخت procedure اجرا کنید؛ تا آن زمان از procedure قدیمی استفاده نکنید. API از procedure استفاده نمی‌کند. این migrationها تکرارپذیرند و migration قدیمی owner-console نباید دوباره اجرا شود. در `backend/.env` یا تنظیمات محیط cPanel مقدار `TELEGRAM_FALLBACK_3_CHAT_ID=-100...` را برای کانال چهارم بگذارید؛ برای کانال عمومی `TELEGRAM_FALLBACK_3_USERNAME` اختیاری و بدون @ است. متغیر محیطی میزبان بر فایل `.env` اولویت دارد. هر دو ربات مدیریت و دریافت باید به کانال دسترسی لازم داشته باشند. پس از انتشار، همهٔ workerها را restart و با یک فایل و زیرنویس آزمایشی چهار کپی و دریافت را کنترل کنید. به‌روزرسانی، فایل‌های قدیمی را خودکار در کانال چهارم کپی نمی‌کند. کانال چهارم اختیاری است و اگر شناسه خالی بماند ثبت جدید با همان سه کانال انجام می‌شود.

### Playback tracks on bot media
For the playback-track fields on existing bot media, back up the database, stop all application workers, and apply `database/migrations/2026-11-media-playback-tracks.sql` before deploying this code. Then restart the application. The added playback subtitle and audio links are independent of the Telegram download subtitles. Existing legacy projection links are intentionally not moved automatically because their purpose may be ambiguous; review them before entering a playback URL. A valid direct URL and appropriate CORS support may be needed for playback.

### Separate Telegram audio track
After backup and stopping workers, apply `database/migrations/2026-11-telegram-audio-tracks.sql` before deploying this code. The optional `#صوت مجزا` directive enables association of a separate audio file with each following video; send the audio (and, if configured, SRT/VTT subtitle) within ten seconds after its video. Pending tracks are paired in order within that directive session; do not interleave bundles if correspondence is ambiguous. The bot copies the track to the configured storage channels and the download bot sends it after the video. Timed deletion applies to each sent track too. Delivery and Telegram/queue failures remain best-effort; check the bot response and test with real Telegram before relying on it.
