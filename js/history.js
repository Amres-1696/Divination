// history —— 牌册：localStorage 读写、列表渲染、回看、删除、清空
//
// 牌册存在两个地方：localStorage（本地，立刻可读写）和服务端 KV（按 Telegram user id，
// 换设备不丢）。合并规则和服务端一致——按 id 取并集，删除记墓碑，墓碑压过更早的记录。
// 不在 Telegram 里打开时，下面所有同步函数都是空操作，牌册只走 localStorage。

const TOMBS_KEY = 'divinationHistoryDeleted';

// 删除墓碑：{ id: 删除时刻 }。只存 id 和时间，不存内容——删掉的东西不该再留着。
function readTombstones() {
    try {
        const raw = localStorage.getItem(TOMBS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (e) {
        return {};
    }
}

function writeTombstones(tombs) {
    try { localStorage.setItem(TOMBS_KEY, JSON.stringify(tombs)); } catch (e) { /* 存不了就不存，最坏是删掉的记录从别的设备回来 */ }
}

// 给一条记录盖上「最后改动时刻」。服务端靠它判断两台设备谁的新。
function touch(item) {
    if (item) item.updatedAt = Date.now();
    return item;
}

// 历史
function makeHistoryId() {
    return 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function readHistorySafe() {
    try {
        const raw = localStorage.getItem('divinationHistory');
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        // 一次性迁移：给旧记录补 id。按记录内容确定性生成——即便迁移落库失败
        // （配额满/隐私模式），下次读取也会得到相同 id，删除/回看按 id 定位依然有效
        if (parsed.some(h => h && !h.id)) {
            parsed.forEach((h, i) => { if (h && !h.id) h.id = 'm' + i + '_' + simpleHash(JSON.stringify(h)); });
            try { localStorage.setItem('divinationHistory', JSON.stringify(parsed)); } catch (e) {}
        }
        return parsed;
    } catch (e) {
        return [];
    }
}

function saveToHistory(question, gua, fullBin, hexLines, change, readingContext = {}) {
    try {
        const history = readHistorySafe();
        const id = makeHistoryId();
        history.unshift(touch({
            id,
            question: question || '心中所念',
            gua: gua[0], symbol: gua[2], title: gua[1],
            binary: fullBin, hexagramLines: hexLines,
            changeBinary: change.changeBinary,
            hasChange: change.hasChange,
            changingYaos: change.changingYaos,
            date: readingContext.date || new Date().toLocaleString('zh-CN'),
            createdAt: readingContext.createdAt || null,
            method: readingContext.method || null
        }));
        localStorage.setItem('divinationHistory', JSON.stringify(history.slice(0, HISTORY_MAX)));
        // 新起的一卦要是之前被删过（同 id 不可能，这里只是防止迁移 id 撞车），把墓碑清掉
        forgetTombstone(id);
        syncHistory();
        return id;
    } catch (e) {
        // 牌册满 50 条会自动挤掉最旧的，走到这里是浏览器不让写存储（空间满了、隐私模式等）
        showToast('浏览器不允许保存，这一卦没能记进牌册', 'error');
        return null;
    }
}

function toggleHistory(force) {
    const panel = document.getElementById('historyPanel');
    const shouldOpen = typeof force === 'boolean' ? force : !panel.classList.contains('show');
    if (shouldOpen) { _archiveFilter = null; loadHistory({ reuse: true }); }
    setFloatingPanelState('historyPanel', 'historyOverlay', shouldOpen);
}

function updateHistoryCount(n) {
    const badge = document.getElementById('historyCount');
    if (badge) badge.textContent = n ? String(n) : '';
    const meta = document.getElementById('historyMeta');
    if (meta) meta.textContent = n ? `共 ${n} 卦` : '';
}

// 新的一卦收进牌册：挂签被往下一拽，签角的小印抬起来换成新的数，再重新盖下去
function stampHistoryCount(n) {
    const badge = document.getElementById('historyCount');
    const tag = document.getElementById('historyBtn');
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!badge || !tag || !badge.animate || reduce || badge.textContent === String(n)) { updateHistoryCount(n); return; }
    if (typeof tugTag === 'function') tugTag(tag, 12);
    badge.getAnimations().forEach(a => a.cancel());
    const stamp = () => {
        badge.getAnimations().forEach(a => a.cancel());
        updateHistoryCount(n);
        badge.animate([
            { transform: 'translateY(-10px) rotate(-22deg) scale(1.9)', opacity: 0 },
            { transform: 'rotate(-10deg) scale(.88)', opacity: 1, offset: .62 },
            { transform: 'rotate(-10deg) scale(1)', opacity: 1 }
        ], { duration: 460, easing: 'cubic-bezier(.3, 1.3, .5, 1)' });
    };
    if (!badge.textContent) { setTimeout(stamp, 160); return; }
    badge.animate([{ transform: 'rotate(-10deg)', opacity: 1 }, { transform: 'translateY(-10px) rotate(-22deg) scale(1.3)', opacity: 0 }],
        { duration: 220, delay: 120, easing: 'ease-in', fill: 'forwards' }).onfinish = stamp;
}

// ---------- 图册：左边是先天方图总览，右边是按日期分组的时间线 ----------
let _archiveFilter = null;     // 只看某一卦（邵雍序数），null 为全部
const VERDICT_CN = { ji: '吉', xiong: '凶', ping: '平' };

function historyValue(item) {
    return shaoValue(item.binary || '000000');
}
function historyTime(item) {
    const t = item.createdAt ? Date.parse(item.createdAt) : Date.parse(String(item.date || '').replace(/-/g, '/'));
    return isNaN(t) ? null : new Date(t);
}
function historyGroup(d, now) {
    if (!d) return '更早';
    const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86400000);
    if (diff <= 0) return '今天';
    if (diff === 1) return '昨天';
    if (diff < 7) return '这几天';
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return '这个月';
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月`;
    return `${d.getFullYear()}年`;
}
function pad2(n) { return String(n).padStart(2, '0'); }

// 方图下的说明：鼠标移开格子时也用它复原（要用 innerHTML，「方图」带着虚线解释）
function archiveCaption() {
    return `${term('方图', TIPS.fangtu)}里亮着的格子是抽到过的卦，抽到的次数越多，格子越亮。点一格，只看这一卦的记录。`;
}
function renderArchiveMap(history) {
    const map = document.getElementById('historyMap');
    if (!map) return;
    const counts = new Array(64).fill(0);
    const tally = { ji: 0, ping: 0, xiong: 0 };
    history.forEach(h => {
        const v = historyValue(h);
        counts[v]++;
        const g = h.binary ? lookupGua(h.binary) : null;
        tally[g ? getVerdict(g) : 'ping']++;
    });
    const max = Math.max(1, ...counts);
    const lit = counts.filter(c => c > 0).length;
    const top = counts.indexOf(max);
    const topGua = history.length ? guaOfShao(top) : null;
    const labels = TRIGRAM_BY_VALUE.map(n => `<span>${n}</span>`).join('');
    let cells = '';
    for (let v = 0; v < 64; v++) {
        const c = counts[v];
        const g = guaOfShao(v);
        cells += `<button type="button" class="am-cell${c ? ' lit' : ''}${_archiveFilter === v ? ' sel' : ''}" data-v="${v}" style="--w:${(c / max).toFixed(3)};--o:${(v >> 3) + (v & 7)}" ${c ? '' : 'tabindex="-1" disabled'} aria-label="${g ? g[0] : ''}${c ? `，${c} 次` : '，未抽到'}">${buildHexBars(linesFromShao(v))}${c > 1 ? `<em>${c}</em>` : ''}</button>`;
    }
    const filtered = _archiveFilter != null
        ? guaOfShao(_archiveFilter)
        : null;
    // 没有记录时左栏照样是那张方图，只是格子全暗；说明文字放在右栏，版式和有记录时一样
    map.innerHTML = !history.length ? `
<div class="am-frame am-frame-empty">
  <div class="am-cols" aria-hidden="true">${labels}</div>
  <div class="am-rows" aria-hidden="true">${labels}</div>
  <div class="am-grid" role="group" aria-label="先天方图：还没有抽到过的卦">${cells}</div>
</div>` : `
<div class="am-stats">
  <p class="am-big">起过 <b>${history.length}</b> 次卦，抽到过 <b>${lit}</b> 种卦</p>
  <div class="am-bar" aria-hidden="true"><i class="ji" style="flex:${tally.ji}"></i><i class="ping" style="flex:${tally.ping}"></i><i class="xiong" style="flex:${tally.xiong}"></i></div>
  <p class="am-legend"><span class="am-legend-k">${term('本卦吉凶', TIPS.sealArchive(history.length))}</span><span class="ji">吉 ${tally.ji}</span><span class="ping">平 ${tally.ping}</span><span class="xiong">凶 ${tally.xiong}</span>${topGua && max > 1 ? `<span class="am-top">抽到最多：${topGua[0]} ${max} 次</span>` : ''}</p>
</div>
<div class="am-frame">
  <div class="am-cols" aria-hidden="true">${labels}</div>
  <div class="am-rows" aria-hidden="true">${labels}</div>
  <div class="am-grid" role="group" aria-label="先天方图：点亮的是抽到过的卦">${cells}</div>
</div>
<p class="am-caption" id="amCaption">${filtered
        ? `只看 <b>${filtered[0]}</b> · ${counts[_archiveFilter]} 次 <button type="button" class="am-clear" id="amClear">显示全部</button>`
        : archiveCaption()}</p>`;

    map.querySelectorAll('.am-cell.lit').forEach(cell => {
        cell.addEventListener('click', () => {
            const v = Number(cell.dataset.v);
            _archiveFilter = _archiveFilter === v ? null : v;
            loadHistory({ quiet: true });
        });
        cell.addEventListener('mouseenter', () => {
            const g = guaOfShao(Number(cell.dataset.v));
            const cap = document.getElementById('amCaption');
            if (cap && _archiveFilter == null && g) cap.innerHTML = `<b>${g[0]}</b> · ${counts[Number(cell.dataset.v)]} 次 · ${guaOrdinal(g)}`;
        });
        cell.addEventListener('mouseleave', () => {
            const cap = document.getElementById('amCaption');
            if (cap && _archiveFilter == null) cap.innerHTML = archiveCaption();
        });
    });
    const clr = map.querySelector('#amClear');
    if (clr) clr.addEventListener('click', () => { _archiveFilter = null; loadHistory({ quiet: true }); });
}

function renderArchiveList(history) {
    const list = document.getElementById('historyList');
    if (history.length === 0) {
        list.innerHTML = `<div class="history-empty">
<p>还没有起过卦</p>
<p class="history-empty-hint">每起一卦，方图上就亮起一格，记录按日期列在这里，最多保留 ${HISTORY_MAX} 条。</p>
</div>`;
        return;
    }
    const shown = _archiveFilter != null ? history.filter(h => historyValue(h) === _archiveFilter) : history;
    const now = new Date();
    const groups = [];
    shown.forEach(item => {
        const d = historyTime(item);
        const label = historyGroup(d, now);
        let g = groups[groups.length - 1];
        if (!g || g.label !== label) { g = { label, items: [] }; groups.push(g); }
        g.items.push({ item, d });
    });
    let k = 0;
    list.innerHTML = groups.map(g => `
<section class="tl-group">
  <h4><span>${g.label}</span><em>${g.items.length}</em></h4>
  <ol>${g.items.map(({ item, d }) => {
        const guaEntry = item.binary ? lookupGua(item.binary) : null;
        const verdict = guaEntry ? getVerdict(guaEntry) : 'ping';
        const hexLines = (item.hexagramLines && item.hexagramLines.length === 6) ? item.hexagramLines : binToHexLines(item.binary || '000000');
        const zhi = item.hasChange && item.changeBinary ? lookupGua(item.changeBinary) : null;
        const time = d ? (g.label === '今天' || g.label === '昨天' ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${d.getMonth() + 1}/${d.getDate()}`) : '';
        const blank = !item.question || item.question === '心中所念';
        return `<li class="history-item tl-row" data-id="${item.id || ''}" data-v="${historyValue(item)}" tabindex="0" role="button" aria-label="回看：${escHtml(item.question)}" style="--k:${Math.min(k++, 14)}">
<span class="tl-time">${time}</span>
<span class="history-thumb">${buildHexBars(hexLines, item.changingYaos || [])}</span>
<span class="tl-main">
  <span class="history-q${blank ? ' blank' : ''}">${blank ? '没写问题' : escHtml(item.question)}</span>
  <span class="history-gua"><b>${item.gua || ''}</b><span class="history-verdict v-${verdict}" aria-label="本卦${VERDICT_CN[verdict]}">${VERDICT_CN[verdict]}</span>${zhi ? `<span class="history-change">→ ${zhi[0]}</span>` : ''}</span>
</span>
<button class="history-del" data-id="${item.id || ''}" aria-label="删除这条记录"></button>
</li>`;
    }).join('')}</ol>
</section>`).join('');

    const open = (el) => {
        const thumb = el.querySelector('.history-thumb');
        const rect = thumb && thumb.getBoundingClientRect ? thumb.getBoundingClientRect() : null;
        loadHistoryItem(el.dataset.id, rect);
    };
    const mapCell = v => document.querySelector(`.am-cell[data-v="${v}"]`);
    list.querySelectorAll('.history-item').forEach(el => {
        el.addEventListener('click', (e) => {
            if (e.target.closest('.history-del')) return;
            open(el);
        });
        el.addEventListener('keydown', (e) => {
            if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
            e.preventDefault();
            open(el);
        });
        // 指到哪一条，方图上对应的格子就亮出来
        el.addEventListener('mouseenter', () => { const c = mapCell(el.dataset.v); if (c) c.classList.add('hover'); });
        el.addEventListener('mouseleave', () => { const c = mapCell(el.dataset.v); if (c) c.classList.remove('hover'); });
    });
    // 删除要点两下：第一下整行染上淡朱、× 换成带框的「删除」，再点才删；移开、点别处或 3 秒不动就复原。
    // 手机上 × 常显、又挨着整行的点按区，一点就删太容易误删。删掉之后底栏还能撤销
    const disarm = btn => {
        clearTimeout(btn._t);
        if (!btn.classList.contains('arm')) return;
        btn.classList.remove('arm');
        btn.textContent = '';
        btn.setAttribute('aria-label', '删除这条记录');
        const row = btn.closest('.history-item');
        if (row) row.classList.remove('arming');
    };
    list.querySelectorAll('.history-del').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!btn.classList.contains('arm')) {
                list.querySelectorAll('.history-del.arm').forEach(disarm);
                btn.classList.add('arm');
                btn.textContent = '删除';
                const row = btn.closest('.history-item');
                if (row) row.classList.add('arming');
                btn.setAttribute('aria-label', '再点一次，删除这条记录');
                btn._t = setTimeout(() => disarm(btn), 3000);
                return;
            }
            disarm(btn);
            deleteHistoryItem(btn.dataset.id);
        });
        btn.addEventListener('blur', () => disarm(btn));
        const row = btn.closest('.history-item');
        if (row) row.addEventListener('mouseleave', () => disarm(btn));
    });
}

