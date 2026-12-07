// ai —— AI 解卦全链：上下文构建、流式请求、多配置档案管理、默认提示词
// 必须在 settings.js 之前加载（DEFAULT_SETTINGS 引用了本文件的 DEFAULT_AI）

/* ============ AI 解卦 ============ */
const AI_METHOD_LABEL = Object.fromEntries(METHOD_ORDER.map(m => [m, METHODS[m].ai]));

function buildAiContext(gua, change, question, readingContext = {}) {
    const changing = change.changingYaos || [];
    const changePos = changing.length
        ? changing.map(p => YAO_POS_CN[p]).join('、') + '爻动'
        : '没有动爻';
    // 主断之爻：复用既有取爻规则，只给 AI 主断指向的那一爻，而非六爻全丢
    const main = getMainReading(gua, change);
    const bianGua = (change.hasChange && change.changeGua)
        ? `${change.changeGua[0]}（${change.changeGua[1]}）`
        : '无（没有动爻）';
    return {
        question: (question && question.trim()) ? question.trim() : '没写问题，看近况',
        time: readingContext.date || readingContext.createdAt || '未知（原记录未保存起卦时间）',
        readingTime: new Date().toLocaleString('zh-CN'),
        method: AI_METHOD_LABEL[readingContext.method] || '未知（原记录未保存起卦方式）',
        benGua: gua[0],
        benTitle: gua[1],
        symbol: gua[2],
        bianGua,
        changePos,
        changeYao: main.text,
        reading: buildAiReadingBlock(gua, change, question, readingContext, main)
    };
}

// 提示词里的整卦信息：AI 手上没有《周易》原文也能照着解。缺的项（没写问题、没记起卦方式、没有之卦）整行不写
const TRIGRAM_OF_SYMBOL = { '☰': '乾', '☱': '兑', '☲': '离', '☳': '震', '☴': '巽', '☵': '坎', '☶': '艮', '☷': '坤' };
function buildAiReadingBlock(gua, change, question, readingContext = {}, main = getMainReading(gua, change)) {
    const updown = g => { const s = Array.from(g[2] || ''); return s.length === 2 ? `（上${TRIGRAM_OF_SYMBOL[s[0]]}下${TRIGRAM_OF_SYMBOL[s[1]]}）` : ''; };
    const xiang = name => (typeof DA_XIANG !== 'undefined' && DA_XIANG[name]) ? `象曰：${DA_XIANG[name]}。` : '';
    const guaLines = g => [`${g[0]}${updown(g)}`, `卦辞：${g[1]}`, xiang(g[0])].filter(Boolean);
    const changing = change.changingYaos || [];
    const q = question && question.trim();
    const when = readingContext.date || readingContext.createdAt || '';
    const how = AI_METHOD_LABEL[readingContext.method] || '';
    // 一段一组，组和组之间空一行；整组缺的就不出现
    const head = [q && `【所问】${q}`, (when || how) && `【起卦】${[when, how].filter(Boolean).join('，')}`].filter(Boolean);
    const yao = [changing.length ? '【六爻】自下而上，标「动」的是动爻' : '【六爻】自下而上，没有动爻',
        ...gua[3].split('|').map((y, i) => y + (changing.includes(i) ? '（动）' : ''))];
    const quotes = main.lines.map(l => `${l.from}「${l.text}」`).join('；');
    const groups = [
        head,
        [`【本卦】${guaLines(gua).join('\n')}`],
        yao,
        change.hasChange && change.changeGua ? [`【之卦】${guaLines(change.changeGua).join('\n')}`] : [],
        [`【主断】${String(main.how || '').replace(/。$/, '')}：${quotes}`]
    ];
    return groups.filter(g => g.length).map(g => g.join('\n')).join('\n\n');
}

function fillPrompt(tpl, ctx) {
    return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in ctx ? ctx[k] : m));
}

// 按唯一 ID 写回；记录已删除/未能保存时不猜测，也不写入相似记录。
function persistAiReading(reading, historyId) {
    if (!historyId) return;
    const settings = loadSettings();
    if (!settings.ai || !settings.ai.saveToHistory) return;
    try {
        const history = readHistorySafe();
        const idx = history.findIndex(h => h.id === historyId);
        if (idx !== -1) {
            history[idx].aiReading = reading;
            // 解读是花钱买的，写回即刷新 updatedAt：另一台设备的旧副本同步过来时盖不掉它
            touch(history[idx]);
            localStorage.setItem('divinationHistory', JSON.stringify(history.slice(0, HISTORY_MAX)));
            syncHistory();
        }
    } catch (e) {
        showToast('解读写好了，但没能存进牌册，需要的话先复制下来', 'error');
    }
}

