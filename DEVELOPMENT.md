# توسعه و انتشار

## ساختار

همه‌چیز داخل `extension/` است (همان چیزی که zip می‌شود):

- پوسته: `manifest.json`، `background.js` (بررسی ساعتی آپدیت با `chrome.alarms`)، `panel.html/js` (پنل کناری و پل امن)، `config.js`.
  - ورود با باسلام با `chrome.identity`؛ توکن فقط داخل افزونه می‌ماند.
  - درخواست‌های سلام‌گیت (`/v1/*`) با توکن و درخواست‌های خواندنی پنل دیجی‌کالا (`GET /api/v2/*`) با کوکی خود فروشنده از پنل فرستاده می‌شوند.
- برنامه: `extension/app/` (ظاهر و روند سلام‌گیت). داخل یک صفحهٔ sandbox اجرا می‌شود؛ پنل کدش را تحویل می‌دهد: یا نسخهٔ داخل zip، یا نسخهٔ جدیدتری که از گیت‌هاب دانلود شده و در `chrome.storage` ذخیره است. فهرست فایل‌ها و نسخه در `extension/app/version.json` است.

هیچ کلید یا سکرتی در این ریپو نیست. کلاینت OAuth باسلام و سکرتش در بک‌اند سلام‌گیت است (`/v1/oauth/chrome/authorize`) و فقط extension id این افزونه اجازهٔ گرفتن توکن دارد.

## انتشار

- تغییر برنامه (`extension/app/*.js|css`): `version` در `extension/app/version.json` را بالا ببرید و به `main` push کنید. ظرف حداکثر یک ساعت به همهٔ کاربرها می‌رسد. فایل جدید باید به `files` همان فایل اضافه شود. تصویر و فونت جدید فقط با zip جدید می‌رسد؛ برای آیکن تازه از SVG داخل JS استفاده کنید.
- تغییر پوسته: نسخهٔ `extension/manifest.json` را بالا ببرید، تگ `vX.Y.Z` بزنید (workflow `release.yml` فایل zip را در Releases می‌گذارد)، `LATEST_SHELL_VERSION` در `extension/app/config.js` را به‌روز کنید تا بنر نمایش داده شود، و اگر برنامهٔ جدید به پوستهٔ جدید نیاز دارد `min_shell` را در `version.json` بالا ببرید (پوسته‌های قدیمی‌تر آن نسخه را نمی‌گیرند).

## توسعهٔ محلی

پوشهٔ `extension/` را Load unpacked کنید و بعد از هر تغییر در `chrome://extensions` دکمهٔ ↻ را بزنید. کلید `key` در manifest باعث می‌شود extension id روی همهٔ سیستم‌ها ثابت (`hkpbgkofdgoepillakoafpicedjdpigh`) بماند.