// 上一次画牌册时的记录、筛选和日期；打开牌册时都没变就不重画（重画要把方图和时间线整个重排一遍，
// 卦往方图里飞的动画得等它排完才能起步）
let _archiveSig = '';
function loadHistory(opts) {
    opts = opts || {};
    const history = readHistorySafe();
    if (_archiveFilter != null && !history.some(h => historyValue(h) === _archiveFilter)) _archiveFilter = null;
    updateHistoryCount(history.length);
    const clearBtn = document.getElementById('clearHistoryBtn');
    if (clearBtn) clearBtn.disabled = !history.length;
    const panel = document.getElementById('historyPanel');
    if (panel && panel.classList) panel.classList.toggle('quiet', !!opts.quiet);
    let raw = '';
    try { raw = localStorage.getItem('divinationHistory') || ''; } catch (e) {}
    const sig = `${_archiveFilter}|${new Date().toDateString()}|${raw}`;
    if (opts.reuse && sig === _archiveSig && document.getElementById('historyMap')?.childElementCount) return;
    _archiveSig = sig;
    renderArchiveMap(history);
    renderArchiveList(history);
}

function loadHistoryItem(id, fromRect) {
    // 起卦途中不能切去别的结果：仪式那一页会被换掉，起卦流程就停在半路了
    if (_divineRunning) {
        showToast('卦还没起完，等它起完，或者点「跳过」，再来翻牌册');
        return;
    }
    const history = readHistorySafe();
    const item = history.find(h => h.id === id);
    if (!item) return;
    const gua = item.binary ? lookupGua(item.binary) : (GUA.find(g => g[2] === item.symbol) || GUA[0]);
    if (!gua) return;
    const change = {
        hasChange: item.hasChange,
        changeBinary: item.changeBinary,
        changingYaos: item.changingYaos || [],
        changeGua: item.changeBinary ? lookupGua(item.changeBinary) : null
    };
    const readingContext = {
        historyId: item.id,
        date: item.date,
        createdAt: item.createdAt,
        method: item.method
    };
    const bin = item.binary || guaBinary(gua);
    // 从牌册缩略图的位置飞到结果页
    const source = fromRect ? { cosmosValue: shaoValue(bin), fromRect } : null;
    // 打开某一卦：牌册关闭时卦不飞回圆图，收回牌册挂签，这一卦自己飞向结果页
    const panel = document.getElementById('historyPanel');
    if (panel) panel._toItem = true;
    toggleHistory(false);
    if (panel) panel._toItem = false;   // 没走过渡（如减少动态效果）时也不留到下一次关闭
    if (item.hexagramLines && item.hexagramLines.length === 6) {
        renderResult(gua, item.hexagramLines, change, item.question, bin, source, item.aiReading, readingContext);
    } else {
        renderResult(gua, binToHexLines(bin), change, item.question, bin, source, item.aiReading, readingContext);
    }
}

