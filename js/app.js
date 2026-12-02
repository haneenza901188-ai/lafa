// ============================================================
//  سيّاح مصر — منطق التطبيق (نسخة Tailwind + صور + AI)
// ============================================================

const $ = (sel, root = document) => root.querySelector(sel);
const BOOKINGS_KEY = 'sayahmasr_bookings_v1';
const AI_CFG_KEY = 'sayahmasr_ai_cfg_v1';

// ---------- أدوات مساعدة ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const fmt = (n) => n === 0 ? 'مجاني' : Number(n).toLocaleString('en-US') + ' ج.م';
const todayStr = () => new Date().toISOString().split('T')[0];
const view = () => $('#view');

function getBookings() { try { return JSON.parse(localStorage.getItem(BOOKINGS_KEY)) || []; } catch { return []; } }
function saveBookings(list) { localStorage.setItem(BOOKINGS_KEY, JSON.stringify(list)); updateBadge(); }
function updateBadge() {
  const b = $('#bookings-count');
  if (!b) return;
  const n = getBookings().length;
  b.textContent = n;
  b.style.display = n ? '' : 'none';
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

// ---------- بيانات ----------
const govById = (id) => DATA.govs.find((g) => g.id === id);
const placeById = (govId, idx) => { const g = govById(govId); return g ? g.places[idx] : null; };
function allPlaces() {
  const out = [];
  DATA.govs.forEach((g) => g.places.forEach((p, i) => out.push({ ...p, gov: g, idx: i })));
  return out;
}
const totalPlaces = allPlaces().length;
const totalFree = allPlaces().filter((p) => p.p === 0).length;
const REGION_ORDER = ['القاهرة الكبرى', 'الساحل', 'القناة', 'الدلتا', 'صعيد مصر', 'البحر الأحمر وسيناء', 'الوادي الجديد'];

const imgUrl = (slug) => (typeof IMG !== 'undefined' && slug && IMG[slug]) || null;

// ---------- محرك الميزانية (الخوارزمية الذكية) ----------
function buildPlan(amount, people, days, govId) {
  const govs = govId ? DATA.govs.filter((g) => g.id === govId) : DATA.govs;
  const pool = [];
  govs.forEach((g) => g.places.forEach((p, i) => pool.push({ ...p, gov: g, idx: i, cost: p.p * people })));

  const cap = Math.max(3, Math.min(9, days * 2 + 1));
  const maxPerGov = 3;
  const spendable = amount * 0.9; // ١٠٪ احتياطي مواصلات

  const sorted = pool.slice().sort((a, b) => {
    if (a.cost === 0 && b.cost !== 0) return -1;
    if (a.cost !== 0 && b.cost === 0) return 1;
    if (a.cost === 0) return b.pop - a.pop;
    return (b.pop / b.cost) - (a.pop / a.cost);
  });

  const chosen = [];
  const govCount = {};
  let total = 0;
  for (const s of sorted) {
    if (chosen.length >= cap) break;
    if ((govCount[s.gov.id] || 0) >= maxPerGov) continue;
    if (s.cost > spendable - total) continue;
    chosen.push(s);
    total += s.cost;
    govCount[s.gov.id] = (govCount[s.gov.id] || 0) + 1;
  }

  const byGov = {};
  chosen.forEach((c) => { (byGov[c.gov.id] = byGov[c.gov.id] || []).push(c); });
  const blocks = Object.values(byGov).sort((a, b) => b.length - a.length);
  const dayBuckets = Array.from({ length: days }, () => []);
  blocks.forEach((block) => {
    block.forEach((place) => {
      let minDay = 0;
      for (let d = 1; d < days; d++) if (dayBuckets[d].length < dayBuckets[minDay].length) minDay = d;
      dayBuckets[minDay].push(place);
    });
  });

  return {
    days: dayBuckets.filter((d) => d.length > 0),
    total, amount, people, days, govId,
    count: chosen.length,
    fallback: !!(govId && chosen.length === 0),
  };
}

// ============================================================
//  المساعد الذكي — AI حقيقي (Gemini / OpenAI) + محرك محلي احتياطي
// ============================================================
const AI_CTX = JSON.stringify(allPlaces().map((p) => ({
  n: p.n, g: p.gov.n, c: p.c, p: p.p, d: p.d.slice(0, 70),
})));

const AI_SYSTEM = `انت "سيّاح مصر"، مساعد سياحي ذكي لموقع سياحي مصري.
اتكلم باللهجة المصرية العامية، بأسلوب ودود ومختصر ومنظم، واستخدم إيموجي خفيف.
دي بيانات كل الأماكن المتاحة (JSON: n=الاسم، g=المحافظة، c=التصنيف، p=سعر التذكرة للفرد بالجنيه و0 يعني مجاني، d=وصف مختصر):
${AI_CTX}
قواعد مهمة:
1) لو المستخدم ذكر مبلغًا: اختار أماكن مجموع تكلفتها (السعر × عدد الأفراد) أقل من أو يساوي المبلغ، وابدأ بالأماكن المجانية والعالية القيمة، واذكر في النهاية الإجمالي والباقي.
2) لو ذكر أيام: وزع الاقتراحات على الأيام.
3) لو المبلغ مش كافي لأماكن مدفوعة: اقترح البدائل المجانية.
4) ما تختارش أماكن مش موجودة في البيانات، وما تختارعش أسعارًا من برهها.
5) لو سؤال عام عن مكان: ادي معلوماته من البيانات (السعر والوصف وليه يزوره).
6) خلي الرد قصير ومفيد — نقاط قصيرة أحسن من فقرات طويلة.`;

function getAiCfg() { try { return JSON.parse(localStorage.getItem(AI_CFG_KEY)) || {}; } catch { return {}; } }
function saveAiCfg(c) { localStorage.setItem(AI_CFG_KEY, JSON.stringify(c)); }
function aiActive() { const c = getAiCfg(); return !!(c.key); }

async function callGemini(cfg, history) {
  const model = cfg.model || 'gemini-2.0-flash';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: AI_SYSTEM }] },
      contents: history.map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] })),
      generationConfig: { temperature: 0.8, maxOutputTokens: 1200 },
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Gemini ${res.status}: ${t.slice(0, 140)}`);
  }
  const d = await res.json();
  const text = d?.candidates?.[0]?.content?.parts?.map((x) => x.text).join('');
  if (!text) throw new Error('Gemini رجع رد فاضي');
  return text;
}

async function callOpenAI(cfg, history) {
  const model = cfg.model || 'gpt-4o-mini';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.key },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: AI_SYSTEM }, ...history.map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }))],
      max_tokens: 900,
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`OpenAI ${res.status}: ${t.slice(0, 140)}`);
  }
  const d = await res.json();
  return d?.choices?.[0]?.message?.content || 'مفيش رد';
}

// ---------- المساعد المحلي (بدون مفتاح) ----------
function localAssistant(q) {
  const t = q.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');

  if (/^(مرحبا|اهلا|أهلا|هلا|سلام|السلام|هاي|ازي|ازي|صباح|مساء)/.test(t)) {
    return 'أهلين بيك في سيّاح مصر 🐪\n\nقولي كام معاك من الفلوس، وعايز تروح فين، وكم يوم فاضي — وأنا أرشحلك خطة كاملة.\n\nأمثلة:\n• "معايا 1000 جنيه ويوم في القاهرة"\n• "عايز أروح البحر الأحمر بـ 3000 مع أسرتي"\n• "أرخص رحلة ممكنة"\n\n⚙️ ولو عايز ردود ذكاء اصطناعي حقيقية، ضيف مفتاح Gemini مجاني من إعدادات الـ AI.';
  }

  let govId = '';
  for (const g of DATA.govs) {
    const gn = g.n.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
    if (t.includes(gn)) { govId = g.id; break; }
  }
  const coastal = /ساحل|بحر|شواطئ/.test(t) && !govId;

  let amount = null;
  const km = t.match(/(\d[\d,]*)\s*(الف)?\s*(جنيه|ج|egp)?/);
  if (km) {
    amount = parseInt(km[1].replace(/,/g, ''), 10);
    if (km[2]) amount *= 1000;
  }

  let people = 1;
  if (/اسرتي|اسره|عيلتي|العيله|اسرتي|عيال|اسرتنا/.test(t)) people = 4;
  else {
    const pm = t.match(/(\d+)\s*(اشخاص|افراد|نفر|اصحاب|أشخاص)/);
    if (pm) people = Math.min(6, parseInt(pm[1], 10));
  }

  let days = 1;
  if (t.includes('يومين')) days = 2;
  else {
    const dm = t.match(/(\d+)\s*(ايام|أيام|يوم)/);
    if (dm) days = Math.min(7, parseInt(dm[1], 10));
    else if (/\bيوم\b/.test(t)) days = 1;
  }

  if (amount === null) {
    let msg = '💰 قولي ميزانيتك كام؟\nمثال: "معايا 1500 جنيه لـ 3 أيام في الإسكندرية".\n';
    if (coastal) msg = '🏖️ رائع! الساحل عندنا: الإسكندرية ومطروح. بس قولي ميزانيتك عشان أرتبلك خطة على قدها.';
    return msg;
  }

  let plan = buildPlan(amount, people, days, govId);
  let extra = '';
  if (plan.fallback) {
    extra = `\n(مفيش أماكن مناسبة في ${govById(govId).n} بالمبلغ ده — خدت الخطة على كل مصر 👇)`;
    plan = buildPlan(amount, people, days, '');
  }

  const lines = ['⚡ المحرك الذكي المحلي — دي خطتك المقترحة:' + extra, `💰 الميزانية: ${amount} ج × ${people} ${people === 1 ? 'شخص' : 'أشخاص'} · ${days} ${days === 1 ? 'يوم' : 'أيام'}`];
  if (plan.count === 0) {
    lines.push('😅 المبلغ ده مش كافي لتذكرة مدفوعة واحدة — بس عندنا ' + totalFree + ' مكان مجاني في مصر كلها! جرّب تزوّد الميزانية شوية.');
  } else {
    plan.days.forEach((day, di) => {
      lines.push(`\n📅 اليوم ${di + 1}:`);
      day.forEach((x) => lines.push(`  • ${x.n} (${x.gov.n}) — ${x.cost === 0 ? 'مجاني 🎉' : fmt(x.cost)}`));
    });
    lines.push(`\n✅ إجمالي التذاكر: ${fmt(plan.total)} — فاضل معاك ${fmt(Math.max(0, amount - plan.total))} للمواصلات والأكل.`);
  }
  if (!aiActive()) lines.push('\n⚙️ نصيحة: ضيف مفتاح Gemini مجاني (من الإعدادات ⚙️) عشان المساعد يرد عليك بذكاء اصطناعي حقيقي ويفهم أي سؤال.');
  return lines.join('\n');
}

async function getAiReply(question) {
  const cfg = getAiCfg();
  const history = chatState.msgs.map((m) => ({ role: m.role, text: m.text }));
  if (cfg.key) {
    try {
      return cfg.provider === 'openai' ? await callOpenAI(cfg, history) : await callGemini(cfg, history);
    } catch (e) {
      return `⚠️ مشكلة في الاتصال بالـ AI (${String(e.message).slice(0, 120)})\nده رد المحرك المحلي بدلًا منه 👇\n\n` + localAssistant(question);
    }
  }
  return localAssistant(question);
}

// ============================================================
//  مكونات HTML
// ============================================================
function imgLayer(slug, emoji, imgClass = '') {
  const url = imgUrl(slug);
  return `
    <div class="absolute inset-0 img-fallback flex items-center justify-center"><span class="text-5xl opacity-60">${emoji}</span></div>
    ${url ? `<img src="${url}" alt="" loading="lazy" class="absolute inset-0 w-full h-full object-cover ${imgClass}" onerror="this.remove()">` : ''}`;
}

function catChip(cat) {
  const c = CATS[cat] || { e: '📍', color: '#555' };
  return `<span class="chip" style="background:${c.color}">${c.e} ${esc(cat)}</span>`;
}

function placeCard(p) {
  const cat = CATS[p.c] || { e: '📍', color: '#555' };
  const priceTag = p.p === 0
    ? '<span class="absolute bottom-3 end-3 text-xs font-black rounded-full px-3 py-1 bg-green-600 text-white shadow">🎉 مجاني</span>'
    : `<span class="absolute bottom-3 end-3 text-xs font-black rounded-full px-3 py-1 bg-white/95 text-gold2 shadow">🎟️ ${fmt(p.p)}</span>`;
  return `
  <div class="card group flex flex-col fade-up transition hover:shadow-cardlg hover:-translate-y-1">
    <a href="#/place/${p.gov.id}/${p.idx}" class="relative h-44 overflow-hidden block">
      ${imgLayer(p.img, cat.e, 'group-hover:scale-105 transition duration-500')}
      <div class="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent"></div>
      <span class="absolute top-3 start-3">${catChip(p.c)}</span>
      ${priceTag}
    </a>
    <div class="p-4 flex flex-col gap-1.5 flex-1">
      <a href="#/place/${p.gov.id}/${p.idx}" class="font-black text-navy leading-snug hover:text-teal transition">${esc(p.n)}</a>
      <p class="text-[13px] text-muted line-clamp-2 flex-1">${esc(p.d)}</p>
      <div class="text-xs text-muted flex gap-3 flex-wrap">
        <span>📍 ${esc(p.gov.n)}</span><span>🕒 ${esc(p.h)}</span>${p.pop >= 9 ? '<span>🔥 رائج</span>' : ''}
      </div>
      <div class="flex gap-2 mt-2">
        <a href="#/place/${p.gov.id}/${p.idx}" class="btn-ghost btn-sm flex-1">التفاصيل</a>
        <button data-book="${p.gov.id}/${p.idx}" class="btn-gold btn-sm flex-1">🎟️ احجز</button>
      </div>
    </div>
  </div>`;
}

function govCard(g) {
  const free = g.places.filter((p) => p.p === 0).length;
  const withImg = g.places.find((p) => p.img && imgUrl(p.img));
  return `
  <a href="#/gov/${g.id}" class="group relative h-44 rounded-2xl overflow-hidden shadow-card block fade-up transition hover:shadow-cardlg">
    ${imgLayer(withImg ? withImg.img : null, g.e, 'group-hover:scale-110 transition duration-500')}
    <div class="absolute inset-0 bg-gradient-to-t from-[#0c2237]/95 via-[#0c2237]/40 to-transparent"></div>
    ${g.popular ? '<span class="absolute top-3 start-3 chip bg-gold !text-[#3a2a05]">⭐ الأكثر زيارة</span>' : ''}
    <div class="absolute bottom-0 inset-x-0 p-4 text-white">
      <div class="text-2xl leading-none">${g.e}</div>
      <h3 class="font-black text-lg leading-tight mt-1">${esc(g.n)}</h3>
      <div class="flex gap-2 mt-1.5 text-[11px] font-bold">
        <span class="bg-white/20 backdrop-blur rounded-full px-2.5 py-0.5">${g.places.length} مكان</span>
        <span class="bg-green-600/90 rounded-full px-2.5 py-0.5">${free} مجاني</span>
      </div>
    </div>
  </a>`;
}

// ============================================================
//  العروض (Views)
// ============================================================
function budgetFormHtml(prefix) {
  return `
    <div class="budget-grid grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
      <div class="field"><label class="field-label" for="${prefix}-amount">المبلغ معاك (ج.م) 💵</label>
        <input id="${prefix}-amount" type="number" min="0" step="50" placeholder="مثلاً 1000" value="1000" class="field-input"></div>
      <div class="field"><label class="field-label" for="${prefix}-people">عدد الأشخاص 👥</label>
        <select id="${prefix}-people" class="field-input">${[1,2,3,4,5,6].map((n) => `<option value="${n}">${n === 1 ? 'أنا لوحدي' : n === 2 ? 'شخصين' : n + ' أشخاص'}</option>`).join('')}</select></div>
      <div class="field"><label class="field-label" for="${prefix}-days">عدد الأيام 📅</label>
        <select id="${prefix}-days" class="field-input">${[1,2,3,4,5].map((n) => `<option value="${n}">${n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n + ' أيام'}</option>`).join('')}</select></div>
      <div class="field"><label class="field-label" for="${prefix}-gov">محافظة معينة؟ 🗺️</label>
        <select id="${prefix}-gov" class="field-input"><option value="">كل مصر 🇪🇬</option>${DATA.govs.map((g) => `<option value="${g.id}">${g.e} ${esc(g.n)}</option>`).join('')}</select></div>
      <div class="field col-span-2 md:col-span-1"><button id="${prefix}-go" class="btn-gold w-full">🪄 اقترح عليّا خطة</button></div>
    </div>`;
}

function renderHome() {
  const regionsHtml = REGION_ORDER.map((region) => {
    const govs = DATA.govs.filter((g) => g.region === region);
    if (!govs.length) return '';
    return `<div class="region-title">📌 ${esc(region)}</div><div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">${govs.map(govCard).join('')}</div>`;
  }).join('');

  const freeTop = allPlaces().filter((p) => p.p === 0).sort((a, b) => b.pop - a.pop).slice(0, 4);

  view().innerHTML = `
    <div class="hero-glow text-white">
      <div class="max-w-6xl mx-auto px-4 pt-14 pb-32 text-center">
        <div class="text-3xl tracking-[10px] mb-4 opacity-90">🐪 🏜️ 🌴</div>
        <h1 class="text-3xl md:text-5xl font-black leading-snug">مصر كلها في مكان واحد…<br><span class="grad-text">وأي مبلغ كفاية تبدأ بيه!</span></h1>
        <p class="max-w-2xl mx-auto mt-4 text-white/80 md:text-lg">٢٧ محافظة و${totalPlaces} مكان سياحي بصور حقيقية وأسعار. اكتب المبلغ اللي معاك وسيّاح مصر يرسموا لك خطة الرحلة — بمساعد ذكاء اصطناعي 🤖</p>
        <div class="flex justify-center gap-2.5 flex-wrap mt-7">
          <span class="stat-chip">🗺️ <b>٢٧</b> محافظة</span>
          <span class="stat-chip">🏛️ <b>${totalPlaces}</b> مكان</span>
          <span class="stat-chip">🎉 <b>${totalFree}</b> مجاني</span>
          <span class="stat-chip">🤖 <b>AI</b> مساعد ذكي</span>
        </div>
      </div>
    </div>

    <div class="max-w-5xl mx-auto px-4 -mt-20 relative z-10">
      <div class="card p-6 md:p-7 shadow-cardlg fade-up">
        <h2 class="text-xl font-black text-navy">💰 كم معاك من فلوس؟ خلّينا نخطط لك</h2>
        <p class="text-muted text-sm mt-1 mb-5">اكتب مبلغك وعدد الأشخاص والأيام — المحرك الذكي هيقترح خطة كاملة على قد ميزانيتك.</p>
        ${budgetFormHtml('bw')}
      </div>
    </div>

    <main class="max-w-6xl mx-auto px-4 pb-10">
      <div class="grid md:grid-cols-3 gap-4 mt-12">
        <div class="card p-6 text-center fade-up"><div class="text-4xl">💵</div><h3 class="font-black text-navy mt-2">١. اكتب ميزانيتك</h3><p class="text-sm text-muted mt-1">المبلغ اللي معاك + عددكم + الأيام الفاضية</p></div>
        <div class="card p-6 text-center fade-up"><div class="text-4xl">🤖</div><h3 class="font-black text-navy mt-2">٢. خد خطتك الذكية</h3><p class="text-sm text-muted mt-1">محرك فوري مجاني — أو اسأل مساعد الذكاء الاصطناعي لتفاصيل أعمق</p></div>
        <div class="card p-6 text-center fade-up"><div class="text-4xl">🎟️</div><h3 class="font-black text-navy mt-2">٣. احجز تذكرتك</h3><p class="text-sm text-muted mt-1">احجز من صفحة المكان واستلم كود تأكيد فورًا</p></div>
      </div>

      <div class="mt-14">
        <div class="flex items-center gap-3 mb-5 flex-wrap">
          <h2 class="text-2xl font-black text-navy">🎉 أماكن مجاني بالكامل</h2>
          <span class="bg-[#eee4cf] text-gold2 font-extrabold text-xs px-3 py-1 rounded-full">محدش بيستنى الغنى عشان يتفرج 😄</span>
        </div>
        <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">${freeTop.map(placeCard).join('')}</div>
      </div>

      <div class="mt-14">
        <div class="flex items-center gap-3 mb-2 flex-wrap">
          <h2 class="text-2xl font-black text-navy">🗺️ اختار محافظتك</h2>
          <span class="bg-[#eee4cf] text-gold2 font-extrabold text-xs px-3 py-1 rounded-full">${DATA.govs.length} محافظة</span>
        </div>
        ${regionsHtml}
      </div>
    </main>`;

  $('#bw-go').addEventListener('click', () => {
    const a = parseFloat($('#bw-amount').value) || 0;
    const p = parseInt($('#bw-people').value, 10) || 1;
    const d = parseInt($('#bw-days').value, 10) || 1;
    const g = $('#bw-gov').value;
    location.hash = `#/budget?a=${a}&p=${p}&d=${d}&g=${g}`;
  });
}