const AI_IDLE_TIMEOUT_MS = 90000;
const AI_LOADING_HTML = '<div class="ai-loading"><span class="ai-loading-dot"></span><span class="ai-loading-dot"></span><span class="ai-loading-dot"></span><span class="ai-loading-text">正在解读…</span></div>';

// 同一条记录的 AI 解读，这次打开页面期间只请求一次：还在请求时又打开这条记录，就等着同一个请求；
// 关了「存进牌册」的解读也记在这里，再打开直接显示，不再花一次钱。请求失败的不记，下次照常可以再请
const _aiByRecord = new Map();
function runAiReading(gua, change, question, bodyEl, readingContext = {}) {
    const id = readingContext.historyId;
    const known = id && _aiByRecord.get(id);
    if (known) {
        bodyEl.innerHTML = AI_LOADING_HTML;
        known.then(text => {
            if (!bodyEl.isConnected) return;
            if (text) {
                bodyEl.innerHTML = '<div class="ai-reading-text"></div>';
                bodyEl.querySelector('.ai-reading-text').textContent = text;
            } else offerAiReading(gua, change, question, bodyEl, readingContext);
        });
        return known;
    }
    const pending = requestAiReading(gua, change, question, bodyEl, readingContext).then(text => {
        if (text) persistAiReading(text, id);
        else if (id && _aiByRecord.get(id) === pending) _aiByRecord.delete(id);
        return text;
    });
    if (id) _aiByRecord.set(id, pending);
    return pending;
}
// AI 配好了没有：接口地址、Key、模型三样都填了才算。
// 但在 Telegram 里这三样都在服务端，前端一个字都不该填，所以永远算配好了
function aiReady() {
    if (typeof TG !== 'undefined' && TG.isMiniApp) return true;
    const ai = loadSettings().ai || {};
    const p = (ai.profiles && getActiveAiProfile(ai)) || {};
    return !!(p.baseUrl && p.apiKey && p.model);
}
// 还没配好不是出错：不用朱色，写一行淡色说明，后面一个「去设置」直接带到 AI 那一组。
// 在设置里存好之后，这里自动换成「请 AI 解读这一卦」
function aiNotReady(gua, change, question, bodyEl, readingContext = {}) {
    bodyEl.innerHTML = '<p class="ai-unset">还没配置 AI 接口<span class="ai-unset-dot" aria-hidden="true">·</span><button type="button" class="ai-goset">去设置</button><span class="ai-unset-dot" aria-hidden="true">·</span><button type="button" class="ai-goset" data-ai-copy>先复制提示词</button></p>';
    bodyEl.querySelector('.ai-goset').addEventListener('click', openAiSettings);
    wireAiCopy(bodyEl, gua, change, question, readingContext);
    const onSaved = () => {
        if (!bodyEl.isConnected) { document.removeEventListener('ai-config-saved', onSaved); return; }
        if (!aiReady() || !bodyEl.querySelector('.ai-unset')) return;
        document.removeEventListener('ai-config-saved', onSaved);
        offerAiReading(gua, change, question, bodyEl, readingContext);
    };
    document.addEventListener('ai-config-saved', onSaved);
}
// 打开设置，滚到 AI 那一组，左边一道竖线引一下（和生辰组的引导同一个样子）
function openAiSettings() {
    toggleSettings(true);
    const group = document.getElementById('aiConfig');
    const box = group && group.closest('.settings-group');
    if (!box) return;
    const scroller = box.closest('.settings-content');
    if (scroller) scroller.scrollTop = Math.max(0, box.offsetTop - 8);
    box.classList.remove('beckon');
    box.offsetWidth;
    box.classList.add('beckon');
    clearTimeout(openAiSettings._t);
    openAiSettings._t = setTimeout(() => box.classList.remove('beckon'), 2400);
    const first = ['aiBaseUrl', 'aiApiKey', 'aiModel'].map(id => document.getElementById(id)).find(el => el && !el.value.trim());
    if (first && window.matchMedia && window.matchMedia('(hover: hover)').matches) setTimeout(() => first.focus({ preventScroll: true }), 600);
}
function offerAiReading(gua, change, question, bodyEl, readingContext = {}) {
    bodyEl.innerHTML = '<div class="ai-acts"><button class="btn" id="aiRunBtn">请 AI 解读这一卦</button><button type="button" class="btn btn-quiet" data-ai-copy>复制提示词</button></div>';
    bodyEl.querySelector('#aiRunBtn').addEventListener('click', () => {
        // Telegram 里先问一次余额，没额度就直接摆购买卡。
        // 不这么做的话会先转一圈「正在解卦」再弹卡，那一下最像在偷偷扣钱
        if (typeof TG === 'undefined' || !TG.isMiniApp || typeof TG.get !== 'function') {
            runAiReading(gua, change, question, bodyEl, readingContext);
            return;
        }
        const go = () => runAiReading(gua, change, question, bodyEl, readingContext);
        TG.get('/api/me').then(r => (r.ok ? r.json() : null)).then(d => {
            const inSub = !!(d && d.sub && d.sub.until > Date.now() && (d.sub.quota ? d.sub.used < d.sub.quota : true));
            if (d && !inSub && !(d.credits > 0)) {
                offerCredits(bodyEl, go);
                return;
            }
            go();
        }).catch(go);   // 查不到就照常往下走，交给服务端的 402 兜底
    });
    wireAiCopy(bodyEl, gua, change, question, readingContext);
}