// 方图格子熄灭 / 暗一档：像灯芯最后亮一下，再落到新的亮度（没记录了就暗回淡格子）
function douseCell(hx, to, delay) {
    return hx.animate([
        { opacity: getComputedStyle(hx).opacity, transform: 'none' },
        { opacity: 1, transform: 'scale(1.18)', offset: .28 },
        { opacity: to, transform: to < .1 ? 'scale(.9)' : 'none' }
    ], { duration: 560, delay: delay || 0, easing: 'ease-out', fill: 'forwards' });
}

function deleteHistoryItem(id) {
    const el = document.querySelector('.history-item[data-id="' + id + '"]');
    if (el && el.classList.contains('deleting')) return;

    // 先同步落库，再做纯视觉退场：动画期间再删其它条目也不会索引错位
    const history = readHistorySafe();
    const idx = history.findIndex(h => h.id === id);
    if (idx !== -1) {
        const removed = history.splice(idx, 1)[0];
        try { localStorage.setItem('divinationHistory', JSON.stringify(history)); } catch (e) {}
        rememberTombstone(id);
        syncHistory();
        offerUndoDelete(removed, idx);
    }
    if (!el) { loadHistory(); return; }

    el.classList.add('deleting');
    updateHistoryCount(history.length);
    // 方图上这一卦的格子跟着暗一档，删到一条不剩就熄灭；格角的次数一起改
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const v = Number(el.dataset.v);
    const cell = document.querySelector(`.am-cell[data-v="${v}"]`);
    const hx = cell && cell.querySelector('.hx');
    let cellAnim = null;
    if (hx && hx.animate && !reduce) {
        const counts = new Array(64).fill(0);
        history.forEach(h => counts[historyValue(h)]++);
        const left = counts[v], max = Math.max(1, ...counts);
        cellAnim = douseCell(hx, left ? .38 + left / max * .62 : .09);
        const em = cell.querySelector('em');
        if (em) { if (left > 1) em.textContent = String(left); else em.remove(); }
    }
    let pending = cellAnim ? 2 : 1;
    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        el.remove();
        loadHistory({ quiet: true });
    };
    const done = () => { if (--pending <= 0) finish(); };
    if (cellAnim) cellAnim.onfinish = done;
    // 只认 .history-item 自身的过渡结束：子元素/伪元素（删除按钮、装饰条）的
    // transitionend 会冒泡上来提前触发收尾，截断退场动画
    const onEnd = (e) => {
        if (e.target !== el) return;
        el.removeEventListener('animationend', onEnd);
        done();
    };
    el.addEventListener('animationend', onEnd);
    // 兜底：transitionend 未触发（如系统开启减少动态效果）时也能收尾
    setTimeout(() => { if (el.isConnected) finish(); }, 900);
}

