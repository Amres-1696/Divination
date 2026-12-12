// core —— 地基层：常量、起卦数学、节流/震动、Toast/Confirm、小工具
// 被几乎所有其它模块调用，最先加载（紧跟 data.js）


const HISTORY_MAX = 50;

// 爻位、爻类、爻题（如「九二」「上六」）
const YAO_POS_CN = ['初', '二', '三', '四', '五', '上'];
const YAO_TYPE_CN = { 6: '老阴', 7: '少阳', 8: '少阴', 9: '老阳' };
const LINE_TO_BEI = { 9: 3, 8: 2, 7: 1, 6: 0 }; // 背面朝上的铜钱数
const COIN_FACE_CN = ['三枚都是正面', '一枚背面朝上', '两枚背面朝上', '三枚都是背面']; // 按背面数取

function yaoLabel(line, i) {
    const num = (line === 7 || line === 9) ? '九' : '六';
    if (i === 0) return '初' + num;
    if (i === 5) return '上' + num;
    return num + YAO_POS_CN[i];
}

const COIN_TO_LINE = { 3: 9, 2: 8, 1: 7, 0: 6 }; // 铜钱法：3阳=老阳9, 2阳=少阴8, 1阳=少阳7, 0阳=老阴6

// ---------- 起卦方式 ----------
// 五种起法的名字、一句话做法（首页和设置列表里用）、注解（设置里选中时显示）、给 AI 的说明。
// coin 是随机掷钱；其余四种都按梅花易数取数，只出一根动爻，过程是「推演」不是「掷钱」
const METHOD_ORDER = ['coin', 'time', 'number', 'bazi', 'natal'];
const METHODS = {
    coin: {
        name: '铜钱起卦', short: '铜钱',
        lead: '三枚铜钱连掷六次，自下而上定六爻',
        summary: '掷三枚铜钱，六次成卦',
        note: '传统金钱卦法（出自《火珠林》），三枚铜钱连掷六次，自下而上成卦，适合问眼下一件具体的事。',
        ai: '铜钱起卦（三枚铜钱掷六次）'
    },
    time: {
        name: '占时起卦', short: '占时',
        lead: '按此刻的农历年月日时取数，无需填写',
        brief: '按此刻农历时间取数，无需填写',
        summary: '按此刻的农历时间取数',
        note: '出自《梅花易数》「观梅占」，取起卦时的农历年月日时成卦；同一时辰内起出的都是同一卦。',
        ai: '占时起卦（梅花易数：取起卦时刻的农历年月日时）'
    },
    number: {
        name: '报数起卦', short: '报数',
        lead: '心里想两个数，第一个定上卦，第二个定下卦',
        brief: '下一步填两个 1 至 9999 的整数',
        summary: '报两个数，结合时辰取数',
        note: '出自《梅花易数》数占法。凭直觉报两个数，首数定上卦、次数定下卦，再加时辰定动爻。',
        ai: '报数起卦（梅花易数：问卦人报两个数，加起卦时辰定动爻）'
    },
    bazi: {
        name: '生辰起卦', short: '生辰',
        lead: '结合生辰与所问取数成卦',
        summary: '结合生辰和所问取数',
        note: '将公历生辰换算成农历，按梅花易数取数并加入所问（本站设计）；同一生辰问同一事，结果不变。',
        ai: '生辰起卦（公历生辰换算农历，按梅花易数取数，并混入问题文字）'
    },
    natal: {
        name: '本命卦', short: '本命',
        lead: '只用生辰取数，一人一生只此一卦',
        summary: '仅按生辰取数',
        note: '只用生辰按梅花易数取数，民间称「终身卦」，看一生大势，不占具体琐事。',
        ai: '本命卦（只用生辰按梅花易数取数，看一生大势，不针对所问）'
    }
};
const methodName = m => (METHODS[m] && METHODS[m].name) || '';
const needsBirth = m => m === 'bazi' || m === 'natal';