// 没接自己的接口也能用 AI：把这一卦连同提示词复制下来，粘到 DeepSeek、豆包、Kimi 这类对话里发出去。
// 提示词和站内解读用同一份（设置里改过就用改过的），两边解出来的口径一致
function buildAiPrompt(gua, change, question, readingContext = {}) {
    const ai = loadSettings().ai || {};
    const p = (ai.profiles && getActiveAiProfile(ai)) || {};
    return fillPrompt(p.prompt || DEFAULT_AI_PROMPT, buildAiContext(gua, change, question, readingContext));
}
function wireAiCopy(bodyEl, gua, change, question, readingContext = {}) {
    bodyEl.querySelectorAll('[data-ai-copy]').forEach(btn => btn.addEventListener('click', async () => {
        const text = buildAiPrompt(gua, change, question, readingContext);
        if (await copyText(text)) {
            showToast('提示词复制好了，粘到 AI 对话框里发出去就行', 'success');
            const label = btn.textContent;
            btn.textContent = '已复制';
            clearTimeout(btn._t);
            btn._t = setTimeout(() => { btn.textContent = label; }, 2000);
        } else {
            showToast('没能自动复制，换个浏览器再试试', 'error');
        }
    }));
}
// 没开站内 AI 解读：头一样就是复制提示词，后面一句带到设置，想在站里直接解的再去接接口
function offerAiCopy(gua, change, question, bodyEl, readingContext = {}) {
    bodyEl.innerHTML = '<button type="button" class="btn" data-ai-copy>复制提示词</button>'
        + '<p class="ai-copy-note">粘到 DeepSeek、豆包、Kimi 这类 AI 的对话框里发出去，它就照这一卦来解。也可以<button type="button" class="ai-goset">在设置里接上自己的接口</button>，直接在这里解。</p>';
    bodyEl.querySelector('.ai-goset').addEventListener('click', openAiSettings);
    wireAiCopy(bodyEl, gua, change, question, readingContext);
}

// 额度用完了：先问后端现在卖什么、什么价，再照着渲染。
// 价格以 server/worker.js 的 PACKS 为准，这里只负责摆样子；
// TG_FALLBACK_PACKS 是取不到价格时的兜底，改定价时两边一起改。
const TG_FALLBACK_PACKS = {
    p1: { stars: 60, credits: 1 },
    p10: { stars: 450, credits: 10 },
    p30: { stars: 1050, credits: 30 },
    sub: { stars: 600, sub: true }
};
// 按次的三档摆一排，包月单独占一整行
const TG_PACK_LABEL = { p1: '1 次', p10: '10 次', p30: '30 次' };
const TG_PACK_ORDER = ['p1', 'p10', 'p30'];