// 删掉一条之后，牌册底栏右边留一句「已删除 · 撤销」，6 秒内点撤销就放回原来的位置
function offerUndoDelete(item, idx) {
    const foot = document.querySelector('#historyPanel .panel-foot');
    if (!foot) return;
    let note = foot.querySelector('.undo-note');
    if (!note) {
        note = document.createElement('span');
        note.className = 'undo-note';
        note.setAttribute('role', 'status');
        foot.appendChild(note);
    }
    const q = item.question && item.question !== '心中所念' ? `「${item.question.length > 8 ? item.question.slice(0, 8) + '…' : item.question}」` : '一条记录';
    note.innerHTML = `已删除${escHtml(q)}<button type="button" class="undo-btn">撤销</button>`;
    note.classList.add('on');
    clearTimeout(offerUndoDelete._t);
    const hide = () => { note.classList.remove('on'); };
    offerUndoDelete._t = setTimeout(hide, 6000);
    note.querySelector('.undo-btn').addEventListener('click', () => {
        clearTimeout(offerUndoDelete._t);
        hide();
        const history = readHistorySafe();
        if (history.some(h => h.id === item.id)) return;
        // 撤销删除：updatedAt 刷到现在，比墓碑新，服务端那边这条就又活过来了
        history.splice(Math.min(idx, history.length), 0, touch(item));
        try { localStorage.setItem('divinationHistory', JSON.stringify(history.slice(0, HISTORY_MAX))); } catch (e) { return; }
        forgetTombstone(item.id);
        syncHistory();
        updateHistoryCount(history.length);
        loadHistory({ quiet: true });
    });
}