function renderGov(govId) {
  const g = govById(govId);
  if (!g) { location.hash = '#/'; return; }
  const free = g.places.filter((p) => p.p === 0).length;
  const withImg = g.places.find((p) => p.img && imgUrl(p.img));
  view().innerHTML = `
    <main class="max-w-6xl mx-auto px-4 py-8">
      <div class="breadcrumb"><a href="#/" class="text-teal font-bold">🏠 الرئيسية</a> ← <span>${esc(g.n)}</span></div>
      <div class="relative h-52 md:h-64 rounded-3xl overflow-hidden shadow-cardlg mb-8">
        ${imgLayer(withImg ? withImg.img : null, g.e)}
        <div class="absolute inset-0 bg-gradient-to-t from-[#0c2237]/95 via-[#0c2237]/45 to-transparent"></div>
        <div class="absolute bottom-0 inset-x-0 p-6 text-white flex items-end gap-4 flex-wrap">
          <div class="text-5xl">${g.e}</div>
          <div>
            <h1 class="text-3xl font-black">${esc(g.n)}</h1>
            <p class="text-white/80 text-sm mt-1">${esc(g.region)} · ${g.places.length} مكان سياحي · ${free} مكان مجاني 🎉</p>
          </div>
        </div>
      </div>
      <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        ${g.places.map((p, i) => placeCard({ ...p, gov: g, idx: i })).join('')}
      </div>
    </main>`;
}

