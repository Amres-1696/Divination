// main —— DOMContentLoaded 入口：绑定全部事件、键盘快捷键
// 必须最后加载

document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refreshDailyGuaIfNeeded();
    });

    if (typeof refreshHistoryBadge === 'function') refreshHistoryBadge();
    else loadHistory();
    renderDailyGua();
    restoreSettingsUI();
    // 别人分享的链接（?y=…）：直接打开那一卦
    if (typeof openSharedReading === 'function') openSharedReading();
    if (typeof initAppNavigation === 'function') initAppNavigation();
    const sc = document.getElementById('shareImageContainer');
    if (sc) sc.addEventListener('click', e => { if (e.target === sc) closeShare(); });

    document.getElementById('settingsGear').addEventListener('click', () => toggleSettings());
    document.getElementById('settingsOverlay').addEventListener('click', () => toggleSettings(false));
    document.getElementById('settingsCloseBtn').addEventListener('click', () => toggleSettings(false));
    document.getElementById('divineBtn').addEventListener('click', divine);
    document.getElementById('historyBtn').addEventListener('click', () => toggleHistory());
    document.getElementById('historyOverlay').addEventListener('click', () => toggleHistory(false));
    document.getElementById('historyCloseBtn').addEventListener('click', () => toggleHistory(false));
    document.getElementById('clearHistoryBtn').addEventListener('click', clearHistory);
    document.getElementById('historyMapToggle').addEventListener('click', function() {
        const open = this.getAttribute('aria-expanded') !== 'true';
        this.setAttribute('aria-expanded', String(open));
        updateMapToggle();
    });
    document.getElementById('saveBaziBtn').addEventListener('click', saveBazi);
    // 年、月日、时辰任一改动后，刷新保存按钮是「已保存」还是「保存改动」
    const baziSettingsEl = document.getElementById('baziSettings');
    if (baziSettingsEl) {
        baziSettingsEl.addEventListener('change', updateBaziSaveState);
        baziSettingsEl.addEventListener('input', updateBaziSaveState);
    }
    document.getElementById('closeShareBtn').addEventListener('click', closeShare);
    document.getElementById('imageWithQ').addEventListener('change', event => shareAsImage(event, true));
    document.getElementById('settingMethod').addEventListener('change', function() {
        if (!saveSetting('method', this.value)) {
            this.value = loadSettings().method;
            return;
        }
        // 选了生辰起卦但还没存生辰：就地引到生辰那一组，免得回首页起卦时才发现
        if (needsBirth(this.value) && !loadSettings().bazi) promptForBirth();
    });
    document.getElementById('settingRitual').addEventListener('change', function() {
        if (!saveSetting('ritual', this.value)) this.value = loadSettings().ritual || 'full';
    });
    document.getElementById('settingRitualBazi').addEventListener('change', function() {
        if (!saveSetting('ritualBazi', this.value)) this.value = loadSettings().ritualBazi || 'full';
    });
    // 不清楚出生时辰：按子时算
    document.getElementById('baziHourUnknown').addEventListener('click', () => {
        const hour = document.getElementById('baziHour');
        hour.value = '0';
        hour.dispatchEvent(new Event('change', { bubbles: true }));
    });
    document.getElementById('settingDaily').addEventListener('change', function() {
        if (!saveSetting('showDaily', this.checked)) this.checked = loadSettings().showDaily;
    });
    document.getElementById('settingCoinSound').addEventListener('change', function() {
        if (!saveSetting('coinSound', this.checked)) this.checked = loadSettings().coinSound !== false;
    });

    // AI 解卦设置
    const aiEnabledEl = document.getElementById('settingAiEnabled');
    if (aiEnabledEl) aiEnabledEl.addEventListener('change', function() {
        if (!setAiField('enabled', this.checked)) {
            this.checked = loadSettings().ai.enabled;
            return;
        }
        const cfg = document.getElementById('aiConfig');
        if (cfg) cfg.style.display = this.checked ? '' : 'none';
    });
    const aiAutoEl = document.getElementById('settingAiAuto');
    if (aiAutoEl) aiAutoEl.addEventListener('change', function() {
        if (!setAiField('autoRun', this.checked)) this.checked = loadSettings().ai.autoRun;
    });
    const saveAiBtn = document.getElementById('saveAiBtn');
    if (saveAiBtn) saveAiBtn.addEventListener('click', saveAiConfig);
    const testAiBtn = document.getElementById('testAiBtn');
    if (testAiBtn) testAiBtn.addEventListener('click', testAiConnection);

    // 多配置档案：切换 / 新建 / 删除
    const aiProfileSel = document.getElementById('aiProfileSelect');
    if (aiProfileSel) aiProfileSel.addEventListener('change', function() { switchAiProfile(this.value); });
    const aiProfileNewBtn = document.getElementById('aiProfileNew');
    if (aiProfileNewBtn) aiProfileNewBtn.addEventListener('click', newAiProfile);
    const aiProfileDelBtn = document.getElementById('aiProfileDelete');
    if (aiProfileDelBtn) aiProfileDelBtn.addEventListener('click', deleteAiProfile);
    // 改名即时反映到下拉
    const aiProfileNameEl = document.getElementById('aiProfileName');
    if (aiProfileNameEl) aiProfileNameEl.addEventListener('input', function() {
        const opt = aiProfileSel && aiProfileSel.selectedOptions[0];
        if (opt) opt.textContent = this.value.trim() || ('配置 ' + (aiProfileSel.selectedIndex + 1));
    });
    const resetPromptBtn = document.getElementById('resetPromptBtn');
    if (resetPromptBtn) resetPromptBtn.addEventListener('click', function() {
        const el = document.getElementById('aiPrompt');
        if (el) el.value = DEFAULT_AI_PROMPT;
        updateAiSaveState();
    });
    // AI 配置的表单一改，保存按钮就提示「保存改动」
    ['aiProfileName', 'aiBaseUrl', 'aiApiKey', 'aiModel', 'aiPrompt'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', updateAiSaveState);
    });

    // 键盘始终操作当前最上面的弹层。
    document.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || (e.key !== 'Escape' && e.key !== 'Tab')) return;
        const dialog = getActiveDialog();
        if (!dialog) return;
        if (e.key === 'Tab') { trapDialogTab(e, dialog); return; }
        dismissTopDialog(dialog);
    });
    const questionInput = document.getElementById('question');
    questionInput.addEventListener('keydown', e => {
        // 输入法选字时的回车只是上屏，不起卦（Safari 上屏后还会补发一次 keyCode 229 的 Enter）
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        divine();
    });

    // 回到顶部按钮
    const bttBtn = document.getElementById('backToTop');
    if (bttBtn) {
        let scrollTicking = false;
        const onPageScroll = () => {
            if (!scrollTicking) {
                scrollTicking = true;
                requestAnimationFrame(() => {
                    const scroller = typeof getPageScroller === 'function' ? getPageScroller() : null;
                    const scrollY = scroller ? scroller.scrollTop : window.scrollY;
                    const viewH = scroller ? scroller.clientHeight : window.innerHeight;
                    // 结果页底部的按钮区一进视野就收起：已经到底了，用不着它，免得盖住链接面板的「发送」
                    const foot = document.querySelector('#resultArea .result-actions');
                    const footLimit = scroller ? scroller.getBoundingClientRect().bottom - 40 : window.innerHeight - 40;
                    const atFoot = !!foot && foot.getBoundingClientRect().top < footLimit;
                    const showBackToTop = scrollY > viewH && !atFoot;
                    bttBtn.classList.toggle('visible', showBackToTop);
                    bttBtn.inert = !showBackToTop || document.body.classList.contains('dialog-open');
                    // 页面滚动之后页头垫上底色，内容不会和页头叠在一起
                    document.body.classList.toggle('scrolled', scrollY > 8);
                    scrollTicking = false;
                });
            }
        };
        window.addEventListener('scroll', onPageScroll, { passive: true });
        const site = document.querySelector('.site');
        if (site) site.addEventListener('scroll', onPageScroll, { passive: true });
        window.addEventListener('resize', onPageScroll, { passive: true });
        bttBtn.addEventListener('click', () => {
            const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (typeof scrollPageTo === 'function') scrollPageTo(0, !reduce);
            else window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
        });
    }

    // 同步时辰与跨日启示；后台恢复时另做即时检查。
    setInterval(() => {
        if (!document.hidden) refreshDailyGuaIfNeeded();
    }, 60 * 1000);
});

function dismissTopDialog(dialog) {
    if (dialog.id === 'confirmOverlay') document.getElementById('confirmNo').click();
    else if (dialog.id === 'shareImageContainer') closeShare();
    else if (dialog.id === 'settingsPanel') toggleSettings(false);
    else if (dialog.id === 'methodPanel') toggleMethodPicker(false);
    else if (dialog.id === 'historyPanel') toggleHistory(false);
    else closeGuaDetail(dialog);
}
