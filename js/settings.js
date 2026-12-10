// settings —— 设置读写、八字保存、设置面板 UI 回填与开合

// 设置

const DEFAULT_SETTINGS = {
    method: 'coin',
    ritual: 'full',       // 铜钱起卦的过程：full 完整 / quick 快掷 / none 直出
    ritualBazi: 'full',   // 生辰起卦的过程：full 完整 / quick 加快 / none 直出（和上一项各管各的）
    showDaily: true,
    coinSound: true,      // 掷铜钱时放落地的声音
    bazi: null,
    ai: DEFAULT_AI
};

let _settingsCacheRaw = undefined;
let _settingsCacheVal = null;

function cloneSettings(s) {
    return {
        ...s,
        bazi: s.bazi ? { ...s.bazi } : null,
        ai: {
            ...s.ai,
            profiles: Array.isArray(s.ai && s.ai.profiles)
                ? s.ai.profiles.map(p => ({ ...p }))
                : []
        }
    };
}

function loadSettings() {
    try {
        const raw = localStorage.getItem('tianyan_settings');
        if (raw) {
            if (raw === _settingsCacheRaw && _settingsCacheVal) {
                return cloneSettings(_settingsCacheVal);
            }
            const parsed = JSON.parse(raw);
            const merged = { ...DEFAULT_SETTINGS, ...parsed };
            if (!METHODS[merged.method]) merged.method = 'coin';
            // ai 子对象深合并：老配置缺字段时用默认补齐，避免 undefined
            merged.ai = { ...DEFAULT_AI, ...(parsed.ai || {}) };
            ensureAiProfiles(merged.ai);
            _settingsCacheRaw = raw;
            _settingsCacheVal = merged;
            return cloneSettings(merged);
        }
    } catch(e) {}
    _settingsCacheRaw = undefined;
    _settingsCacheVal = null;
    return { ...DEFAULT_SETTINGS, ai: ensureAiProfiles({ ...DEFAULT_AI }) };
}

function saveSettings(settings) {
    try {
        localStorage.setItem('tianyan_settings', JSON.stringify(settings));
        return true;
    } catch (e) {
        showToast('设置没能保存：浏览器存储可能满了或被禁用', 'error');
        return false;
    }
}

function saveSetting(key, value) {
    const settings = loadSettings();
    settings[key] = value;
    if (!saveSettings(settings)) return false;
    applySettings(settings);
    return true;
}

function saveBazi() {
    const yearStr = String(document.getElementById('baziYear').value || '').trim();
    const monthStr = String(document.getElementById('baziMonth').value || '').trim();
    const dayStr = String(document.getElementById('baziDay').value || '').trim();
    const hourStr = String(document.getElementById('baziHour').value || '').trim();
    const status = document.getElementById('baziStatus');

    if (!yearStr || !monthStr || !dayStr || hourStr === '') {
        status.textContent = '年、月、日和时辰都要填';
        status.className = 'bazi-status error';
        return;
    }
    if (!/^\d+$/.test(yearStr)) {
        status.textContent = '年份要填 1900 到 2100 之间的整数';
        status.className = 'bazi-status error';
        return;
    }
    const year = parseInt(yearStr, 10);
    if (year < 1900 || year > 2100) {
        status.textContent = '年份要在 1900 到 2100 之间';
        status.className = 'bazi-status error';
        return;
    }
    const month = /^\d+$/.test(monthStr) ? parseInt(monthStr, 10) : NaN;
    if (!(month >= 1 && month <= 12)) {
        status.textContent = '月份要在 1 到 12 之间';
        status.className = 'bazi-status error';
        return;
    }
    if (!/^\d+$/.test(dayStr)) {
        status.textContent = '日期要填整数';
        status.className = 'bazi-status error';
        return;
    }
    const day = parseInt(dayStr, 10);
    const maxDay = new Date(year, month, 0).getDate();
    if (day < 1 || day > maxDay) {
        status.textContent = `${month}月只有${maxDay}天`;
        status.className = 'bazi-status error';
        return;
    }
    const hour = /^\d+$/.test(hourStr) ? parseInt(hourStr, 10) : NaN;
    if (!(hour >= 0 && hour <= 12)) {
        status.textContent = '请选择正确的时辰';
        status.className = 'bazi-status error';
        return;
    }

    const bazi = { year, month, day, hour };
    const settings = loadSettings();
    settings.bazi = bazi;
    if (!saveSettings(settings)) {
        status.textContent = '保存失败：浏览器存储可能满了或被禁用。填的内容还在';
        status.className = 'bazi-status error';
        return;
    }
    renderDailyGua();
    renderMethodHint(settings);
    updateBaziSaveState();   // 按钮变成「生辰已保存」，状态行写出存下的生辰
}