function renderPlace(govId, idx) {
  const g = govById(govId);
  const p = placeById(govId, idx);
  if (!g || !p) { location.hash = '#/'; return; }
  const cat = CATS[p.c] || { e: '📍', color: '#555' };
  const near = g.places.map((x, i) => ({ ...x, gov: g, idx: i })).filter((x) => x.idx !== p.idx).slice(0, 3);
  view().innerHTML = `
    <main class="max-w-5xl mx-auto px-4 py-8">
      <div class="breadcrumb"><a href="#/" class="text-teal font-bold">🏠 الرئيسية</a> ← <a href="#/gov/${g.id}" class="text-teal font-bold">${esc(g.n)}</a> ← <span>${esc(p.n)}</span></div>

      <div class="relative h-72 md:h-96 rounded-3xl overflow-hidden shadow-cardlg">
        ${imgLayer(p.img, cat.e)}
        <div class="absolute inset-0 bg-gradient-to-t from-[#0c2237]/95 via-[#0c2237]/30 to-transparent"></div>
        <div class="absolute bottom-0 inset-x-0 p-6 md:p-8 text-white">
          <div class="mb-2">${catChip(p.c)} ${p.pop >= 9 ? '<span class="chip bg-gold !text-[#3a2a05] ms-1">🔥 الأكثر زيارة</span>' : ''}</div>
          <h1 class="text-2xl md:text-4xl font-black">${esc(p.n)}</h1>
          <p class="text-white/85 mt-1">📍 ${esc(g.n)} — ${esc(g.region)}</p>
        </div>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mt-6">
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">سعر التذكرة</div><div class="text-lg font-black ${p.p === 0 ? 'text-green-700' : 'text-gold2'}">${p.p === 0 ? '🎉 مجاني' : fmt(p.p) + ' / للفرد'}</div></div>
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">مواعيد الزيارة</div><div class="text-sm font-black text-navy mt-1">${esc(p.h)}</div></div>
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">الشعبية</div><div class="text-lg font-black text-navy">${'⭐'.repeat(Math.min(5, Math.round(p.pop / 2)))}</div></div>
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">التصنيف</div><div class="text-lg font-black text-navy mt-1">${cat.e} ${esc(p.c)}</div></div>
      </div>

      <div class="card p-6 md:p-7 mt-6">
        <h3 class="font-black text-navy text-lg">📝 عن المكان</h3>
        <p class="mt-1.5">${esc(p.d)}</p>
        <div class="mt-5 bg-[#eaf4f2] border-s-4 border-teal rounded-xl p-4">
          <h3 class="font-black text-navy">💡 ليه لازم تزوره؟</h3>
          <p class="mt-1">${esc(p.w)}</p>
        </div>
        <div class="flex gap-2.5 mt-6 flex-wrap">
          <button data-book="${g.id}/${p.idx}" class="btn-gold">🎟️ احجز تذكرتك دلوقتي</button>
          <a href="#/gov/${g.id}" class="btn-ghost">→ أماكن تانية في ${esc(g.n)}</a>
        </div>
        <p class="text-center text-xs text-muted mt-4">⚠️ السعر تقريبي وقد يتغير — تأكد من السعر الرسمي قبل الزيارة.</p>
      </div>

      ${near.length ? `
      <div class="mt-12">
        <h2 class="text-xl font-black text-navy mb-4">📍 أماكن كمان في ${esc(g.n)}</h2>
        <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">${near.map(placeCard).join('')}</div>
      </div>` : ''}
    </main>`;
}