function generateHexagram() {
    const lines = [];
    for (let i = 0; i < 6; i++) {
        const coins = (Math.random() > 0.5 ? 1 : 0) + (Math.random() > 0.5 ? 1 : 0) + (Math.random() > 0.5 ? 1 : 0);
        lines.push(COIN_TO_LINE[coins]);
    }
    return lines;
}
function calculateChangeGua(hexLines, origBin) {
    const changingYaoPositions = [];
    const changeBits = [];
    for (let i = 0; i < hexLines.length; i++) {
        const line = hexLines[i];
        if (line === 9) { changingYaoPositions.push(i); changeBits.push('0'); }
        else if (line === 6) { changingYaoPositions.push(i); changeBits.push('1'); }
        else changeBits.push(line === 7 ? '1' : '0');
    }
    if (!changingYaoPositions.length) return { hasChange: false, changeBinary: origBin, changingYaos: [], changeGua: lookupGua(origBin) };
    const fullBin = changeBits.slice().reverse().join('');
    return { hasChange: true, changeBinary: fullBin, changingYaos: changingYaoPositions, changeGua: lookupGua(fullBin) };
}
function sleep(ms){return new Promise(r=>setTimeout(r,ms));}
function haptic(ms) { if (navigator.vibrate) navigator.vibrate(ms || 15); }

// ========== Toast / Confirm 组件 ==========
function showToast(msg, type) {
    type = type || 'info'; // 'info' | 'success' | 'error'
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : '');
    el.textContent = msg;
    // 报错用 alert 立刻读出；普通、成功的提示由容器的 aria-live 排队读
    if (type === 'error') el.setAttribute('role', 'alert');
    container.appendChild(el);
    // 停留时间按字数算：短句 2.8 秒，长句每多一个字多留一点，最长 7 秒
    const stay = Math.min(7000, Math.max(2800, 1200 + String(msg).length * 110));
    setTimeout(() => {
        el.classList.add('toast-out');
        el.addEventListener('animationend', () => el.remove());
    }, stay);
}

// 按图层从上到下排列，Tab 与 Esc 都只作用于最上面的弹层。
function dialogLayers() {
    return [
        document.getElementById('confirmOverlay'),
        document.querySelector('.detail-overlay'),
        document.getElementById('shareImageContainer'),
        document.getElementById('methodPanel'),
        document.getElementById('historyPanel'),
        document.getElementById('settingsPanel')
    ].filter(Boolean);
}

function getActiveDialog(layers = dialogLayers()) {
    return layers.find(layer => !layer._dismissed && layer.classList.contains('show')) || null;
}

function syncDialogLock() {
    const layers = dialogLayers();
    const active = getActiveDialog(layers);
    const open = Boolean(active);
    layers.forEach(layer => { layer.inert = layer !== active; });
    document.querySelectorAll('.masthead, .site').forEach(el => { el.inert = open; });
    const backToTop = document.getElementById('backToTop');
    if (backToTop) backToTop.inert = open || !backToTop.classList.contains('visible');
    document.body?.classList?.toggle('dialog-open', open);
    document.documentElement?.classList?.toggle('dialog-open', open);
    if (typeof scheduleAppNavigation === 'function') scheduleAppNavigation();
}

function focusDialogControl(dialog, control = dialog?.querySelector('#confirmNo, .btn-close')) {
    if (dialog && control && getActiveDialog() === dialog) control.focus({ preventScroll: true });
}

function restoreDialogFocus(dialog) {
    const opener = dialog._opener;
    dialog._opener = null;
    const active = getActiveDialog();
    if (opener?.isConnected && (!active || active.contains(opener))) {
        opener.focus({ preventScroll: true });
    }
    if (active && !active.contains(document.activeElement)) focusDialogControl(active);
}

function trapDialogTab(event, dialog) {
    const controls = Array.from(dialog.querySelectorAll('a[href], button, input, select, textarea, [tabindex]'))
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert], [hidden]')
            && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
    const index = controls.indexOf(document.activeElement);
    const end = event.shiftKey ? 0 : controls.length - 1;
    if (index === -1 || index === end) {
        event.preventDefault();
        const next = controls[event.shiftKey ? controls.length - 1 : 0];
        if (next) next.focus();
    }
}

// 手机结果页把滚动收进 .site（严格裁在图框内），桌面仍用窗口滚动；统一读写滚动位置
function getPageScroller() {
    if (typeof document === 'undefined' || !document.querySelector || !document.body) return null;
    if (!document.body.classList || !document.body.classList.contains('view-result')) return null;
    const site = document.querySelector('.site');
    if (!site || typeof getComputedStyle !== 'function') return null;
    const oy = getComputedStyle(site).overflowY;
    return (oy === 'auto' || oy === 'scroll') ? site : null;
}

function getPageScrollY() {
    const el = getPageScroller();
    return el ? el.scrollTop : ((typeof window !== 'undefined' && window.scrollY) || 0);
}

