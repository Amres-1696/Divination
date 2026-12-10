// daily —— 每日一卦与箴言（按用户种子+日期或生辰推定）、卦象详解弹层

// 每日一卦
let _volatileUid = null;
function getUserSeed() {
    try {
        let uid = localStorage.getItem('tianyan_uid');
        if (!uid) {
            uid = Math.random().toString(36).substring(2) + Date.now().toString(36);
            localStorage.setItem('tianyan_uid', uid);
        }
        return uid;
    } catch (e) {
        // 存储不可用（隐私模式等）：本次打开页面内保持同一个种子，卦和箴言不会每次重算都变
        if (!_volatileUid) _volatileUid = Math.random().toString(36).substring(2) + Date.now().toString(36);
        return _volatileUid;
    }
}

// 整数打散（murmur3 收尾步骤）：相邻的输入得到互不相近的输出，返回非负 32 位整数
function mixInt(n) {
    let x = n | 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return (x ^ (x >>> 16)) >>> 0;
}

function getDailyGua(d = new Date()) {
    const dateStr = d.getFullYear() + '-' + (d.getMonth()+1) + '-' + d.getDate();
    const settings = loadSettings();

    if (settings.bazi) {
        const nowLunar = solarToLunar(d.getFullYear(), d.getMonth() + 1, d.getDate());
        // 今日之数：把农历年月日（含闰月）打散成一个整数，再拆成两份分别融入上下卦。
        // 以前是把「日」直接加进上卦、「日+月」加进下卦，日子每过一天上下卦同进一位，
        // 一个农历月里只会在 8 个卦之间循环；拆成两份互不相关的数后，六十四卦都能轮到。
        // 写法与生辰起卦融入「所问之事」一致（取质数模 97 / 89）。
        const dayKey = nowLunar
            ? nowLunar.year * 10000 + nowLunar.month * 100 + nowLunar.day + (nowLunar.isLeap ? 5000000 : 0)
            : d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
        const dNum = mixInt(dayKey);
        const base = birthNumbers(settings.bazi);
        const upperBin = trigramOfNumber(base.upper + (dNum % 97));
        const lowerBin = trigramOfNumber(base.lower + (Math.floor(dNum / 97) % 89));
        return lookupGua(upperBin + lowerBin);
    }

    const uid = getUserSeed();
    const combined = dateStr + ':' + uid;
    let seed = 0;
    for (let i = 0; i < combined.length; i++) seed = ((seed << 5) - seed + combined.charCodeAt(i)) | 0;
    return GUA[Math.abs(seed) % 64];
}

// 每日箴言就是当天那一卦的大象（「象曰」），和卦对得上，不再另外随机挑一句
function getDailyMotto(d = new Date()) {
    return DA_XIANG[getDailyGua(d)[0]] || '';
}