async function offerCredits(bodyEl, retry) {
    bodyEl.innerHTML = '<div class="ai-error">这一卦的解读额度用完了。</div>'
        + '<div class="credit-packs"><span class="credit-hint">正在取价格…</span></div>';
    const box = bodyEl.querySelector('.credit-packs');

    let packs = TG_FALLBACK_PACKS;
    try {
        const r = await TG.post('/api/me', {});
        if (r && r.ok) {
            const d = await r.json();
            if (d && d.packs) packs = d.packs;
        }
    } catch (e) { /* 取不到价格就用兜底价，至少还能下单 */ }
    if (!box.isConnected) return;

    box.innerHTML = '';
    TG_PACK_ORDER.forEach(key => {
        const p = packs[key];
        if (!p) return;
        const per = p.credits ? Math.round(p.stars / p.credits) : p.stars;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'credit-pack';
        b.innerHTML = '<span class="credit-pack-name">' + escHtml(TG_PACK_LABEL[key] || key) + '</span>'
            + '<span class="credit-pack-price">' + p.stars + ' ★</span>'
            + '<span class="credit-pack-note">' + per + ' ★ 一次</span>';
        b.addEventListener('click', () => buyCredits(key, retry));
        box.appendChild(b);
    });

    // 包月比按次划算得多，摊开来单独一行：订阅是「一次决策」，按次是「每次都要重新决定」
    if (packs.sub) {
        const row = document.createElement('div');
        row.className = 'credit-sub';
        row.innerHTML = '<span class="credit-sub-text">'
            + '<span class="credit-sub-name">包月 · 随便问</span>'
            + '<span class="credit-sub-note">30 天不限次，' + packs.sub.stars + ' ★，到期自动续，可随时停</span>'
            + '</span>'
            + '<button type="button" class="btn btn-small">订阅</button>';
        row.querySelector('button').addEventListener('click', () => buyCredits('sub', retry));
        box.appendChild(row);
    }
}

// 刚付完款的时间戳。KV 是全球最终一致的，付完立刻解卦有可能还读不到新额度，
// 这期间收到的 402 不是"没买"，而是"还没同步到"，不能让用户再看到一次购买卡。
let _paidAt = 0;

// 付完直接接着解刚才那一卦。不回填的话，用户付完钱看到的还是「额度用完了」那张卡，
// 那是整个流程里最容易掉人的一步。
async function buyCredits(pack, retry) {
    try {
        const r = await TG.post('/api/invoice', { pack });
        const d = await r.json();
        if (!d.url) { showToast('创建订单失败，稍后再试', 'error'); return; }
        const done = (status) => {
            if (status === 'paid') {
                showToast('已到账，接着解这一卦', 'success');
                TG.haptic('ok');
                _paidAt = Date.now();
                // 等一秒再解：让 KV 的写入先落到离用户最近的那个节点
                if (retry) setTimeout(retry, 1200);
            } else if (status === 'cancelled') {
                showToast('订单取消了', 'error');
            } else if (status === 'failed') {
                showToast('支付没成功，可以再试一次', 'error');
            }
        };
        if (TG.wa && typeof TG.wa.openInvoice === 'function') {
            TG.wa.openInvoice(d.url, done);
        } else {
            window.open(d.url, '_blank', 'noopener');
        }
    } catch (e) {
        showToast('创建订单失败，稍后再试', 'error');
    }
}