// 生辰的一句话说法：农历年月日 + 时辰；早于农历历表时用公历
function baziSummary(b) {
    const lu = solarToLunar(b.year, b.month, b.day);
    return (lu ? formatLunar(lu) : `公历${b.year}年${b.month}月${b.day}日`) + ` ${DI_ZHI[b.hour % 12]}时` + (b.hour === 12 ? '（23点后，算作第二天）' : '');
}

// 首页起卦方式下面的一行：每种起法画一个小图标、写一句做法；用到生辰的直接亮出已存的生辰，没存就引导去填
function renderMethodHint(settings) {
    const el = document.getElementById('methodHint');
    if (!el) return;
    const method = METHODS[settings.method] ? settings.method : 'coin';
    const coins = '<svg class="mh-ico" viewBox="0 0 30 12" aria-hidden="true"><circle cx="6" cy="6" r="5"/><rect x="4.4" y="4.4" width="3.2" height="3.2"/><circle cx="15" cy="6" r="5"/><rect x="13.4" y="4.4" width="3.2" height="3.2"/><circle cx="24" cy="6" r="5"/><rect x="22.4" y="4.4" width="3.2" height="3.2"/></svg>';
    const moon = '<svg class="mh-ico" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5"/><path class="lit" d="M6 1A5 5 0 0 1 6 11A2.6 5 0 0 0 6 1Z"/></svg>';
    const clock = '<svg class="mh-ico" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5"/><path d="M6 3v3l2.2 1.6"/></svg>';
    const rods = '<svg class="mh-ico" viewBox="0 0 14 12" aria-hidden="true"><path d="M2 1.5v9M5 1.5v9M8 6h5"/></svg>';
    const icon = { coin: coins, time: clock, number: rods }[method] || moon;
    const name = METHODS[method].name;
    // 行尾一个小字按钮去设置里换一种起法（五种起法放不下一行，首页不单独放切换控件）
    // 间隔点放在按钮外面，免得 Safari 把下划线也画到圆点下面
    const swap = '<i class="mh-dot" aria-hidden="true">·</i><button type="button" class="mh-switch">换一种</button>';
    let html;
    if (!needsBirth(method)) html = `${icon}<b>${name}</b><span>${METHODS[method].brief || METHODS[method].lead}</span>${swap}`;
    else if (settings.bazi) html = `${icon}<b>${name}</b><button type="button" class="mh-edit" title="去设置里修改生辰">${baziSummary(settings.bazi)}</button>${swap}`;
    else html = `${icon}<b>${name}</b><button type="button" class="mh-edit need">还没填生辰，点这里去填</button>${swap}`;
    if (el.innerHTML === html) return;
    el.innerHTML = html;
    if (!el.classList) return;
    el.classList.toggle('is-bazi', method !== 'coin');
    // 换一种起法、存了新的生辰时整行淡入一次；改动发生在设置里时首页被盖着看不见，等设置收起再放
    const settingsPanel = document.getElementById('settingsPanel');
    if (settingsPanel && settingsPanel.classList && settingsPanel.classList.contains('show')) el._swapLater = true;
    else playMethodHintSwap(el);
}

function playMethodHintSwap(el) {
    el._swapLater = false;
    el.classList.remove('swap');
    el.offsetWidth;
    el.classList.add('swap');
}