async function clearHistory() {
    const yes = await showConfirm('所有记录都会删除，方图全部熄灭，删了就找不回来。要清空牌册吗？', '清空');
    if (yes) {
        // 清空也要记墓碑：只删本地的话，下次同步服务端会把全部记录再送回来
        readHistorySafe().forEach(h => { if (h && h.id) rememberTombstone(h.id); });
        try { localStorage.removeItem('divinationHistory'); } catch (e) {}
        syncHistory();
        _archiveFilter = null;
        // 方图从右下到左上逐格熄灭（和打开牌册时点亮的次序相反），时间线和统计同时收起，熄完再换成空牌册
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const cells = Array.from(document.querySelectorAll('#historyMap .am-cell.lit'));
        if (!reduce && cells.length && cells[0].animate) {
            const panel = document.getElementById('historyPanel');
            if (panel) panel.classList.add('dousing');
            let longest = 0;
            cells.forEach(cell => {
                const hx = cell.querySelector('.hx');
                const em = cell.querySelector('em');
                if (em) em.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' });
                if (!hx) return;
                const delay = (14 - Number(cell.style.getPropertyValue('--o') || 0)) * 45;
                longest = Math.max(longest, delay + 560);
                douseCell(hx, .09, delay);
            });
            const fold = [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px)' }];
            document.querySelectorAll('#historyList .tl-group, #historyMap .am-stats, #historyMap .am-caption').forEach((g, i) =>
                g.animate(fold, { duration: 320, delay: i * 50, easing: 'ease-in', fill: 'forwards' }));
            await sleep(longest + 80);
            if (panel) panel.classList.remove('dousing');
        }
        loadHistory();
    }
}