async function requestAiReading(gua, change, question, bodyEl, readingContext = {}) {
    const ai = loadSettings().ai || {};
    const profile = getActiveAiProfile(ai);
    // 在 Telegram 里跑时，Key 和模型都在服务端，前端一个字段都不用填；
    // 普通网页打开（或没配接口）时仍然走原来的直连逻辑。
    const serverMode = typeof TG !== 'undefined' && TG.isMiniApp;
    if (!serverMode && (!profile.baseUrl || !profile.apiKey || !profile.model)) {
        aiNotReady(gua, change, question, bodyEl, readingContext);
        return;
    }

    const prompt = fillPrompt(profile.prompt || DEFAULT_AI_PROMPT, buildAiContext(gua, change, question, readingContext));
    bodyEl.innerHTML = AI_LOADING_HTML;

    const url = serverMode
        ? TG.apiBase + '/api/interpret'
        : profile.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    let acc = '';
    let textEl = null;
    const paint = (s) => {
        if (!textEl) {
            bodyEl.innerHTML = '<div class="ai-reading-text"></div>';
            textEl = bodyEl.querySelector('.ai-reading-text');
        }
        textEl.textContent = s;
    };
    const fail = (msg) => {
        bodyEl.innerHTML = `<div class="ai-error">${escHtml(msg)}</div><button class="btn" id="aiRetryBtn">重试</button>`;
        const rb = bodyEl.querySelector('#aiRetryBtn');
        if (rb) rb.addEventListener('click', () => runAiReading(gua, change, question, bodyEl, readingContext));
    };

    // 接口久不回话（连不上、流卡在半路）就掐断，换成可重试的错误，不让加载一直转下去
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    let idle = 0;
    const watch = () => { clearTimeout(idle); if (ctrl) idle = setTimeout(() => ctrl.abort(), AI_IDLE_TIMEOUT_MS); };
    try {
        watch();
        const resp = await fetch(url, {
            signal: ctrl ? ctrl.signal : undefined,
            method: 'POST',
            headers: serverMode
                ? { 'Content-Type': 'application/json', 'X-Tg-Initdata': TG.initData }
                : { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + profile.apiKey },
            body: JSON.stringify(serverMode ? { prompt } : {
                model: profile.model,
                temperature: typeof ai.temperature === 'number' ? ai.temperature : 0.8,
                stream: true,
                messages: [{ role: 'user', content: prompt }]
            })
        });

        if (!resp.ok) {
            let detail = '';
            try { detail = (await resp.text()).slice(0, 240); } catch (e) {}
            if (serverMode && resp.status === 402) {
                // 一分钟内刚付过款：KV 还没同步，给的是"稍等"，不是"再买一次"
                if (Date.now() - _paidAt < 60000) { fail('钱已经到账了，额度同步差几秒，点重试就好。'); return; }
                offerCredits(bodyEl, () => runAiReading(gua, change, question, bodyEl, readingContext));
                return;
            }
            fail(`接口报错（${resp.status}）。${detail}`);
            return;
        }

        // 回退为一次性解析：无可读流，或服务端无视 stream 直接返回整段 JSON
        const ctype = (resp.headers.get('content-type') || '').toLowerCase();
        const canStream = resp.body && typeof resp.body.getReader === 'function';
        if (!canStream || ctype.indexOf('json') !== -1) {
            const data = await resp.json();
            acc = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
            if (!acc) { fail('接口有回应，但没有返回解读内容。'); return; }
            paint(acc);
            return acc;
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let streamError = '';   // 有的接口在流中途用 {"error": …} 报错，记下来，最后没内容时显示它
        const eat = (raw) => {
            const line = raw.trim();
            if (!line || !line.startsWith('data:')) return;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') return;
            try {
                const json = JSON.parse(payload);
                if (json && json.error) {
                    const e = json.error;
                    streamError = typeof e === 'string' ? e : (e.message || JSON.stringify(e));
                    return;
                }
                const delta = json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
                if (delta) { acc += delta; paint(acc); }
            } catch (e) { /* 不是完整的 JSON（按行切过，正常不会出现），跳过这一行 */ }
        };
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            watch();
            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split('\n');
            buffer = parts.pop();
            parts.forEach(eat);
        }
        // 流结束时最后一行可能没有换行符，别把它丢掉
        buffer += decoder.decode();
        if (buffer) eat(buffer);
        if (!acc) { fail(streamError ? `接口报错：${streamError.slice(0, 240)}` : '接口有回应，但没有返回解读内容。'); return; }
        // 已经写出一部分又报错：留着已写的，末尾注明中断
        if (streamError) { paint(acc + `\n\n（接口中途出错，解读没写完：${streamError.slice(0, 160)}）`); return acc; }
        paint(acc);
        return acc;
    } catch (err) {
        if (err && err.name === 'AbortError') {
            fail(`接口 ${AI_IDLE_TIMEOUT_MS / 1000} 秒没有回应，已停止等待。`);
            return;
        }
        fail('请求失败：' + (err && err.message ? err.message : String(err)) + '。可能是网络不通，或者被浏览器的跨域限制（CORS）拦下了。');
    } finally {
        clearTimeout(idle);
    }
}

function setAiField(key, value) {
    const settings = loadSettings();
    settings.ai = { ...settings.ai, [key]: value };
    return saveSettings(settings);
}

function setAiStatus(txt, cls) {
    const status = document.getElementById('aiStatus');
    if (status) { status.textContent = txt; status.className = 'bazi-status' + (cls ? ' ' + cls : ''); }
}