// 首页行尾「换一种」：打开设置，停在最上面的起卦方式那一组，焦点落在当前选中的那一项
function openMethodSettings() {
    toggleSettings(true);
    const group = document.getElementById('methodGroup');
    const scroller = group && group.closest('.settings-content');
    if (scroller) scroller.scrollTop = 0;
    window.setTimeout(() => {
        const cur = group && group.querySelector('.ml-opt[aria-checked="true"]');
        if (cur && cur.focus) cur.focus({ preventScroll: true });
    }, 420);
}

// 选了用到生辰的起法却还没存生辰：三处（首页换起法、设置里换起法、点起卦）都走这里，说法和去处一致。
// 生辰那一组自己会用竖线引一下、三件器具依次亮起，不再另弹一条提示
function promptForBirth() {
    openBaziSettings();
}

// 从首页那一行生辰点进来：设置照常从挂签展开，但直接停在生辰这一组，三件器具依次亮起
function openBaziSettings() {
    toggleSettings(true);
    const group = document.getElementById('baziSettings');
    if (!group || group.hidden) return;
    const scroller = group.closest('.settings-content');
    // 生辰组不在视野里（上次滚到了下面，或者底部露不全，或者刚从 0 高度展开）时滚到它的顶上
    const scrollInto = () => {
        if (!scroller || group.hidden) return;
        const h = Math.max(group.offsetHeight || 0, group.scrollHeight || 0);
        if (group.offsetTop < scroller.scrollTop || group.offsetTop + h > scroller.scrollTop + scroller.clientHeight) {
            scroller.scrollTop = Math.max(0, group.offsetTop - 8);
        }
    };
    scrollInto();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(scrollInto);
    group.classList.remove('beckon');
    group.offsetWidth;
    group.classList.add('beckon');
    // 和 CSS 里三件器具依次亮起的时间对上
    spinBirthInstruments(group, [700, 850, 1000]);
    clearTimeout(openBaziSettings._t);
    openBaziSettings._t = setTimeout(() => group.classList.remove('beckon'), 2400);
}

// 设置里生辰的保存状态：表单和已存的一致时按钮常亮为「已保存」，改了没存就提示还没保存
function updateBaziSaveState() {
    const btn = document.getElementById('saveBaziBtn');
    const status = document.getElementById('baziStatus');
    if (!btn || !status) return;
    const read = id => document.getElementById(id).value;
    const cur = { year: parseInt(read('baziYear'), 10), month: parseInt(read('baziMonth'), 10), day: parseInt(read('baziDay'), 10), hour: parseInt(read('baziHour'), 10) };
    const saved = loadSettings().bazi;
    const same = saved && ['year', 'month', 'day', 'hour'].every(k => saved[k] === cur[k]);
    btn.classList.toggle('is-saved', !!same);
    btn.classList.toggle('is-dirty', !!saved && !same);
    btn.textContent = same ? '生辰已保存' : saved ? '保存改动' : '保存生辰';
    if (same) {
        // 按钮已经写着「生辰已保存」，换算出来的农历就在上面的生辰签上，这里不再重复一遍
        status.textContent = '';
        status.className = 'bazi-status success';
    } else if (saved) {
        status.textContent = `改动还没保存（现在存的是 ${baziSummary(saved)}）`;
        status.className = 'bazi-status dirty';
    } else {
        status.textContent = '';
        status.className = 'bazi-status';
    }
}

function applySettings(settings) {
    const homeMethod = document.getElementById('homeMethod');
    if (homeMethod) homeMethod.value = settings.method;
    const settingMethod = document.getElementById('settingMethod');
    if (settingMethod) settingMethod.value = settings.method;
    const settingRitual = document.getElementById('settingRitual');
    if (settingRitual) settingRitual.value = settings.ritual || 'full';
    const settingRitualBazi = document.getElementById('settingRitualBazi');
    if (settingRitualBazi) settingRitualBazi.value = settings.ritualBazi || 'full';
    if (typeof syncMethodPickers === 'function') syncMethodPickers();
    syncRitualGroups(settings.method);
    const birthGroup = document.getElementById('baziSettings');
    if (birthGroup) setBaziGroupShown(birthGroup, needsBirth(settings.method));
    // 换成别的起法时，翻到背面的报数格翻回问题
    if (settings.method !== 'number' && typeof flipToNumbers === 'function') flipToNumbers(false, { quiet: true });
    // 每日启示
    const dailyEl = document.getElementById('dailyGua');
    if (dailyEl) dailyEl.style.display = settings.showDaily ? '' : 'none';
    renderMethodHint(settings);
}