function parseBudgetQuery(qs) {
  const q = new URLSearchParams(qs || '');
  return {
    amount: Math.max(0, parseFloat(q.get('a')) || 0),
    people: Math.max(1, parseInt(q.get('p'), 10) || 1),
    days: Math.max(1, Math.min(7, parseInt(q.get('d'), 10) || 1)),
    govId: q.get('g') || '',
  };
}

function renderBudget(qs) {
  const hasParams = !!(qs && qs.includes('a='));

  if (!hasParams) {
    view().innerHTML = `
      <main class="max-w-5xl mx-auto px-4 py-8">
        <div class="breadcrumb"><a href="#/" class="text-teal font-bold">🏠 الرئيسية</a> ← <span>💰 حساب ميزانيتي</span></div>
        <div class="card p-6 md:p-8 fade-up">
          <h1 class="text-2xl font-black text-navy">💰 كام معاك؟ خلّينا نخطط</h1>
          <p class="text-muted text-sm mt-1 mb-6">اكتب المبلغ اللي معاك — المحرك الذكي هيقترح خطة رحلة كاملة على قد ميزانيتك، أو اسأل المساعد الذكي 🤖</p>
          ${budgetFormHtml('b')}
        </div>
      </main>`;
    $('#b-go').addEventListener('click', () => {
      const a = parseFloat($('#b-amount').value) || 0;
      const p = parseInt($('#b-people').value, 10) || 1;
      const d = parseInt($('#b-days').value, 10) || 1;
      const g = $('#b-gov').value;
      location.hash = `#/budget?a=${a}&p=${p}&d=${d}&g=${g}`;
    });
    return;
  }

  const params = parseBudgetQuery(qs);
  let plan = buildPlan(params.amount, params.people, params.days, params.govId);
  let noteExtra = '';
  if (plan.fallback) {
    noteExtra = `مفيش أماكن كانت مناسبة في المحافظة المختارة بالمبلغ ده، فبنقدملك خطة على كل مصر 👇`;
    plan = buildPlan(params.amount, params.people, params.days, '');
  }

  const govName = params.govId ? (govById(params.govId) || {}).n : '';
  const remaining = Math.max(0, plan.amount - plan.total);

  const dayCards = plan.days.map((dayPlaces, di) => {
    const dayTotal = dayPlaces.reduce((s, x) => s + x.cost, 0);
    const govsInDay = [...new Set(dayPlaces.map((x) => x.gov.n))].join(' + ');
    return `
      <div class="card mb-4 fade-up">
        <div class="bg-navy text-white px-5 py-3 flex justify-between gap-2 flex-wrap items-center">
          <span class="font-black">📅 اليوم ${di + 1} <small class="opacity-75 font-bold">(${esc(govsInDay)})</small></span>
          <span class="text-gold font-black text-sm">تكلفة اليوم: ${fmt(dayTotal)}${params.people > 1 ? ` <small class="opacity-75">(لـ${params.people} أشخاص)</small>` : ''}</span>
        </div>
        ${dayPlaces.map((x) => {
          const cat = CATS[x.c] || { e: '📍' };
          return `
          <div class="flex items-center gap-3.5 px-5 py-3.5 border-b border-[#f1ead9] last:border-0">
            <div class="text-2xl shrink-0">${cat.e}</div>
            <div class="flex-1 min-w-0">
              <a href="#/place/${x.gov.id}/${x.idx}" class="font-extrabold text-navy hover:text-teal transition">${esc(x.n)}</a>
              <div class="text-xs text-muted">📍 ${esc(x.gov.n)} · 🕒 ${esc(x.h)}</div>
            </div>
            <div class="font-black whitespace-nowrap text-sm ${x.cost === 0 ? 'text-green-700' : 'text-gold2'}">${fmt(x.cost)}${params.people > 1 && x.cost > 0 ? ` <small class="font-semibold text-muted">×${params.people}</small>` : ''}</div>
            <div class="flex gap-1.5 shrink-0">
              <a href="#/place/${x.gov.id}/${x.idx}" class="btn-ghost btn-sm">تفاصيل</a>
              <button data-book="${x.gov.id}/${x.idx}" class="btn-gold btn-sm">🎟️</button>
            </div>
          </div>`;
        }).join('')}
      </div>`;
  }).join('');

  const notes = [];
  if (plan.count === 0) notes.push('😅 المبلغ ده مش كافي لتذكرة واحدة من الأماكن المدفوعة — بس عندنا ' + totalFree + ' مكان مجاني، جرّب تزوّد الميزانية شوية.');
  else if (plan.total === 0) notes.push('🎉 ميزانيتك بتكفي أماكن مجانية حلوة كده — السفر المجاني ممكن برضه!');
  if (remaining > 0 && plan.total > 0) notes.push(`💵 فاضل معاك <b>${fmt(remaining)}</b> — ممكن تصرفه على مواصلات أو أكل أو تذكرة إضافية.`);
  if (plan.total > 0) notes.push('🚌 احسبنا ١٠٪ من الميزانية كاحتياطي للمواصلات — لو مش هتتنقل كتير، الميزانية تكفي أماكن أكتر.');
  notes.push('⚠️ الأسعار تقريبية وقابلة للتغيير — تأكد من السعر الرسمي قبل الحجز.');
  if (noteExtra) notes.unshift(noteExtra);

  const planSummaryText = `عندي خطة من محرك الموقع: ${plan.days.map((day, di) => `اليوم ${di + 1}: ` + day.map((x) => x.n + ' (' + x.gov.n + ')').join(' + ')).join(' | ')}. إجمالي التذاكر ${plan.total} جنيه من ميزانية ${plan.amount} جنيه لـ${params.people} أشخاص.`;

  view().innerHTML = `
    <main class="max-w-5xl mx-auto px-4 py-8">
      <div class="breadcrumb"><a href="#/" class="text-teal font-bold">🏠 الرئيسية</a> ← <span>💰 خطتك الذكية</span></div>
      <div class="relative rounded-3xl overflow-hidden hero-glow text-white p-7 md:p-9 mb-7 shadow-cardlg fade-up">
        <h1 class="text-2xl md:text-3xl font-black">🤖 خطتك المقترحة ${params.govId ? `في ${esc(govName)}` : 'في كل مصر'}</h1>
        <p class="text-white/80 mt-2">ميزانية ${fmt(plan.amount)} · ${params.people} ${params.people === 1 ? 'شخص' : 'أشخاص'} · ${params.days} ${params.days === 1 ? 'يوم' : 'أيام'} — اخترناها على قد مبلغك بالظبط</p>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-7">
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">ميزانيتك</div><div class="text-xl font-black text-navy">${fmt(plan.amount)}</div></div>
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">تكلفة الخطة</div><div class="text-xl font-black text-gold2">${fmt(plan.total)}</div></div>
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">الفاضل معاك</div><div class="text-xl font-black text-green-700">${fmt(remaining)}</div></div>
        <div class="info-box text-center"><div class="text-xs text-muted font-bold">عدد الأماكن</div><div class="text-xl font-black text-navy">${plan.count} ${plan.count === 1 ? 'مكان' : 'أماكن'}</div></div>
      </div>

      ${dayCards || `<div class="card p-12 text-center"><div class="text-5xl">🏜️</div><h3 class="font-black text-navy mt-3">مفيش خطة مناسبة</h3><p class="text-muted text-sm mt-1">جرّب تزود الميزانية أو شوف الأماكن المجانية في الرئيسية</p><a href="#/" class="btn-gold mt-5">رجوع للرئيسية</a></div>`}

      <div class="card p-5 !bg-[#fdf6e3] !border-[#f0e2b6]">
        <b class="text-navy">📌 ملاحظات المحرك الذكي:</b>
        <ul class="mt-2 space-y-1 text-sm ps-5 list-disc">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>
      </div>

      <div class="flex gap-2.5 mt-6 flex-wrap">
        <a href="#/budget" class="btn-navy">✏️ عدّل الميزانية</a>
        <a href="#/ai?msg=${encodeURIComponent('لدينا هذه الخطة: ' + planSummaryText + ' — تحللها وتقترح تحسينات أو بدائل؟')}" class="btn-gold">🤖 حلّل الخطة بالذكاء الاصطناعي</a>
        <a href="#/" class="btn-ghost">🏠 الرئيسية</a>
      </div>
    </main>`;
}