// 读表单 → 写入当前激活档案（不落盘、不提示）
function writeFormToActiveProfile(ai) {
    const get = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
    const p = ai.profiles[ai.activeProfile];
    if (!p) return;
    const nameEl = document.getElementById('aiProfileName');
    if (nameEl && nameEl.value.trim()) p.name = nameEl.value.trim();
    p.baseUrl = get('aiBaseUrl').trim();
    p.apiKey = get('aiApiKey').trim();
    p.model = get('aiModel').trim();
    p.prompt = get('aiPrompt') || DEFAULT_AI_PROMPT;
}

// 当前激活档案 → 回填表单
function loadActiveProfileToForm(ai) {
    const p = ai.profiles[ai.activeProfile] || {};
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('aiProfileName', p.name || '');
    setVal('aiBaseUrl', p.baseUrl || '');
    setVal('aiApiKey', p.apiKey || '');
    setVal('aiModel', p.model || '');
    setVal('aiPrompt', p.prompt || DEFAULT_AI_PROMPT);
    updateAiSaveState();
}

// 「保存配置」和生辰的保存按钮一样：表单和存着的一致时显示「✓ 配置已保存」，
// 改了没存就亮一个小点、写「保存改动」，免得关掉设置时改动悄悄丢了
function updateAiSaveState() {
    const btn = document.getElementById('saveAiBtn');
    if (!btn || !btn.classList) return;
    const ai = loadSettings().ai || {};
    const p = (ai.profiles && getActiveAiProfile(ai)) || {};
    const val = id => { const el = document.getElementById(id); return el ? String(el.value || '') : ''; };
    const name = val('aiProfileName').trim();
    const same = (!name || name === (p.name || '')) &&
        val('aiBaseUrl').trim() === (p.baseUrl || '') &&
        val('aiApiKey').trim() === (p.apiKey || '') &&
        val('aiModel').trim() === (p.model || '') &&
        (val('aiPrompt') || DEFAULT_AI_PROMPT) === (p.prompt || DEFAULT_AI_PROMPT);
    btn.classList.toggle('is-saved', same);
    btn.classList.toggle('is-dirty', !same);
    btn.textContent = same ? '配置已保存' : '保存改动';
}

// 重建下拉、计数、按钮可用态
function renderAiProfileSelect(ai) {
    const sel = document.getElementById('aiProfileSelect');
    if (sel) {
        sel.innerHTML = ai.profiles.map((p, i) =>
            `<option value="${i}">${escHtml(p.name || ('配置 ' + (i + 1)))}</option>`
        ).join('');
        sel.value = String(ai.activeProfile);
    }
    const countEl = document.getElementById('aiProfileCount');
    if (countEl) countEl.textContent = ai.profiles.length + '/' + AI_PROFILE_MAX;
    const newBtn = document.getElementById('aiProfileNew');
    if (newBtn) newBtn.disabled = ai.profiles.length >= AI_PROFILE_MAX;
    const delBtn = document.getElementById('aiProfileDelete');
    if (delBtn) delBtn.disabled = ai.profiles.length <= 1;
}

function saveAiConfig() {
    const settings = loadSettings();
    writeFormToActiveProfile(settings.ai);
    if (!saveSettings(settings)) {
        setAiStatus('保存失败：浏览器存储可能满了或被禁用。填的内容还在', 'error');
        return false;
    }
    renderAiProfileSelect(settings.ai);
    setAiStatus('已保存「' + (settings.ai.profiles[settings.ai.activeProfile].name) + '」', 'success');
    updateAiSaveState();
    // 结果页上「还没配置好」的说明等着这一下，配好了就换成解读按钮
    if (typeof Event === 'function' && document.dispatchEvent) document.dispatchEvent(new Event('ai-config-saved'));
    return true;
}

function switchAiProfile(index) {
    const settings = loadSettings();
    const ai = settings.ai;
    writeFormToActiveProfile(ai); // 切走前先把当前编辑留在原档案
    index = parseInt(index, 10);
    if (isNaN(index) || index < 0 || index >= ai.profiles.length) index = 0;
    ai.activeProfile = index;
    if (!saveSettings(settings)) {
        const sel = document.getElementById('aiProfileSelect');
        if (sel) sel.value = String(loadSettings().ai.activeProfile);
        setAiStatus('切换失败，刚才填的内容还在，再试一次', 'error');
        return;
    }
    loadActiveProfileToForm(ai);
    renderAiProfileSelect(ai);
    setAiStatus('已切换到「' + (ai.profiles[index].name) + '」', 'success');
}