// 「过程」那一项跟着起卦方式换：铜钱显示掷钱过程，其余起法显示推演过程
function syncRitualGroups(method) {
    const coin = document.getElementById('coinRitualGroup'), bazi = document.getElementById('baziRitualGroup');
    if (coin) coin.hidden = method !== 'coin';
    if (bazi) bazi.hidden = method === 'coin';
}

// 设置里切换起卦方式：生辰这一组顺着展开、收起，展开后年轮顺势滚到所选的年份；面板关着时直接切
function setBaziGroupShown(group, show) {
    // 上一次展开 / 收起还没放完：记下它此刻的样子，落到它的终态（onfinish 是异步的，不能等它），
    // 新的一次从这个样子接着走，不先跳到头再折回来
    let midway = null;
    if (group._fold) {
        const cs = getComputedStyle(group);
        midway = { height: cs.height, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, opacity: Number(cs.opacity) };
        group._fold.cancel();
        group._settle();
    }
    if (group.hidden === !show) return;
    const panel = document.getElementById('settingsPanel');
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!group.animate || reduce || !(panel && panel.classList && panel.classList.contains('show'))) {
        group.hidden = !show;
        return;
    }
    group.hidden = false;
    const cs = getComputedStyle(group);
    const open = { height: `${group.offsetHeight}px`, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, opacity: 1 };
    const shut = { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 };
    group.style.overflow = 'hidden';
    const fold = group._fold = group.animate(show ? [midway || shut, open] : [midway || open, shut],
        { duration: show ? 520 : 380, easing: show ? 'cubic-bezier(.2, .7, .3, 1)' : 'cubic-bezier(.5, 0, .7, .4)' });
    group._settle = () => {
        if (group._fold !== fold) return;
        group._fold = null;
        group.style.overflow = '';
        if (!show) group.hidden = true;
    };
    fold.onfinish = group._settle;
    if (show) spinBirthInstruments(group, [140, 220, 300]);
}

// 年轮、月相带、时辰钟依次顺势转到所选的位置（delays 依次是三件的延迟）。收着的器具看不见，不转
function spinBirthInstruments(group, delays) {
    ['.yw', '.band', '.dial'].forEach((sel, k) => {
        const el = group.querySelector(sel);
        if (el && el.spinIn && el.closest('.birth-tool.open')) setTimeout(() => el.spinIn(), delays[k]);
    });
}

function restoreSettingsUI() {
    const settings = loadSettings();

    const methodEl = document.getElementById('settingMethod');
    if (methodEl) methodEl.value = settings.method;

    const dailyEl = document.getElementById('settingDaily');
    if (dailyEl) dailyEl.checked = settings.showDaily;
    const soundEl = document.getElementById('settingCoinSound');
    if (soundEl) soundEl.checked = settings.coinSound !== false;

    // AI 解卦回填
    const ai = settings.ai || {};
    const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = !!v; };
    setChk('settingAiEnabled', ai.enabled);
    renderAiProfileSelect(ai);
    loadActiveProfileToForm(ai);
    setChk('settingAiAuto', ai.autoRun);
    const aiConfig = document.getElementById('aiConfig');
    if (aiConfig) aiConfig.style.display = ai.enabled ? '' : 'none';

    // 恢复八字
    if (settings.bazi) {
        const b = settings.bazi;
        document.getElementById('baziYear').value = b.year || '';
        document.getElementById('baziMonth').value = b.month || '';
        document.getElementById('baziDay').value = b.day || '';
        document.getElementById('baziHour').value = b.hour !== undefined ? b.hour : '';
    }   // 状态行由下面的 updateBaziSaveState 写

    applySettings(settings);
    updateBaziSaveState();
}

