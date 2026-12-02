# 🐪 سيّاح مصر — دليل النشر والتشغيل

موقع سياحي تفاعلي لكل محافظات مصر (٢٧ محافظة، ١١٤ مكانًا بصور حقيقية)، مع:
- 💰 **محرك ميزانية ذكي**: يقترح خطة رحلة على حسب المبلغ معاك (مجاني وفوري)
- 🤖 **مساعد ذكاء اصطناعي حقيقي**: ربط بـ Google Gemini أو OpenAI (بمفتاح API من المستخدم) + محرك محلي احتياطي
- 🎟️ **حجز تذاكر تجريبي**: نموذج + كود تأكيد + "حجوزاتي" (localStorage)
- 🔍 بحث عام + تصميم عصري بـ Tailwind CSS

---

## 🚀 التشغيل محليًا

الموقع ثابت (Static) — أي سيرفر ملفات يكفي:

```bash
cd egypt-tourism
python3 -m http.server 8000
# ثم افتح http://localhost:8000
```

ممكن كمان تفتح `index.html` مباشرة في المتصفح، لكن يُفضّل سيرفر محلي.

---

## 🌍 النشر (استضافة مجانية)

### ١. Netlify (الأسهل — سحب وإفلات)
1. ادخل على [netlify.com](https://app.netlify.com/drop)
2. اسحب مجلد `egypt-tourism` كله وأفلته في الصفحة
3. هياخد لك رابط فوري (ممكن تغيّر اسمه من Settings)

### ٢. GitHub Pages
1. ارفع المجلد على repository في GitHub
2. Settings ← Pages ← اختر الفرع `main` والمجلد `/ (root)`
3. الرابط: `https://username.github.io/repo-name/`

### ٣. Vercel
```bash
npm i -g vercel
cd egypt-tourism
vercel   # اتبع الخطوات
```

---

## ⚙️ ملاحظات تقنية مهمة للإنتاج

### Tailwind CSS
الموقع بيستخدم **Tailwind Play CDN** (مناسب للتجربة والتطوير).
للإنتاج الأفضل تجميع CSS مُصغّر:

```bash
npm i -D tailwindcss
npx tailwindcss -i ./css/input.css -o ./css/tailwind.build.css --minify
```
ثم استبدل سطر الـ CDN بربط الملف المجمّع. (ملف `css/style.css` الحالي فيه الطبقة المخصصة.)

### الذكاء الاصطناعي (مفتاح الـ API)
- حاليًا المفتاح بيتخزن في `localStorage` بتاع متصفح المستخدم (نسخة تجريبية آمنة بالكامل للمستخدم — المفتاح مش بيروح لأي سيرفر تاني غير مزوّد الـ AI).
- **للإنتاج الرسمي**: اعمل سيرفر وسيط (Proxy) صغير يخفي المفتاح:

```js
// مثال Node.js/Express بسيط
app.post('/api/chat', async (req, res) => {
  const r = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_KEY },
    body: JSON.stringify(req.body),
  });
  res.json(await r.json());
});
```
وغيّر الـ fetch في `app.js` (دالة `callGemini`) يضيف الـ endpoint بتاعك بدل Google مباشرة.

### بوابة الدفع الحقيقية
عند إضافة دفع حقيقي (Paymob / Fawry / InstaPay):
- يلزم **سجل تجاري** وعقد مع البوابة
- الدفع يتم من سيرفر (Server-to-Server) مش من المتصفح مباشرة
- مكان الإضافة: دالة `openBooking` في `app.js` — استبدل "تأكيد الحجز التجريبي" بطلب إنشاء Payment Intent

### الصور
الصور محمّالة hotlink من `upload.wikimedia.org` (مرخصة للتخدام).
للإنتاج الأكثر موثوقية: نزّل الصور وخزّنها مع الموقع في مجلد `images/`.

### تحديث الأسعار
الأسعار تقريبية وبتتغير — عدّلها في `js/data.js`.

---

## 📁 هيكل المشروع

```
egypt-tourism/
├── index.html      ← الهيكل + إعدادات Tailwind
├── css/style.css   ← الطبقة المخصصة (توست، هيرو، أنيميشن)
└── js/
    ├── data.js     ← بيانات ٢٧ محافظة و١١٤ مكانًا
    ├── images.js   ← روابط الصور الحقيقية (Wikipedia)
    └── app.js      ← المنطق: راوتر + محرك الميزانية + AI + حجز
```

## 🧩 إضافة مكان جديد
عدّل `js/data.js` — ضيف عنصر جديد لمصفوفة `places` بتاعة المحافظة:

```js
{ n: 'اسم المكان', c: 'أثرية', p: 100, h: '٩ ص – ٥ م', pop: 7,
  d: 'وصف مختصر.', w: 'ليه تزوره؟', img: 'slug-الصورة' },
```

التصنيفات المتاحة: `أثرية` `متاحف` `طبيعة` `شواطئ` `ترفيه` `دينية` `تسوق`