function newAiProfile() {
    const settings = loadSettings();
    const ai = settings.ai;
    if (ai.profiles.length >= AI_PROFILE_MAX) { setAiStatus('最多保存 ' + AI_PROFILE_MAX + ' 套配置', 'error'); return; }
    writeFormToActiveProfile(ai); // 保住当前编辑
    const p = makeAiProfile('配置 ' + (ai.profiles.length + 1), {});
    ai.profiles.push(p);
    ai.activeProfile = ai.profiles.length - 1;
    if (!saveSettings(settings)) {
        setAiStatus('新建失败，刚才填的内容还在，再试一次', 'error');
        return;
    }
    loadActiveProfileToForm(ai);
    renderAiProfileSelect(ai);
    setAiStatus('已新建「' + p.name + '」，填好后点保存', 'success');
}

function deleteAiProfile() {
    const settings = loadSettings();
    const ai = settings.ai;
    if (ai.profiles.length <= 1) { setAiStatus('至少要留一套配置', 'error'); return; }
    const idx = ai.activeProfile;
    const removed = ai.profiles[idx];
    showConfirm('删除配置「' + (removed.name || ('配置 ' + (idx + 1))) + '」？它的接口地址、Key 和提示词会一起删掉。', '删除').then(ok => {
        if (!ok) return;
        const fresh = loadSettings();
        const fAi = fresh.ai;
        if (fAi.profiles.length <= 1) return;
        const rmIdx = Math.min(idx, fAi.profiles.length - 1);
        fAi.profiles.splice(rmIdx, 1);
        fAi.activeProfile = Math.max(0, rmIdx - 1);
        if (!saveSettings(fresh)) {
            setAiStatus('删除失败，配置还在，再试一次', 'error');
            return;
        }
        loadActiveProfileToForm(fAi);
        renderAiProfileSelect(fAi);
        setAiStatus('已删除', 'success');
    });
}

async function testAiConnection() {
    if (!saveAiConfig()) return;
    const ai = loadSettings().ai || {};
    const profile = getActiveAiProfile(ai);
    const status = document.getElementById('aiStatus');
    const setStatus = (txt, cls) => { if (status) { status.textContent = txt; status.className = 'bazi-status' + (cls ? ' ' + cls : ''); } };
    if (!profile.baseUrl || !profile.apiKey || !profile.model) { setStatus('先把接口地址、API Key 和模型名称填完整', 'error'); return; }
    setStatus('测试中…', '');
    try {
        const resp = await fetch(profile.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + profile.apiKey },
            body: JSON.stringify({ model: profile.model, stream: false, max_tokens: 8, messages: [{ role: 'user', content: '回复一个字：通' }] })
        });
        if (resp.ok) { setStatus('连接成功', 'success'); }
        else { let t = ''; try { t = (await resp.text()).slice(0, 160); } catch (e) {} setStatus(`连接失败（${resp.status}）：${t}`, 'error'); }
    } catch (e) {
        setStatus('连接失败：' + (e && e.message ? e.message : String(e)) + '。也可能是被浏览器的跨域限制（CORS）拦下了。', 'error');
    }
}