// ---------- 跨设备同步 ----------
// 牌册里唯一「花了钱」的东西是 AI 解读，丢了没法补。所以同步只做加法：
// 两边的记录取并集，删除靠墓碑传播。普通浏览器里 TG.isMiniApp 为假，下面全是空操作。

function rememberTombstone(id) {
    if (!id) return;
    const tombs = readTombstones();
    tombs[id] = Date.now();
    // 只留最近的：墓碑是防复活的，不是历史记录，留太多会把键撑大
    const ids = Object.keys(tombs);
    if (ids.length > 200) {
        ids.sort((a, b) => tombs[a] - tombs[b]).slice(0, ids.length - 200).forEach(k => delete tombs[k]);
    }
    writeTombstones(tombs);
}

function forgetTombstone(id) {
    if (!id) return;
    const tombs = readTombstones();
    if (!(id in tombs)) return;
    delete tombs[id];
    writeTombstones(tombs);
}

const canSync = () => typeof TG !== 'undefined' && TG.isMiniApp && typeof TG.put === 'function';

// 服务端返回的合并结果落地：覆盖本地牌册和墓碑，再重画
function applyRemote(items, deleted) {
    try {
        localStorage.setItem('divinationHistory', JSON.stringify(items.slice(0, HISTORY_MAX)));
    } catch (e) {
        return false;   // 存不下就保持原样，下次再同步
    }
    if (deleted && typeof deleted === 'object') writeTombstones(deleted);
    loadHistory({ quiet: true });
    return true;
}

