// tg —— Telegram Mini App 适配层
// 不在 Telegram 里打开时，下面所有能力都退化成空操作，页面行为与普通网页完全一致。
// 依赖：必须在其它脚本之前加载（main.js 要用它绑返回键）。

const TG = (() => {
    const wa = (window.Telegram && window.Telegram.WebApp) || null;
    const isMiniApp = !!(wa && wa.initData);

    const api = {
        isMiniApp,
        wa,
        initData: isMiniApp ? wa.initData : '',
        user: null,
        // 后端地址：<meta name="tg-api" content="https://...">；空字符串表示同域
        apiBase: (document.querySelector('meta[name="tg-api"]') || {}).content || '',
        haptic() {}
    };

    if (!isMiniApp) return api;

    const root = document.documentElement;
    root.classList.add('tg-app');

    // ---- 视口与安全区 ---------------------------------------------------
    // Telegram 的顶栏和 iOS 的刘海会压住内容，用两个变量把它们让出来；
    // 高度用 viewportStableHeight，键盘弹起时页面不会被顶得跳一下。
    function syncViewport() {
        const h = wa.viewportStableHeight || wa.viewportHeight || window.innerHeight;
        root.style.setProperty('--tg-vh', h + 'px');
        const inset = wa.contentSafeAreaInset || wa.safeAreaInset || {};
        root.style.setProperty('--tg-safe-top', (inset.top || 0) + 'px');
        root.style.setProperty('--tg-safe-bottom', (inset.bottom || 0) + 'px');
    }

    syncViewport();
    wa.onEvent('viewportChanged', syncViewport);

    // ---- 初始化 ---------------------------------------------------------
    wa.ready();
    wa.expand();
    // 往下滑的时候不收起 Mini App，否则滚到结果页底部很容易误关
    if (typeof wa.disableVerticalSwipes === 'function') {
        try { wa.disableVerticalSwipes(); } catch (e) { /* 老版本没有这个 API */ }
    }
    // 顶栏和背景跟页面同一片蓝，不会在顶部留一条突兀的白色
    try { wa.setHeaderColor && wa.setHeaderColor('#17396E'); } catch (e) {}
    try { wa.setBackgroundColor && wa.setBackgroundColor('#17396E'); } catch (e) {}

    const u = (wa.initDataUnsafe && wa.initDataUnsafe.user) || null;
    if (u) {
        api.user = {
            id: u.id,
            name: [u.first_name, u.last_name].filter(Boolean).join(' '),
            username: u.username || '',
            lang: u.language_code || ''
        };
    }

    // ---- 返回键 ---------------------------------------------------------
    // main.js 已经用 Esc 关掉最上层弹层，这里直接把返回键转成一次 Esc，
    // 省得再写一套层级逻辑，两边行为也就不会分叉。
    let backShown = false;
    function setBack(on) {
        if (!wa.BackButton || on === backShown) return;
        backShown = on;
        on ? wa.BackButton.show() : wa.BackButton.hide();
    }
    function anyPanelOpen() {
        return !!document.querySelector(
            '.history-panel.show, .share-overlay.show, .confirm-overlay.show, .detail-overlay.show'
        );
    }
    document.addEventListener('DOMContentLoaded', () => {
        if (wa.BackButton) {
            wa.BackButton.onClick(() => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            });
        }
        new MutationObserver(() => setBack(anyPanelOpen()))
            .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
    });

    // ---- 触感 -----------------------------------------------------------
    api.haptic = (style) => {
        try {
            if (!wa.HapticFeedback) return;
            if (style === 'ok' || style === 'error' || style === 'warning') {
                wa.HapticFeedback.notificationOccurred(style);
            } else {
                wa.HapticFeedback.impactOccurred(style || 'light');
            }
        } catch (e) { /* 不支持就算了 */ }
    };

    // ---- 请求后端 -------------------------------------------------------
    api.get = (path) => fetch(api.apiBase + path, {
        method: 'GET',
        headers: { 'X-Tg-Initdata': api.initData }
    });

    api.post = (path, body) => fetch(api.apiBase + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tg-Initdata': api.initData },
        body: JSON.stringify(body || {})
    });

    // 牌册同步用 PUT：整份替换语义，重复发同一个 body 结果不变
    api.put = (path, body) => fetch(api.apiBase + path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Tg-Initdata': api.initData },
        body: JSON.stringify(body || {})
    });

    return api;
})();