function renderSearch(q) {
  const query = (q || '').trim().toLowerCase();
  const results = allPlaces().filter((p) =>
    !query || p.n.toLowerCase().includes(query) || p.d.toLowerCase().includes(query) ||
    p.gov.n.toLowerCase().includes(query) || p.c.includes(query)
  );
  view().innerHTML = `
    <main class="max-w-6xl mx-auto px-4 py-8">
      <div class="breadcrumb"><a href="#/" class="text-teal font-bold">🏠 الرئيسية</a> ← <span>🔍 نتائج البحث</span></div>
      <div class="flex items-center gap-3 mb-6 flex-wrap">
        <h1 class="text-2xl font-black text-navy">🔍 نتائج البحث عن "${esc(query)}"</h1>
        <span class="bg-[#eee4cf] text-gold2 font-extrabold text-xs px-3 py-1 rounded-full">${results.length} نتيجة</span>
      </div>
      ${results.length
        ? `<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">${results.map(placeCard).join('')}</div>`
        : `<div class="card p-12 text-center"><div class="text-5xl">🔍</div><h3 class="font-black text-navy mt-3">مفيش نتائج</h3><p class="text-muted text-sm mt-1">جرّب كلمة تانية — مثلًا: أهرامات، بحر، معبد، متحف</p></div>`}
    </main>`;
}

function renderBookings() {
  const list = getBookings().slice().reverse();
  view().innerHTML = `
    <main class="max-w-4xl mx-auto px-4 py-8">
      <div class="breadcrumb"><a href="#/" class="text-teal font-bold">🏠 الرئيسية</a> ← <span>🎟️ حجوزاتي</span></div>
      <div class="flex items-center gap-3 mb-6 flex-wrap">
        <h1 class="text-2xl font-black text-navy">🎟️ حجوزاتي</h1>
        <span class="bg-[#eee4cf] text-gold2 font-extrabold text-xs px-3 py-1 rounded-full">${list.length} حجز</span>
      </div>
      ${list.length ? list.map((b) => `
        <div class="card p-5 mb-3 flex gap-4 items-center flex-wrap fade-up">
          <div class="bg-[#f1ead9] text-gold2 font-black rounded-xl px-4 py-2 tracking-wider" style="direction:ltr">${esc(b.code)}</div>
          <div class="flex-1 min-w-[200px]">
            <h4 class="font-black text-navy">${esc(b.place)}</h4>
            <div class="text-sm text-muted">📍 ${esc(b.gov)} · 📅 ${esc(b.date)} · 🎟️ ${b.tickets} تذكرة · 💰 ${fmt(b.total)}</div>
            <div class="text-sm text-muted">👤 ${esc(b.name)}</div>
          </div>
          <span class="bg-green-100 text-green-700 font-extrabold text-xs px-3 py-1.5 rounded-full">✅ حجز تجريبي</span>
          <button data-delbooking="${esc(b.code)}" class="btn-ghost btn-sm">🗑️ حذف</button>
        </div>`).join('')
      : `<div class="card p-12 text-center"><div class="text-5xl">🎫</div><h3 class="font-black text-navy mt-3">مفيش حجوزات لسه</h3><p class="text-muted text-sm mt-1">اختار مكان من أي محافظة واعمل حجز تجريبي — الكود هيظهر فورًا</p><a href="#/" class="btn-gold mt-5">🗺️ استكشف الأماكن</a></div>`}
      <p class="text-center text-xs text-muted mt-5">🧪 دي نسخة تجريبية: الحجز بدون دفع حقيقي. عند الإطلاق هيتربط ببوابة دفع (Paymob / Fawry).</p>
    </main>`;
}

// ============================================================
//  صفحة المساعد الذكي (شات)
// ============================================================
const chatState = { msgs: [] };
const SUGGESTIONS = [
  '💰 معايا 1000 جنيه ويوم في القاهرة',
  '🏖️ أرخص رحلة ساحل ممكنة',
  '🆓 عايز أماكن مجاني بس',
  '🎈 3 أيام في الأقصر مع أسرتي',
];

function renderAI(prefill) {
  const cfg = getAiCfg();
  const modeChip = cfg.key
    ? `<span class="chip bg-gold !text-[#3a2a05]">🤖 AI حقيقي (${cfg.provider === 'openai' ? 'OpenAI' : 'Gemini'})</span>`
    : `<span class="chip bg-teal">⚡ المحرك المحلي — ضيف مفتاح AI</span>`;

  view().innerHTML = `
    <main class="max-w-3xl mx-auto px-4 py-8">
      <div class="flex items-center justify-between gap-3 flex-wrap mb-5">
        <div>
          <h1 class="text-2xl md:text-3xl font-black text-navy">🤖 المساعد الذكي</h1>
          <p class="text-sm text-muted mt-1">اسأل أي سؤال عن السفر في مصر — هيرشحلك أماكن وخطط على قد ميزانيتك</p>
        </div>
        <div class="flex gap-2 items-center flex-wrap">
          ${modeChip}
          <button id="ai-settings" class="btn-ghost btn-sm">⚙️ إعدادات الـ AI</button>
          <button id="ai-clear" class="btn-ghost btn-sm">🧹 مسح المحادثة</button>
        </div>
      </div>

      <div class="card">
        <div id="chat-scroll" class="h-[56vh] overflow-y-auto p-4 space-y-3 bg-[#fbf8f0]"></div>
        <div id="chat-suggest" class="px-4 pb-3 flex gap-2 flex-wrap bg-[#fbf8f0]"></div>
        <form id="chat-form" class="border-t border-[#eee3cd] p-3 flex gap-2 bg-white rounded-b-2xl">
          <input id="chat-input" class="field-input flex-1" placeholder="مثال: معايا 1500 جنيه ويومين في الإسكندرية…" autocomplete="off">
          <button class="btn-gold shrink-0" type="submit">إرسال 📨</button>
        </form>
      </div>

      <p class="text-center text-xs text-muted mt-4 px-4">🧪 من غير مفتاح API بيشتغل المحرك المحلي (خوارزمية الميزانية). ضيف مفتاح Gemini مجاني من الإعدادات عشان ردود ذكاء اصطناعي حقيقية — المفتاح بيتخزن في متصفحك بس.</p>
    </main>`;

  drawChat();

  $('#ai-settings').addEventListener('click', openSettings);
  $('#ai-clear').addEventListener('click', () => { chatState.msgs = []; drawChat(); });
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#chat-input');
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    sendChat(q);
  });

  if (prefill) sendChat(prefill);
}

function drawChat() {
  const box = $('#chat-scroll');
  if (!box) return;
  const empty = chatState.msgs.length === 0;

  box.innerHTML = empty ? `
    <div class="msg-ai max-w-[85%] ms-auto">أهلين بيك في سيّاح مصر 🐪\n\nأنا مساعدك الذكي — اسألني عن أي مكان في مصر، أو قولي ميزانيتك وأنا أرتبلك خطة رحلة كاملة.\n\nمثال: "معايا 2000 جنيه ويومين في الساحل" 🏖️</div>
  ` : chatState.msgs.map((m) => m.role === 'user'
    ? `<div class="flex"><div class="msg-user max-w-[85%] ms-auto">${esc(m.text)}</div></div>`
    : `<div class="flex"><div class="msg-ai max-w-[92%]">${esc(m.text)}</div></div>`
  ).join('');

  const sug = $('#chat-suggest');
  if (sug) {
    sug.style.display = empty ? '' : 'none';
    sug.innerHTML = empty ? SUGGESTIONS.map((s) => `<button type="button" class="suggest-chip" data-suggest="${esc(s.replace(/^💰 |^🏖️ |^🆓 |^🎈 /g, ''))}">${s}</button>`).join('') : '';
    sug.querySelectorAll('[data-suggest]').forEach((b) => b.addEventListener('click', () => sendChat(b.dataset.suggest)));
  }

  box.scrollTop = box.scrollHeight;
}

async function sendChat(question) {
  chatState.msgs.push({ role: 'user', text: question });
  drawChat();

  const box = $('#chat-scroll');
  const typing = document.createElement('div');
  typing.className = 'flex';
  typing.innerHTML = `<div class="msg-ai"><span class="typing"><span></span><span></span><span></span></span></div>`;
  box.appendChild(typing);
  box.scrollTop = box.scrollHeight;

  const reply = await getAiReply(question);
  typing.remove();
  chatState.msgs.push({ role: 'ai', text: reply });
  drawChat();
}

// ============================================================
//  مودال الحجز
// ============================================================
function openBooking(govId, idx) {
  const g = govById(govId);
  const p = placeById(govId, idx);
  if (!g || !p) return;
  const cat = CATS[p.c] || { e: '📍' };

  const root = $('#modal-root');
  root.innerHTML = `
    <div class="fixed inset-0 z-[100] bg-[#0f1e2d]/70 backdrop-blur-sm flex items-center justify-center p-4" id="booking-overlay">
      <div class="bg-white rounded-3xl w-full max-w-md shadow-cardlg modal-pop max-h-[92vh] flex flex-col overflow-hidden">
        <div class="hero-glow text-white px-6 py-4 flex justify-between items-center">
          <h3 class="font-black">🎟️ حجز تذكرة — ${esc(p.n)}</h3>
          <button class="bg-white/15 hover:bg-white/25 w-8 h-8 rounded-full transition" id="booking-close">✕</button>
        </div>
        <div class="p-6 overflow-y-auto">
          <div class="flex gap-3 items-center bg-[#faf5ea] border border-[#eee3cd] rounded-2xl p-3.5 mb-4">
            <div class="text-3xl">${cat.e}</div>
            <div>
              <div class="font-black text-navy text-sm">${esc(p.n)}</div>
              <div class="text-xs text-muted">📍 ${esc(g.n)} · 🕒 ${esc(p.h)} · 💰 ${p.p === 0 ? 'مجاني' : fmt(p.p) + ' / للتذكرة'}</div>
            </div>
          </div>
          <form id="booking-form">
            <div class="mb-3.5"><label class="field-label">الاسم بالكامل *</label><input id="bk-name" type="text" placeholder="مثلاً: أحمد محمد" class="field-input" required></div>
            <div class="mb-3.5"><label class="field-label">رقم الموبايل *</label><input id="bk-phone" type="tel" placeholder="01xxxxxxxxx" pattern="01[0-9]{9}" class="field-input" required></div>
            <div class="mb-3.5"><label class="field-label">تاريخ الزيارة *</label><input id="bk-date" type="date" min="${todayStr()}" class="field-input" required></div>
            <div class="mb-3.5"><label class="field-label">عدد التذاكر</label><input id="bk-tickets" type="number" min="1" max="20" value="1" class="field-input"></div>
            <div class="flex justify-between items-center bg-[#eaf4f2] rounded-xl px-4 py-3 my-4 font-black text-navy">
              <span>الإجمالي:</span><span class="text-teal text-lg" id="bk-total">${fmt(p.p * 1)}</span>
            </div>
            <button type="submit" class="btn-gold w-full">✅ تأكيد الحجز التجريبي</button>
          </form>
          <p class="text-center text-xs text-muted mt-3">🧪 حجز تجريبي بدون دفع — هيتاح دفع حقيقي قريب (Paymob / Fawry)</p>
        </div>
      </div>
    </div>`;

  const close = () => { root.innerHTML = ''; };
  $('#booking-close').addEventListener('click', close);
  $('#booking-overlay').addEventListener('click', (e) => { if (e.target.id === 'booking-overlay') close(); });

  const ticketsEl = $('#bk-tickets');
  ticketsEl.addEventListener('input', () => {
    const n = Math.max(1, parseInt(ticketsEl.value, 10) || 1);
    $('#bk-total').textContent = p.p === 0 ? 'مجاني 🎉' : fmt(p.p * n);
  });

  $('#booking-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#bk-name').value.trim();
    const phone = $('#bk-phone').value.trim();
    const date = $('#bk-date').value;
    const tickets = Math.max(1, parseInt(ticketsEl.value, 10) || 1);
    if (!name || !phone || !date) { toast('⚠️ كمّل البيانات الناقصة'); return; }

    const booking = {
      code: 'SM-' + Math.floor(100000 + Math.random() * 900000),
      place: p.n, gov: g.n, govId, idx, name, phone, date, tickets,
      total: p.p * tickets, createdAt: Date.now(),
    };
    const list = getBookings();
    list.push(booking);
    saveBookings(list);

    root.querySelector('.p-6').innerHTML = `
      <div class="text-center py-3">
        <div class="text-6xl">🎉</div>
        <h3 class="font-black text-green-700 text-xl mt-2">تم الحجز بنجاح!</h3>
        <p class="text-muted text-sm mt-1">كود حجزك (احفظه كويس):</p>
        <div class="inline-block bg-navy text-gold font-black text-2xl tracking-[3px] rounded-xl px-6 py-2 my-3" style="direction:ltr">${booking.code}</div>
        <p class="text-muted text-sm">${esc(p.n)} — ${esc(g.n)}<br>📅 ${esc(date)} · 🎟️ ${tickets} تذكرة · 💰 ${booking.total === 0 ? 'مجاني 🎉' : fmt(booking.total)}</p>
        <p class="text-xs text-muted mt-2">🧪 حجز تجريبي — هيوصلك تأكيد حقيقي عند الإطلاق.</p>
        <div class="flex gap-2 justify-center mt-5">
          <a class="btn-gold btn-sm" href="#/bookings" id="bk-goto">🎟️ شوف حجوزاتي</a>
          <button class="btn-ghost btn-sm" id="bk-done">تمام</button>
        </div>
      </div>`;
    $('#bk-goto').addEventListener('click', close);
    $('#bk-done').addEventListener('click', close);
    toast('✅ تم الحجز — كودك: ' + booking.code);
  });
}

// ============================================================
//  مودال إعدادات الـ AI
// ============================================================
function openSettings() {
  const cfg = getAiCfg();
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="fixed inset-0 z-[100] bg-[#0f1e2d]/70 backdrop-blur-sm flex items-center justify-center p-4" id="settings-overlay">
      <div class="bg-white rounded-3xl w-full max-w-md shadow-cardlg modal-pop max-h-[92vh] flex flex-col overflow-hidden">
        <div class="hero-glow text-white px-6 py-4 flex justify-between items-center">
          <h3 class="font-black">⚙️ إعدادات الذكاء الاصطناعي</h3>
          <button class="bg-white/15 hover:bg-white/25 w-8 h-8 rounded-full transition" id="settings-close">✕</button>
        </div>
        <div class="p-6 overflow-y-auto">
          <p class="text-sm text-muted mb-4">ضيف مفتاح API عشان المساعد الذكي يرد بذكاء اصطناعي حقيقي. من غير مفتاح بيشتغل المحرك المحلي المجاني.</p>
          <form id="ai-form">
            <div class="mb-3.5">
              <label class="field-label">المزوّد</label>
              <select id="ai-provider" class="field-input">
                <option value="gemini" ${cfg.provider !== 'openai' ? 'selected' : ''}>Google Gemini (مفتاح مجاني ⭐)</option>
                <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI (ChatGPT)</option>
              </select>
            </div>
            <div class="mb-3.5">
              <label class="field-label">اسم الموديل (اختياري)</label>
              <input id="ai-model" class="field-input" placeholder="${cfg.provider === 'openai' ? 'gpt-4o-mini' : 'gemini-2.0-flash'}" value="${esc(cfg.model || '')}">
            </div>
            <div class="mb-3.5">
              <label class="field-label">مفتاح الـ API</label>
              <input id="ai-key" type="password" class="field-input" placeholder="${cfg.provider === 'openai' ? 'sk-...' : 'AIza...'}" value="${esc(cfg.key || '')}">
            </div>
            <div class="flex gap-2 flex-wrap">
              <button type="submit" class="btn-gold flex-1">💾 حفظ</button>
              <button type="button" class="btn-ghost flex-1" id="ai-test">🔌 اختبار الاتصال</button>
              <button type="button" class="btn-ghost flex-1 !text-red-600" id="ai-clear-key">🗑️ مسح المفتاح</button>
            </div>
          </form>
          <div id="ai-test-result" class="mt-4 text-sm"></div>
          <div class="mt-4 bg-[#fdf6e3] border border-[#f0e2b6] rounded-xl p-3.5 text-xs text-muted">
            🔒 المفتاح بيتخزن في متصفح <b>إنت بس</b> (localStorage) ومش بيروح لأي سيرفر تاني غير مزوّد الـ AI نفسه.<br>
            🔑 احصل على مفتاح Gemini مجاني من: <span style="direction:ltr" class="font-bold text-teal">aistudio.google.com</span><br>
            🏢 للنشر الرسمي: يفضّل نقل المفتاح لسيرفر وسيط (Proxy) عشان أمانه — الشرح في README.
          </div>
        </div>
      </div>
    </div>`;

  const close = () => { root.innerHTML = ''; };
  $('#settings-close').addEventListener('click', close);
  $('#settings-overlay').addEventListener('click', (e) => { if (e.target.id === 'settings-overlay') close(); });

  $('#ai-form').addEventListener('submit', (e) => {
    e.preventDefault();
    saveAiCfg({
      provider: $('#ai-provider').value,
      model: $('#ai-model').value.trim(),
      key: $('#ai-key').value.trim(),
    });
    toast('💾 تم حفظ الإعدادات');
    close();
    route();
  });

  $('#ai-test').addEventListener('click', async () => {
    const testCfg = {
      provider: $('#ai-provider').value,
      model: $('#ai-model').value.trim(),
      key: $('#ai-key').value.trim(),
    };
    const box = $('#ai-test-result');
    if (!testCfg.key) { box.innerHTML = '<span class="text-red-600 font-bold">⚠️ اكتب المفتاح الأول</span>'; return; }
    box.innerHTML = '<span class="text-muted">⏳ بتجرّب الاتصال…</span>';
    try {
      const reply = testCfg.provider === 'openai'
        ? await callOpenAI(testCfg, [{ role: 'user', text: 'رد بكلمة واحدة: تمام' }])
        : await callGemini(testCfg, [{ role: 'user', text: 'رد بكلمة واحدة: تمام' }]);
      box.innerHTML = `<span class="text-green-700 font-bold">✅ الاتصال شغال! الرد: "${esc(reply.slice(0, 100))}"</span>`;
    } catch (err) {
      box.innerHTML = `<span class="text-red-600 font-bold">❌ فشل الاتصال: ${esc(String(err.message).slice(0, 150))}</span>`;
    }
  });

  $('#ai-clear-key').addEventListener('click', () => {
    saveAiCfg({});
    toast('🗑️ تم مسح المفتاح — المحرك المحلي هو الشغال');
    close();
    route();
  });
}