function scrollPageTo(top, smooth) {
    const el = getPageScroller();
    const behavior = smooth ? 'smooth' : 'auto';
    if (el) {
        if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior });
        else el.scrollTop = top;
    } else if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top, behavior });
    }
}

function resetPageScroll() {
    const site = typeof document !== 'undefined' && document.querySelector ? document.querySelector('.site') : null;
    if (site) site.scrollTop = 0;
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo({ top: 0 });
    if (typeof document !== 'undefined') {
        if (document.body && document.body.classList) document.body.classList.remove('scrolled');
        const btt = document.getElementById && document.getElementById('backToTop');
        if (btt && btt.classList) {
            btt.classList.remove('visible');
            btt.inert = true;
        }
    }
}

// 确认框：yesLabel 写动作本身（「清空」「删除」），不写「确定」。
// 打开时焦点落在「取消」上，Tab 只在两个按钮之间转；关掉后焦点回到原来的按钮
let _activeConfirmCancel = null;
function showConfirm(msg, yesLabel) {
    if (_activeConfirmCancel) _activeConfirmCancel();
    return new Promise(resolve => {
        const overlay = document.getElementById('confirmOverlay');
        const msgEl = document.getElementById('confirmMsg');
        const yesBtn = document.getElementById('confirmYes');
        const noBtn = document.getElementById('confirmNo');
        overlay._opener = document.activeElement;
        let settled = false;
        msgEl.textContent = msg;
        yesBtn.textContent = yesLabel || '确定';
        overlay.classList.add('show');
        syncDialogLock();
        focusDialogControl(overlay, noBtn);
        function done(result) {
            if (settled) return;
            settled = true;
            if (_activeConfirmCancel === cancel) _activeConfirmCancel = null;
            overlay.classList.remove('show');
            yesBtn.removeEventListener('click', onYes);
            noBtn.removeEventListener('click', onNo);
            overlay.removeEventListener('click', onOverlay);
            syncDialogLock();
            restoreDialogFocus(overlay);
            resolve(result);
        }
        function cancel() { done(false); }
        _activeConfirmCancel = cancel;
        function onYes() { done(true); }
        function onNo() { done(false); }
        function onOverlay(e) { if (e.target === overlay) done(false); }
        yesBtn.addEventListener('click', onYes);
        noBtn.addEventListener('click', onNo);
        overlay.addEventListener('click', onOverlay);
    });
}

// ========== 工具 ==========
function simpleHash(str) {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
    }
    return Math.abs(hash);
}

function escHtml(s) {
    // 旧记录或手改过的存储里字段可能缺失，按空串处理，不让整张列表渲染中断
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// 通行本（文王）卦序，用于显示「第几卦」。GUA 数组本身按伏羲二进制排列，不能直接当卦序用。
const KING_WEN_ORDER = '乾坤屯蒙需讼师比小畜履泰否同人大有谦豫随蛊临观噬嗑贲剥复无妄大畜颐大过坎离咸恒遁大壮晋明夷家人睽蹇解损益夬姤萃升困井革鼎震艮渐归妹丰旅巽兑涣节中孚小过既济未济';
const KING_WEN_NAMES = KING_WEN_ORDER.match(/小畜|同人|大有|噬嗑|无妄|大畜|大过|大壮|明夷|家人|归妹|中孚|小过|既济|未济|./g);
function guaShortName(gua) {
    const name = Array.isArray(gua) ? gua[0] : String(gua || '');
    return name.includes('为') ? name[0] : name.slice(2);
}
function guaNumber(gua) {
    const i = KING_WEN_NAMES.indexOf(guaShortName(gua));
    return i >= 0 ? i + 1 : 0;
}
function toChineseNum(n) {
    const d = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    if (n <= 0) return '';
    if (n < 10) return d[n];
    const t = Math.floor(n / 10), o = n % 10;
    return (t === 1 ? '' : d[t]) + '十' + d[o];
}
function guaOrdinal(gua) {
    const n = guaNumber(gua);
    return n ? `第${toChineseNum(n)}卦` : '';
}
function getVerdict(gua) {
    return VERDICT_MAP[gua[0]] || 'ping';
}
function binToHexLines(bin) {
    const hex = [];
    for (let i = 0; i < 6; i++) hex.push(bin[5-i] === '1' ? 7 : 8);
    return hex;
}