let _syncRunning = false;
let _syncAgain = false;

async function syncHistory() {
    if (!canSync()) return;
    // 一次只跑一个请求；期间又有改动就记下来，跑完再补一次。
    // 不排队的话，连续起卦会并发 PUT，互相用旧的本地状态覆盖对方的结果。
    if (_syncRunning) { _syncAgain = true; return; }
    _syncRunning = true;
    try {
        do {
            _syncAgain = false;
            const res = await TG.put('/api/saved', {
                items: readHistorySafe().slice(0, HISTORY_MAX),
                deleted: readTombstones()
            });
            if (!res.ok) break;
            const data = await res.json();
            if (!data || !Array.isArray(data.items)) break;
            // 期间本地又改了的话，服务端返回的是旧快照，别拿它盖掉刚起的卦
            if (!_syncAgain) applyRemote(data.items, data.deleted);
        } while (_syncAgain);
    } catch (e) {
        // 同步失败不影响本地牌册：下次起卦、删记录或重新打开页面时会再试
    } finally {
        _syncRunning = false;
    }
}

// 进页面时先拉一次：换设备、重装、清过浏览器数据的人，靠这一步把牌册找回来
async function pullHistory() {
    if (!canSync()) return;
    try {
        const res = await TG.get('/api/saved');
        if (!res.ok) return;
        const data = await res.json();
        if (!data || !Array.isArray(data.items) || !data.items.length) return;
        // 拉回来的记录本地没有才写：本地已有的以本地为准（本地有更新的解读）
        const local = readHistorySafe();
        const have = new Set(local.map(h => h && h.id));
        const tombs = readTombstones();
        const fresh = data.items.filter(h => h && h.id && !have.has(h.id) && !tombs[h.id]);
        if (!fresh.length) return;
        const merged = [...local, ...fresh].slice(0, HISTORY_MAX);
        try { localStorage.setItem('divinationHistory', JSON.stringify(merged)); } catch (e) { return; }
        loadHistory({ quiet: true });
    } catch (e) {
        // 拉不到就先用本地的，不影响使用
    }
}