// ============================================================
//  التوجيه (Router)
// ============================================================
function route() {
  const hash = location.hash.slice(1) || '/';
  const [path, qs] = hash.split('?');
  const parts = path.split('/').filter(Boolean);

  document.querySelectorAll('nav a[data-route]').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === (parts[0] || ''));
  });

  if (parts[0] === 'gov' && parts[1]) renderGov(parts[1]);
  else if (parts[0] === 'place' && parts[1]) renderPlace(parts[1], parseInt(parts[2], 10) || 0);
  else if (parts[0] === 'budget') renderBudget(qs);
  else if (parts[0] === 'search') renderSearch(new URLSearchParams(qs || '').get('q') || '');
  else if (parts[0] === 'bookings') renderBookings();
  else if (parts[0] === 'ai') renderAI(new URLSearchParams(qs || '').get('msg') || '');
  else renderHome();

  window.scrollTo({ top: 0 });
}

// ---------- الأحداث العامة ----------
document.addEventListener('click', (e) => {
  const bookBtn = e.target.closest('[data-book]');
  if (bookBtn) {
    e.preventDefault();
    e.stopPropagation();
    const [govId, idx] = bookBtn.dataset.book.split('/');
    openBooking(govId, parseInt(idx, 10));
    return;
  }
  const delBtn = e.target.closest('[data-delbooking]');
  if (delBtn) {
    const code = delBtn.dataset.delbooking;
    if (confirm('تتأكد حذف الحجز ' + code + '؟')) {
      saveBookings(getBookings().filter((b) => b.code !== code));
      toast('🗑️ تم حذف الحجز');
      renderBookings();
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'global-search') {
    const q = e.target.value.trim();
    if (q) location.hash = '#/search?q=' + encodeURIComponent(q);
  }
});

window.addEventListener('hashchange', route);
window.addEventListener('DOMContentLoaded', () => {
  const gs = $('#global-search');
  if (gs) gs.addEventListener('input', () => {
    if (!gs.value.trim() && location.hash.startsWith('#/search')) location.hash = '#/';
  });
  updateBadge();
  route();
});