function parkPanelLater(panel) {
    if (panel.id !== 'settingsPanel') return;
    clearTimeout(panel._parkT);
    const park = () => {
        if (panel.classList.contains('show')) return;
        // 收回的动画还没放完就再等一会儿
        if (panel.classList.contains('morphing')) { panel._parkT = window.setTimeout(park, 200); return; }
        panel.classList.add('parked');
    };
    panel._parkT = window.setTimeout(park, 900);
}

function attachPanelFocusTrap(panel) {
    if (!panel || panel._trapKey || !panel.addEventListener) return;
    panel._trapKey = e => {
        if (e.key !== 'Tab' || !panel.classList.contains('show')) return;
        const nodes = Array.from(panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
            .filter(el => !el.hidden && !(el.closest && (el.closest('[hidden]') || el.closest('[inert]'))) && (el.offsetParent !== null || el === document.activeElement));
        if (!nodes.length) return;
        const first = nodes[0], last = nodes[nodes.length - 1];
        const inside = panel.contains ? panel.contains(document.activeElement) : true;
        if (e.shiftKey) {
            if (document.activeElement === first || !inside) { e.preventDefault(); last.focus(); }
        } else {
            if (document.activeElement === last || !inside) { e.preventDefault(); first.focus(); }
        }
    };
    panel.addEventListener('keydown', panel._trapKey);
}

function detachPanelFocusTrap(panel) {
    if (!panel || !panel._trapKey) return;
    if (panel.removeEventListener) panel.removeEventListener('keydown', panel._trapKey);
    panel._trapKey = null;
}

function cleanupPeerPanel(peerPanel) {
    clearTimeout(peerPanel._focusTimer);
    peerPanel._focusTimer = null;
    detachPanelFocusTrap(peerPanel);
    if (peerPanel.id === 'historyPanel') {
        clearTimeout(peerPanel._flightTimer);
        peerPanel._flightTimer = null;
        if (peerPanel._flyers) { peerPanel._flyers.remove(); peerPanel._flyers = null; }
        if (Array.isArray(peerPanel._slots)) {
            peerPanel._slots.forEach(s => { if (s && typeof s.back === 'function') s.back(); });
            peerPanel._slots = [];
        }
        peerPanel.classList.remove('morphing', 'flying', 'flown');
        if (peerPanel.querySelectorAll) peerPanel.querySelectorAll('.am-still').forEach(c => c.classList.remove('am-still'));
        if (peerPanel.getAnimations) peerPanel.getAnimations().forEach(a => a.cancel());
    } else if (peerPanel.id === 'settingsPanel') {
        if (peerPanel._rod) { peerPanel._rod.remove(); peerPanel._rod = null; }
        const groups = peerPanel.querySelectorAll ? Array.from(peerPanel.querySelectorAll('.settings-group')) : [];
        [peerPanel, ...Array.from(peerPanel.children || []), ...groups].forEach(el => {
            if (el && el.getAnimations) el.getAnimations().forEach(a => a.cancel());
        });
        peerPanel.classList.remove('morphing', 'unrolling', 'unrolled');
    }
}

function setFloatingPanelState(panelId, overlayId, shouldOpen) {
    const panel = document.getElementById(panelId);
    const overlay = document.getElementById(overlayId);
    if (!panel || !overlay) return false;

    const wasOpen = panel.classList.contains('show');
    clearTimeout(panel._focusTimer);
    panel._focusTimer = null;

    let inheritedOpener = null;
    if (shouldOpen) {
        const peerPanelId = panelId === 'settingsPanel' ? 'historyPanel' : 'settingsPanel';
        const peerOverlayId = overlayId === 'settingsOverlay' ? 'historyOverlay' : 'settingsOverlay';
        const peerPanel = document.getElementById(peerPanelId);
        const peerOverlay = document.getElementById(peerOverlayId);
        if (peerPanel) {
            const peerWasOpen = peerPanel.classList.contains('show');
            if (peerWasOpen) {
                if (peerPanel._opener && (!peerPanel.contains || peerPanel.contains(document.activeElement))) {
                    inheritedOpener = peerPanel._opener;
                }
                peerPanel._opener = null;
                cleanupPeerPanel(peerPanel);
                parkPanelLater(peerPanel);
            }
            // 设置被牌册直接顶掉时，首页那一行攒着的换新也要放出来
            const hint = peerPanelId === 'settingsPanel' && document.getElementById('methodHint');
            if (hint && hint._swapLater) window.setTimeout(() => playMethodHintSwap(hint), 560);
            peerPanel.classList.remove('show');
            peerPanel.setAttribute('aria-hidden', 'true');
        }
        if (peerOverlay) {
            peerOverlay.classList.remove('show');
            peerOverlay.setAttribute('aria-hidden', 'true');
        }
        if (!wasOpen) {
            panel._opener = inheritedOpener || (typeof document !== 'undefined' ? document.activeElement : null);
        }
    }

    // 设置关着时整个不参与排版和绘制（光生辰转盘就有两千多个节点）；收起的动画放完再停。
    // 牌册不停：它内容不多，而且一直排好版，打开时卦才能立刻往方图里飞
    if (shouldOpen) {
        clearTimeout(panel._parkT);
        panel.classList.remove('parked');
        if (panelId === 'settingsPanel' && typeof window._initInstrumentsOnce === 'function') {
            window._initInstrumentsOnce();
        }
    } else if (wasOpen) {
        parkPanelLater(panel);
    }

    // 页面从顶栏挂签里展开、收回（theme.js 提供；没有它时照旧直接开合）。
    // 打开时先挂上 show 再开始量尺寸：面板从隐藏变可见要把里面每个元素的样式重算一遍，
    // 和 morphing 那几个类放在同一次重算里，不用算两遍
    const morph = typeof morphPanelFromTag === 'function' && wasOpen !== shouldOpen;
    if (morph && !shouldOpen) morphPanelFromTag(panel, false);
    panel.classList.toggle('show', shouldOpen);
    overlay.classList.toggle('show', shouldOpen);
    panel.setAttribute('aria-hidden', String(!shouldOpen));
    overlay.setAttribute('aria-hidden', String(!shouldOpen));
    if (typeof syncDialogLock === 'function') {
        syncDialogLock();
    } else {
        const locked = Boolean(document.querySelector('.history-panel.show, .share-overlay.show, .detail-overlay.show, .confirm-overlay.show'));
        document.body.classList.toggle('dialog-open', locked);
        if (document.documentElement && document.documentElement.classList) {
            document.documentElement.classList.toggle('dialog-open', locked);
        }
    }
    if (morph && shouldOpen) morphPanelFromTag(panel, true);

    if (shouldOpen) {
        attachPanelFocusTrap(panel);
        panel._focusTimer = window.setTimeout(() => {
            panel._focusTimer = null;
            if (!panel.classList.contains('show')) return;
            panel.querySelector('.btn-close')?.focus({ preventScroll: true });
        }, 180);
    } else {
        detachPanelFocusTrap(panel);
        if (wasOpen) {
            const opener = panel._opener;
            panel._opener = null;
            if (opener && typeof opener.focus === 'function' && (!document.contains || document.contains(opener))) {
                opener.focus({ preventScroll: true });
            }
        }
        if (panelId === 'settingsPanel') {
            // 设置收回签条之后，首页起卦方式那一行再换上新的说法
            const hint = document.getElementById('methodHint');
            if (hint && hint._swapLater) window.setTimeout(() => playMethodHintSwap(hint), 560);
        }
    }
    return shouldOpen;
}

function toggleSettings(force) {
    const panel = document.getElementById('settingsPanel');
    const shouldOpen = typeof force === 'boolean' ? force : !panel.classList.contains('show');
    return setFloatingPanelState('settingsPanel', 'settingsOverlay', shouldOpen);
}