// 以前的默认提示词。档案里存的还是它（用户没改过）时，自动换成新的默认
const LEGACY_AI_PROMPTS = [`你是一位精通《周易》象数与义理的解卦师，既懂卦象推演，也善于把卦理落到问卦者的现实处境上。请依据下列卦象，为问卦者写一份诚恳、具体、能用得上的解读。

【所问之事】{question}
【起卦时间】{time}
【起卦方式】{method}
【本卦】{benGua}（{benTitle}）
【卦象】{symbol}
【变卦】{bianGua}
【变爻位置】{changePos}
【主断之爻】{changeYao}

解读要求：
1. 紧扣「所问之事」与本卦、变爻、之卦的关系来谈，不要写放之四海皆准的空话或万能算命套话。
2. 以本卦为当下情势、之卦为发展走向、主断之爻为关键转折，三者串起来讲清因果与流向。
3. 可明确点出形势的利弊倾向、宜与忌，不必含糊；但落点是启发与建议，而非铁口直断。
4. 若「所问之事」空泛或未具，则就近期整体运势与心境立论。

输出格式（务必遵守）：
- 用简体中文、纯文本分段，段首以方括号小标题标注，如【卦象总览】。
- 不要使用 Markdown 符号（如 #、*、**），它们会原样显示。
- 共五段，依次为：【卦象总览】【应问而断】【变爻玄机】【行止之议】【箴言】。
- 每段约 2 至 4 句，【箴言】一句收束；全文约 400 至 700 字，语气古雅而通俗，如对坐谈心。`, `你是熟悉《周易》的解卦人，懂卦象，也会把卦理落到问卦人的实际处境上。请根据下面这一卦，回答问卦人的问题。

【所问】{question}
【起卦时间】{time}
【起卦方式】{method}
【本卦】{benGua}（{benTitle}）
【卦象】{symbol}
【之卦】{bianGua}
【动爻】{changePos}
【主断】{changeYao}

要求：
1. 紧扣所问来谈本卦、动爻和之卦，不写放到哪个问题上都成立的空话。
2. 本卦看眼下的处境，之卦看事情往哪里走，主断是最要紧的那一句，把三者连起来讲清楚。
3. 利弊、宜忌可以直说，不必含糊；但给的是参考和建议，不是断言。
4. 没写问题时，就近况和心态来谈。

格式：
- 简体中文纯文本，不用 Markdown 符号（#、* 这类会原样显示）。
- 分五段，段首用方括号标题：【卦象】【所问】【动爻】【怎么做】【一句话】。
- 每段两到四句，【一句话】只写一句；全文四百到七百字。说人话，像当面聊，不要堆文言。`];

// {reading} 是整卦的信息块（所问、起卦、本卦、六爻、之卦、主断），缺的项整行不写，见 buildAiReadingBlock
const DEFAULT_AI_PROMPT = `你是熟悉《周易》的解卦人，懂卦象，也会把卦理落到问卦人的实际处境上。下面是我起的一卦，请照这一卦回答我的问题。

{reading}

请这样解：
1. 主断已经按规则定好，以它为核心，不要另换一句当重点。
2. 本卦说眼下的处境，之卦说事情往哪里走，把两卦和主断串起来，落到我问的这件事上；不说放到哪个问题上都成立的空话。
3. 没写问题时，就近况和心态来谈。

格式：
- 简体中文纯文本，不用 Markdown 符号（#、* 这类会原样显示）。
- 分五段，段首用方括号标题：【卦象】【所问】【动爻】【怎么做】【一句话】。
- 每段两到四句，【一句话】只写一句；全文四百到七百字。说人话，像当面聊，不要堆文言。`;

const DEFAULT_AI = {
    enabled: false,
    temperature: 0.8,
    autoRun: false,
    saveToHistory: true
};

// 一套配置最多保存数量
const AI_PROFILE_MAX = 5;
function makeAiProfile(name, src) {
    src = src || {};
    return {
        name: name || '新配置',
        baseUrl: src.baseUrl || '',
        apiKey: src.apiKey || '',
        model: src.model || '',
        prompt: src.prompt || DEFAULT_AI_PROMPT
    };
}

function getActiveAiProfile(ai) {
    return ai.profiles[ai.activeProfile] || ai.profiles[0];
}

// 迁移 + 校正：老的单套配置自动包成「配置 1」，此后只保留 profiles 数据源
function ensureAiProfiles(ai) {
    if (!Array.isArray(ai.profiles) || ai.profiles.length === 0) {
        ai.profiles = [ makeAiProfile('配置 1', ai) ];
        ai.activeProfile = 0;
    }
    if (ai.profiles.length > AI_PROFILE_MAX) ai.profiles = ai.profiles.slice(0, AI_PROFILE_MAX);
    ai.profiles.forEach(p => { if (!p.prompt || LEGACY_AI_PROMPTS.includes(p.prompt)) p.prompt = DEFAULT_AI_PROMPT; });
    if (typeof ai.activeProfile !== 'number' || ai.activeProfile < 0 || ai.activeProfile >= ai.profiles.length) {
        ai.activeProfile = 0;
    }
    delete ai.baseUrl;
    delete ai.apiKey;
    delete ai.model;
    delete ai.prompt;
    return ai;
}