let _dailyDateKey = '';
function dailyDateKey(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

function refreshDailyGuaIfNeeded() {
    const now = new Date();
    if (_dailyDateKey !== dailyDateKey(now)) renderDailyGua(now);
}

function renderDailyGua(now = new Date()) {
    const el = document.getElementById('dailyGua');
    if (!el) return;
    const gua = getDailyGua(now);
    const motto = DA_XIANG[gua[0]] || '';
    // 卦画居中，左边「今日一卦」和卦名，右边箴言；下面一行是黄历上的日干支和冲煞，赶上本命年再添一句
    el.innerHTML = `
<span class="daily-side left"><span class="daily-eyebrow">今日一卦</span><span class="daily-name">${gua[0]}</span></span>
<span class="daily-symbol" aria-hidden="true">${buildYaoArtSvg(binToHexLines(guaBinary(gua)), [])}</span>
<span class="daily-side right"><span class="daily-motto">${motto}</span></span>
${dailyAlmanacHtml(now)}`;
    _dailyDateKey = dailyDateKey(now);
    // 详情与可见卡片共用快照，避免跨日/设置变化时点击到另一卦。
    el.onclick = e => {
        if (e && e.target && e.target.closest && e.target.closest('.term')) return;
        showGuaDetail(gua, now);
    };
}

// 黄历一行：今天是什么日（干支），冲哪个生肖（地支相差六位相冲：子午、丑未、寅申、卯酉、辰戌、巳亥）
function dailyAlmanacHtml(now) {
    const gz = dayGanZhiIndex(now), chong = (gz % 12 + 6) % 12;
    const ico = zhi => { const s = zodiacSvg(zhi); return s ? `<i class="da-zod" aria-hidden="true">${s}</i>` : ''; };
    let html = `<span class="daily-almanac"><span>${ganZhiDay(now)}日</span><i class="da-sep">·</i><span>${ico(chong)}${term('冲' + YEAR_ZODIAC[chong], `黄历以十二地支记日，相差六位为相冲。今天是「${DI_ZHI[gz % 12]}」日，与「${DI_ZHI[chong]}」（属${YEAR_ZODIAC[chong]}）相冲。`)}</span>`;
    const ben = benmingZhi(now);
    if (ben >= 0) html += `<i class="da-sep">·</i><span class="da-ben">${ico(ben)}今年是你的本命年</span>`;
    return html + '</span>';
}

// 填了生辰、今年（农历）和出生那年同一个地支，返回这个地支序号（0 = 子）；不是本命年返回 -1。
// 出生当年不算；23 点后出生按次日算，和起卦一致
function benmingZhi(now) {
    const b = loadSettings().bazi;
    if (!b || !b.year || !b.month || !b.day) return -1;
    const birth = new Date(b.year, b.month - 1, b.day + (Number(b.hour) === 12 ? 1 : 0));
    const bl = solarToLunar(birth.getFullYear(), birth.getMonth() + 1, birth.getDate());
    const nl = solarToLunar(now.getFullYear(), now.getMonth() + 1, now.getDate());
    if (!bl || !nl || nl.year <= bl.year || (nl.year - bl.year) % 12) return -1;
    return lunarYearBranch(nl.year) - 1;
}

// 卦象详解 
function showGuaDetail(gua, when) {
    const old = document.querySelector('.detail-overlay');
    const opener = (old && old._opener) || document.activeElement;
    if (old) {
        old._replaced = true;
        if (old._flyer) {
            old._flyer.remove();
            old._flyer = null;
        }
        const oldSrc = document.querySelector('#dailyGua .daily-symbol') || document.querySelector('#dailyGua .dg-glyph');
        if (oldSrc) oldSrc.style.visibility = '';
        old.remove();
        if (typeof syncDialogLock === 'function') syncDialogLock();
    }

    const d = when || new Date();
    const bin = guaBinary(gua);
    const v = shaoValue(bin);
    const lines = binToHexLines(bin);
    const verdict = getVerdict(gua);
    const verdictText = { ji: '吉', xiong: '凶', ping: '平' }[verdict];

    // 爻辞直接标注在卦画每一爻的右边，自上而下
    const yaos = gua[3].split('|');
    const callouts = [];
    for (let i = 5; i >= 0; i--) {
        const y = yaos[i] || '';
        const cut = y.indexOf('：');
        const pos = cut > 0 ? y.substring(0, cut) : yaoLabel(lines[i], i);
        const txt = cut > 0 ? y.substring(cut + 1) : y;
        callouts.push(`<li style="--r:${5 - i}"><span class="gs-pos">${pos}</span><span class="gs-text">${txt}</span></li>`);
    }

    const analysis = gua[4].split('。').filter(s => s.trim()).map(s =>
        `<p>${s.trim()}。</p>`
    ).join('');

    const overlay = document.createElement('div');
    overlay.className = 'detail-overlay';
    overlay._opener = opener;
    overlay.innerHTML = `
<div class="detail-box gua-sheet" role="dialog" aria-modal="true" aria-labelledby="detailTitle">
    <button class="detail-close btn-close" id="detailCloseBtn" aria-label="关闭"></button>
    <header class="gs-head">
        <p class="gs-eyebrow">今日一卦　${d.getMonth() + 1}月${d.getDate()}日</p>
        <div class="gs-name-row"><h2 id="detailTitle">${gua[0]}</h2><span class="seal-wrap aside"><span class="verdict-seal ${verdict}" aria-label="吉凶：${verdictText}"><span>${verdictText}</span></span><span class="seal-note">${term('大致吉凶', TIPS.sealDaily)}</span></span></div>
        <p class="gs-sub">${gua[1]}</p>
        ${DA_XIANG[gua[0]] ? `<p class="gs-xiang"><span>${term('象曰', TIPS.xiang)}</span>${DA_XIANG[gua[0]]}</p>` : ''}
    </header>
    <figure class="gs-figure">
        <div class="gs-glyph">${buildHexBars(lines)}</div>
        <ol class="gs-yao" aria-label="爻辞">${callouts.join('')}</ol>
    </figure>
    <div class="detail-section"><h3>卦象</h3><div class="detail-analysis">${analysis}</div></div>
    <dl class="title-block gs-tb">
        ${titleBlockCells(gua, v)}
    </dl>
</div>`;
    overlay.addEventListener('click', e => { if (e.target === overlay) closeGuaDetail(overlay); });
    overlay.addEventListener('keydown', e => {
        if (e.key !== 'Tab') return;
        const box = overlay.querySelector('.detail-box');
        if (!box || !box.querySelectorAll) return;
        const focusables = Array.from(box.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(el => !el.hidden && (el.offsetParent !== null || (el.getClientRects && el.getClientRects().length)));
        if (!focusables.length) {
            e.preventDefault();
            return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const inside = box.contains ? box.contains(document.activeElement) : true;
        if (e.shiftKey) {
            if (document.activeElement === first || !inside) {
                e.preventDefault();
                last.focus({ preventScroll: true });
            }
        } else {
            if (document.activeElement === last || !inside) {
                e.preventDefault();
                first.focus({ preventScroll: true });
            }
        }
    });
    document.body.appendChild(overlay);
    overlay.querySelector('#detailCloseBtn').addEventListener('click', () => closeGuaDetail(overlay));
    requestAnimationFrame(() => {
        if (overlay._closing || overlay._replaced) return;
        overlay.classList.add('show');
        if (typeof syncDialogLock === 'function') syncDialogLock();
    });
    guaSheetFlight(overlay, true);
    const closeBtn = overlay.querySelector('#detailCloseBtn');
    if (closeBtn && closeBtn.focus) closeBtn.focus({ preventScroll: true });
}

function closeGuaDetail(overlay) {
    overlay = overlay || document.querySelector('.detail-overlay');
    if (!overlay || overlay._closing) return;
    overlay._closing = true;
    // 卦画飞回首页要 0.52 秒；它在遮罩外面单独一层，遮罩可以先淡出
    const flying = guaSheetFlight(overlay, false);
    const fadeAt = flying ? 200 : 0;
    setTimeout(() => {
        if (overlay._replaced) return;
        overlay.classList.remove('show');
        if (typeof syncDialogLock === 'function') syncDialogLock();
        const opener = overlay._opener;
        if (opener && opener.focus && (!document.contains || document.contains(opener))) {
            opener.focus({ preventScroll: true });
        }
    }, fadeAt);
    setTimeout(() => {
        if (overlay._replaced) return;
        overlay.remove();
        if (typeof syncDialogLock === 'function') syncDialogLock();
    }, fadeAt + 340);
}

// 首页那枚小卦画飞起、放大，落到详情页卦画的位置变成大卦画；详情页同时从模糊中清晰浮现。
// 关闭时大卦画飞回首页原位，详情页淡去（不用模糊：整框模糊在手机上太吃显卡）。飞行的是一份克隆，真卦画在落地前先藏起来
function guaSheetFlight(overlay, open) {
    if (overlay._flyer) {
        overlay._flyer.remove();
        overlay._flyer = null;
    }
    const sheet = overlay.querySelector('.gua-sheet');
    const glyph = sheet && sheet.querySelector('.gs-glyph');
    const src = document.querySelector('#dailyGua .daily-symbol');
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!glyph || !src || typeof sheet.animate !== 'function' || reduce) {
        if (glyph) glyph.style.visibility = '';
        if (src) src.style.visibility = '';
        return false;
    }
    const s = src.getBoundingClientRect();
    if (!s.width) {
        glyph.style.visibility = '';
        src.style.visibility = '';
        return false;
    }
    sheet.getAnimations().forEach(a => a.cancel());
    // 详情框自带的上移缩放入场（CSS 过渡）会让落点偏下约 18px，卦画落地后整框再往上滑一下。
    // 连过渡一起关掉、立即生效后再量落点，入场交给这里的动画接管
    sheet.style.transition = 'none';
    sheet.style.transform = 'none';
    sheet.offsetWidth;
    overlay.classList.add('gs-flown');
    const g = glyph.getBoundingClientRect();
    if (!g.width) {
        glyph.style.visibility = '';
        src.style.visibility = '';
        return false;
    }
    const flyer = document.createElement('div');
    flyer.className = 'gs-glyph gs-flyer';
    flyer.innerHTML = glyph.innerHTML;
    flyer.style.cssText = `left:${g.left}px;top:${g.top}px;width:${g.width}px;height:${g.height}px;`;
    document.body.appendChild(flyer);
    overlay._flyer = flyer;
    const dx = s.left - g.left, dy = s.top - g.top, k = s.width / g.width;
    const atSrc = `translate(${dx}px, ${dy}px) scale(${k.toFixed(3)})`;
    // 走一段向上拱起的弧线，而不是直线
    const mid = `translate(${dx * .45}px, ${dy * .45 - 46}px) scale(${((1 + k) / 2 + .12).toFixed(3)})`;
    glyph.style.visibility = 'hidden';
    src.style.visibility = 'hidden';
    const land = () => {
        glyph.style.visibility = '';
        src.style.visibility = '';
        flyer.remove();
        if (overlay._flyer === flyer) overlay._flyer = null;
    };
    if (open) {
        flyer.animate([{ transform: atSrc }, { transform: mid, offset: .5 }, { transform: 'none' }],
            { duration: 760, easing: 'cubic-bezier(.45, 0, .2, 1)' }).onfinish = land;
        sheet.animate([
            { opacity: 0, transform: 'translateY(18px)' },
            { opacity: 1, transform: 'none' }
        ], { duration: 620, delay: 160, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'backwards' });
    } else {
        flyer.animate([{ transform: 'none' }, { transform: mid, offset: .5 }, { transform: atSrc }],
            { duration: 520, easing: 'cubic-bezier(.5, 0, .25, 1)', fill: 'forwards' }).onfinish = land;
        sheet.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(8px)' }],
            { duration: 260, easing: 'ease-in', fill: 'forwards' });
    }
    return true;
}
