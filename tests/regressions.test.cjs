// Run with: node --test tests/regressions.test.cjs
// Isolated storage, clock, DOM and network: never uses browser data or real API keys.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');

test('method changes synchronize the home picker, settings picker and birth fields', () => {
    const f = fixture();
    let syncs = 0;
    f.context.syncMethodPickers = () => { syncs++; };
    assert.equal(f.run("saveSetting('method', 'bazi')"), true);
    assert.equal(f.byId('homeMethod').value, 'bazi');
    assert.equal(f.byId('settingMethod').value, 'bazi');
    assert.equal(f.byId('baziSettings').hidden, false);
    assert.equal(f.run("saveSetting('method', 'coin')"), true);
    assert.equal(f.byId('homeMethod').value, 'coin');
    assert.equal(f.byId('settingMethod').value, 'coin');
    assert.equal(f.byId('baziSettings').hidden, true);
    assert.equal(syncs, 2);
});

test('failed method changes preserve the last synchronized picker state', () => {
    const f = fixture();
    f.run("saveSetting('method', 'coin')");
    let syncs = 0;
    f.context.syncMethodPickers = () => { syncs++; };
    f.failWrites();
    assert.equal(f.run("saveSetting('method', 'bazi')"), false);
    assert.equal(f.byId('homeMethod').value, 'coin');
    assert.equal(f.byId('settingMethod').value, 'coin');
    assert.equal(f.byId('baziSettings').hidden, true);
    assert.equal(syncs, 0);
});

function fixture() {
    const storage = new Map(), elements = new Map(), timers = new Map(), frames = new Map();
    const documentEvents = new Map(), notices = [];
    let nextId = 0, now = new Date(2026, 8, 7, 12).getTime();
    class Clock extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    function element() {
        const classes = new Set(), queries = new Map(), events = new Map();
        return {
            innerHTML: '', textContent: '', value: '', checked: false, disabled: false,
            style: { setProperty() {} }, dataset: {}, children: [], options: [], selectedIndex: 0,
            classList: {
                add(...names) { names.forEach(n => classes.add(n)); },
                remove(...names) { names.forEach(n => classes.delete(n)); },
                contains(n) { return classes.has(n); },
                toggle(n, force) { const yes = force === undefined ? !classes.has(n) : force; yes ? classes.add(n) : classes.delete(n); return yes; }
            },
            appendChild(child) { this.children.push(child); child.parentNode = this; },
            remove() { this.parentNode = null; },
            addEventListener(type, fn) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(fn); },
            removeEventListener(type, fn) { events.get(type)?.delete(fn); },
            async fire(type) { for (const fn of [...(events.get(type) || [])]) await fn.call(this, { target: this }); },
            querySelector(selector) {
                if (selector.startsWith('#')) return byId(selector.slice(1));
                if (!queries.has(selector)) queries.set(selector, element());
                return queries.get(selector);
            },
            querySelectorAll() { return []; }, closest() { return null; },
            setAttribute() {}, scrollIntoView() {}, focus() {},
            getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
        };
    }
    function byId(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }
    const setTimer = (fn, delay) => { const id = ++nextId; timers.set(id, { fn, delay }); return id; };
    const context = vm.createContext({
        console, Date: Clock, Math, Promise, TextDecoder, TextEncoder, AbortController,
        setTimeout: setTimer, setInterval: setTimer, clearTimeout: id => timers.delete(id),
        requestAnimationFrame(fn) { const id = ++nextId; frames.set(id, fn); return id; },
        cancelAnimationFrame: id => frames.delete(id),
        navigator: {},
        window: { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout: setTimer, matchMedia() { return { matches: false }; } },
        localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
        document: {
            hidden: false, body: element(), documentElement: element(), getElementById: byId,
            querySelector() { return null; }, querySelectorAll() { return []; }, createElement: element,
            addEventListener(type, fn) { if (!documentEvents.has(type)) documentEvents.set(type, []); documentEvents.get(type).push(fn); }
        },
        fetch() { throw new Error('Unexpected network call'); }
    });
    const run = source => vm.runInContext(source, context);
    function load(file) { vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file }); }
    for (const file of ['data.js', ...['core', 'lunar', 'zodiac', 'glyphs', 'ritual', 'ai', 'settings', 'share', 'history', 'daily', 'divination'].map(n => 'js/' + n + '.js')]) load(file);
    context.showToast = (...args) => notices.push(args);
    run(`var gua = lookupGua('111111'); var lines = [7,7,7,7,7,7]; var change = calculateChangeGua(lines, '111111');`);
    return { run, load, context, storage, byId, timers, frames, notices, documentEvents,
        advanceDay() { now += 86400000; },
        failWrites() { context.localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; },
        fireTimer(id) { const task = timers.get(id); timers.delete(id); task.fn(); }
    };
}

function twoRecords(f) {
    f.run(`var older = saveToHistory('工作', gua, '111111', lines, change, {date:'2020/1/1 12:00:00',method:'coin'});
        var newer = saveToHistory('工作', gua, '111111', lines, change, {method:'bazi'});`);
}
function configureAi(f, extra = '') {
    f.run(`var settings = loadSettings(); settings.ai.enabled = true;
        Object.assign(settings.ai.profiles[0], {baseUrl:'https://invalid.example/v1',apiKey:'test-only',model:'test',prompt:'{time}|{method}|{readingTime}'});
        ${extra} saveSettings(settings);`);
}

test('all 4096 line combinations retain correct transformations and valid main readings', () => {
    const f = fixture();
    assert.equal(f.run('Object.keys(GUA_LOOKUP).length'), 64);
    assert.equal(f.run(`(()=>{for(let n=0;n<4096;n++){
        const a=Array.from({length:6},(_,i)=>6+((n>>(2*i))&3));
        const b=a.map(x=>x%2?'1':'0').reverse().join('');
        const c=calculateChangeGua(a,b);
        if(c.changeBinary!==a.map(x=>x===6||x===7?'1':'0').reverse().join(''))return false;
        if(!getMainReading(lookupGua(b),c).text)return false;
    }return true})()`), true);
});

test('AI persists by ID, even when old and new readings have identical content', () => {
    const f = fixture(); twoRecords(f);
    f.run(`persistAiReading('old answer',older);persistAiReading('new answer',newer);`);
    assert.equal(f.run('readHistorySafe().find(h=>h.id===older).aiReading'), 'old answer');
    assert.equal(f.run('readHistorySafe().find(h=>h.id===newer).aiReading'), 'new answer');
});

test('deleted or unsaved AI target never falls back to a similar record', () => {
    const f = fixture(); twoRecords(f);
    f.run(`localStorage.setItem('divinationHistory',JSON.stringify(readHistorySafe().filter(h=>h.id!==older)));
        persistAiReading('deleted target',older);persistAiReading('unsaved target',null);`);
    assert.equal(f.run('readHistorySafe()[0].aiReading'), undefined);
});

test('AI save errors notify without changing stored reading', () => {
    const f = fixture(); twoRecords(f); f.failWrites();
    f.run(`persistAiReading('answer',older);`);
    assert.equal(f.run('readHistorySafe().find(h=>h.id===older).aiReading'), undefined);
    assert.match(f.notices.at(-1)[0], /没能存进牌册/);
});

test('legacy records retain a stable ID and use their saved date and unknown method', () => {
    const f = fixture();
    f.run(`localStorage.setItem('divinationHistory',JSON.stringify([{question:'old',binary:'111111',date:'2020/1/1 12:00:00'}]));
        var legacy = readHistorySafe()[0];var renderArgs; renderResult=(...args)=>renderArgs=args;toggleHistory=()=>{};
        loadHistoryItem(legacy.id);`);
    assert.equal(f.run('renderArgs[7].historyId'), f.run('legacy.id'));
    assert.equal(f.run(`buildAiContext(gua,change,'old',renderArgs[7]).time`), '2020/1/1 12:00:00');
    assert.match(f.run(`buildAiContext(gua,change,'old',renderArgs[7]).method`), /未知/);
});

test('the copied AI prompt carries the whole reading, filled into the same prompt the site uses', () => {
    const f = fixture();
    const p = f.run(`(() => { const lines = [9,7,8,7,7,8]; const bin = lines.map(n => (n === 7 || n === 9) ? '1' : '0').reverse().join('');
        return buildAiPrompt(lookupGua(bin), calculateChangeGua(lines, bin), '这次换工作合适吗', { date: '2026/11/26' }); })()`);
    assert.match(p, /【所问】这次换工作合适吗/);
    assert.match(p, /【起卦】2026\/11\/26\n/);
    assert.match(p, /【本卦】兑为泽（上兑下兑）\n卦辞：亨，利贞。\n象曰：丽泽，兑；君子以朋友讲习。/);
    assert.match(p, /初九：和兑，吉。（动）\n九二：孚兑，吉，悔亡。\n/);
    assert.match(p, /【之卦】泽水困（上兑下坎）\n卦辞：亨，贞，大人吉，无咎。有言不信。/);
    assert.match(p, /【主断】只有初九一爻动，看本卦这一爻的爻辞：本卦《兑为泽》初九「和兑，吉。」/);
    assert.doesNotMatch(p, /\{\w+\}|未知/);
    // 没写问题、没记起卦方式、没有动爻：这些行整行不写
    const still = f.run(`buildAiReadingBlock(lookupGua('000000'), calculateChangeGua([8,8,8,8,8,8], '000000'), '', {})`);
    assert.match(still, /^【本卦】坤为地/);
    assert.doesNotMatch(still, /【所问】|【起卦】|【之卦】|（动）/);
    assert.match(still, /【主断】没有动爻，看本卦的卦辞：本卦《坤为地》卦辞「/);
});

test('saved history metadata, not current settings, reaches AI request and retry', async () => {
    const f = fixture(); twoRecords(f); configureAi(f, `settings.method='bazi';`);
    const prompts = [];
    f.context.fetch = async (_, options) => {
        prompts.push(JSON.parse(options.body).messages[0].content);
        if (prompts.length === 1) return { ok: false, status: 503, text: async () => 'retry' };
        return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ choices: [{ message: { content: 'retried answer' } }] }) };
    };
    f.run(`toggleHistory=()=>{};loadHistoryItem(older);`);
    await f.byId('aiRunBtn').fire('click');
    await new Promise(resolve => setImmediate(resolve));
    await f.byId('aiRetryBtn').fire('click');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(prompts.length, 2);
    assert.ok(prompts.every(p => p.startsWith('2020/1/1 12:00:00|铜钱起卦（三枚铜钱掷六次）|')));
    assert.equal(f.run('readHistorySafe().find(h=>h.id===older).aiReading'), 'retried answer');
    assert.equal(f.run('readHistorySafe().find(h=>h.id===newer).aiReading'), undefined);
});

test('live divination saves its start snapshot and ID before rendering', async () => {
    const f = fixture();
    await f.run(`(async()=>{
        showInvocation=async()=>{const s=loadSettings();s.method='bazi';saveSettings(s)};
        window.matchMedia=()=>({matches:true});
        var originalRender=renderResult;
        renderResult=(...args)=>{globalThis.rendered=args;globalThis.storedAtRender=readHistorySafe()[0]};
        await divine();
    })()`);
    assert.equal(f.run('rendered[7].historyId'), f.run('storedAtRender.id'));
    assert.equal(f.run('storedAtRender.method'), 'coin');
    assert.equal(f.run('storedAtRender.createdAt'), f.run('rendered[7].createdAt'));
    assert.equal(f.run('_divineRunning'), false);
});

test('history storage failure still renders result without any AI persistence target', async () => {
    const f = fixture(); f.failWrites();
    await f.run(`showInvocation=async()=>{};window.matchMedia=()=>({matches:true});
        renderResult=(...args)=>globalThis.rendered=args;divine();`);
    assert.equal(f.run('rendered[7].historyId'), null);
    assert.equal(f.run('_divineRunning'), false);
});

test('auto-run uses the newly saved record and ignores an identical older record', async () => {
    const f = fixture(); twoRecords(f); configureAi(f, 'settings.ai.autoRun=true;');
    let idAtRequest;
    f.context.fetch = async () => {
        idAtRequest = f.run('readHistorySafe()[0].id');
        return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ choices: [{ message: { content: 'automatic answer' } }] }) };
    };
    f.byId('question').value = '工作';
    await f.run(`showInvocation=async()=>{};window.matchMedia=()=>({matches:true});generateHexagram=()=>lines;divine();`);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.run('readHistorySafe()[0].id'), idAtRequest);
    assert.equal(f.run('readHistorySafe()[0].aiReading'), 'automatic answer');
    assert.equal(f.run('readHistorySafe().find(h=>h.id===newer).aiReading'), undefined);
});

test('successful settings and profile changes still persist and report success', async () => {
    const f = fixture();
    assert.equal(f.run(`saveSetting('showDaily',false)`), true);
    assert.equal(f.run('loadSettings().showDaily'), false);
    assert.equal(f.byId('dailyGua').style.display, 'none');
    f.byId('aiProfileName').value = 'first'; f.byId('aiApiKey').value = 'first-test-key';
    assert.equal(f.run('saveAiConfig()'), true);
    assert.match(f.byId('aiStatus').textContent, /已保存/);
    f.run('newAiProfile()');
    assert.equal(f.run('loadSettings().ai.activeProfile'), 1);
    f.byId('aiApiKey').value = 'second-test-key'; f.run('switchAiProfile(0)');
    assert.equal(f.byId('aiApiKey').value, 'first-test-key');
    assert.equal(f.run('loadSettings().ai.profiles[1].apiKey'), 'second-test-key');
    await f.run('showConfirm=async()=>true;deleteAiProfile();Promise.resolve();');
    assert.equal(f.run('loadSettings().ai.profiles.length'), 1);
    assert.equal(f.byId('aiApiKey').value, 'second-test-key');
});

test('history click during the casting phase is blocked, casting can still finish', async () => {
    const f = fixture(); twoRecords(f);
    await f.run(`(async()=>{
        sleep=()=>Promise.resolve();showInvocation=async()=>{};
        const cast=HexRitual.prototype.actCast;
        let ready;const casting=new Promise(r=>ready=r);
        HexRitual.prototype.actCast=function(){globalThis.activeRitual=this;const p=cast.call(this);ready();return p};
        renderResult=(...args)=>globalThis.rendered=args;toggleHistory=()=>{};
        globalThis.pendingDivine=divine();await casting;
        loadHistoryItem(older);
    })()`);
    assert.equal(f.run('typeof rendered'), 'undefined');
    assert.equal(f.run('_divineRunning'), true);
    assert.match(f.notices.at(-1)[0], /卦还没起完/);
    await f.run(`(async()=>{for(let i=0;i<6;i++) await activeRitual._castHandler(); await pendingDivine;})()`);
    assert.equal(f.run('_divineRunning'), false);
    assert.equal(f.byId('divineBtn').disabled, false);
    assert.equal(f.run('activeRitual.cast'), 6);
    f.run('loadHistoryItem(older)');
    assert.equal(f.run('rendered[7].historyId'), f.run('older'));
});

test('a rejected cancellation lets casting finish and a confirmed cancellation never saves or reports', async () => {
    const f = fixture();
    f.byId('question').value = '这件事接下来如何处理';
    await f.run(`(async () => {
        showInvocation = async () => {};
        let finishRitual, startRitual, answer;
        HexRitual.prototype.run = function() {
            return new Promise(resolve => { finishRitual = resolve; startRitual(this); });
        };
        showConfirm = () => new Promise(resolve => { answer = resolve; });
        globalThis.renderCount = 0;
        globalThis.reportCount = 0;
        renderResult = () => { renderCount++; };
        globalThis.reportReading = () => { reportCount++; };

        const firstStart = new Promise(resolve => { startRitual = resolve; });
        const first = divine();
        const firstRitual = await firstStart;
        const declined = requestDivinationCancel();
        finishRitual();
        await Promise.resolve();
        globalThis.savedBeforeAnswer = readHistorySafe().length;
        answer(false);
        await declined;
        await first;
        globalThis.firstWasAborted = firstRitual.dead;

        const secondStart = new Promise(resolve => { startRitual = resolve; });
        const second = divine();
        const secondRitual = await secondStart;
        const confirmed = requestDivinationCancel();
        answer(true);
        await confirmed;
        await second;
        finishRitual();
        globalThis.secondWasAborted = secondRitual.dead;
    })()`);
    assert.equal(f.run('savedBeforeAnswer'), 0);
    assert.equal(f.run('firstWasAborted'), false);
    assert.equal(f.run('secondWasAborted'), true);
    assert.equal(f.run('readHistorySafe().length'), 1);
    assert.equal(f.run('renderCount'), 1);
    assert.equal(f.run('reportCount'), 1);
    assert.equal(f.run('_divineRunning'), false);
    assert.equal(f.byId('question').value, '这件事接下来如何处理');
    assert.equal(f.byId('divineBtn').disabled, false);
});

test('a new natal reading preserves a previous question in the form and excludes it from the result and archive', async () => {
    const f = fixture();
    f.byId('question').value = '先前的问题';
    await f.run(`(async () => {
        const settings = loadSettings();
        settings.method = 'natal';
        settings.bazi = { year: 1990, month: 6, day: 10, hour: 4 };
        saveSettings(settings);
        applySettings(settings);
        showInvocation = async () => {};
        window.matchMedia = () => ({ matches: true });
        await divine();
    })()`);
    assert.equal(f.byId('qFlip').hidden, true);
    assert.equal(f.byId('question').value, '先前的问题');
    assert.match(f.byId('resultArea').innerHTML, /<h1 class="sr-only">本命卦<\/h1>/);
    assert.doesNotMatch(f.byId('resultArea').innerHTML, /先前的问题|id="linkWithQ"/);
    assert.equal(f.run('readHistorySafe()[0].question'), '');
});

test('browser back dismisses the active sheet and leaves its underlying panel available', async () => {
    const f = fixture();
    f.load('js/theme.js');
    const archive = f.byId('historyPanel');
    const detail = f.byId('testDetail');
    archive.id = 'historyPanel';
    f.byId('linkPanel').hidden = true;
    archive.classList.add('show');
    detail.classList.add('show');
    f.context.document.querySelector = selector => selector === '.detail-overlay' ? detail : null;
    f.context.queueMicrotask = queueMicrotask;
    f.context.dismissTopDialog = dialog => {
        assert.equal(dialog, detail);
        // The close animation still has the show class until its fade-out starts.
        dialog._dismissed = true;
        f.run('syncDialogLock()');
    };
    await f.run(`
        _navigation = { root: 'home', path: ['home', 'historyPanel', 'gua-detail'], moving: false, pending: false };
        applyAppNavigation({ state: { tianyanPath: ['home', 'historyPanel'] } });
    `);
    assert.equal(detail.inert, true);
    assert.equal(archive.inert, false);
    assert.equal(f.run('getActiveDialog().id'), 'historyPanel');
    assert.equal(f.run('_navigation.path.join(",")'), 'home,historyPanel');
});

test('each cast keeps exactly the hexagrams that match every line so far', () => {
    const f = fixture();
    assert.equal(f.run(`(()=>{for(let v=0;v<64;v++){
        const lines=linesFromShao(v);
        const bin=lines.map(x=>x%2?'1':'0').reverse().join('');
        if(shaoValue(bin)!==v) return 'roundtrip '+v;
        if(lookupGua(bin)[0]!==lookupGua(bin)[0]) return 'lookup';
        let alive=[...Array(64).keys()];
        for(let i=0;i<6;i++){alive=alive.filter(u=>shaoBit(u,i)===shaoBit(v,i)); if(alive.length!==64>>(i+1)) return 'count '+v+' '+i;}
        if(alive[0]!==v) return 'survivor '+v;
    }return 'ok'})()`), 'ok');
    assert.equal(f.run("shaoValue('111111')"), 63);
    assert.equal(f.run("TRIGRAM_BY_VALUE[shaoValue(TRIGRAM_TO_BINARY['☵']+TRIGRAM_TO_BINARY['☳'])>>3]"), '震');
});

test('main reading exposes its source lines for every one of the 4,096 casts', () => {
    const f = fixture();
    const bad = f.run(`(()=>{let bad=0;for(let n=0;n<4096;n++){const l=[];let x=n;for(let i=0;i<6;i++){l.push([6,7,8,9][x%4]);x=Math.floor(x/4)}
        const b=l.map(v=>(v===7||v===9)?'1':'0').reverse().join('');const c=calculateChangeGua(l,b);const m=getMainReading(lookupGua(b),c);
        const want=c.changingYaos.length===3?2:1;
        if(!m.how||m.lines.length!==want||m.lines.some(x=>!x.text||!x.from||x.text.includes('：')||!m.text.includes(x.text)))bad++}return bad})()`);
    assert.equal(bad, 0);
    const two = f.run(`(()=>{const l=[7,7,9,7,7,9];const c=calculateChangeGua(l,'111111');return getMainReading(lookupGua('111111'),c).lines[0]})()`);
    assert.equal(two.text, '亢龙有悔。');
    assert.equal(two.from, '本卦《乾为天》上九');
});

test('hexagram readings are plain prose, not the old fortune-teller template', () => {
    const f = fixture();
    assert.equal(f.run(`GUA.filter(g=>/^此卦为|之象。|运势/.test(g[4])||!g[4].endsWith('。')||g[4].length<40).length`), 0);
});

test('the bundled display-font subset covers every hexagram name, judgement, line text and page label', () => {
    const fs = require('node:fs'), path = require('node:path');
    const root = path.join(__dirname, '..');
    const [included, absent = ''] = fs.readFileSync(path.join(root, 'fonts/ZCOOLXiaoWei-subset.chars.txt'), 'utf8').split('\n');
    const known = new Set([...included, ...absent]);
    const f = fixture();
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const text = f.run(`GUA.map(g=>g[0]+g[1]+g[3]).join('')`) + html;
    const fresh = [...new Set([...text].filter(ch => ch.codePointAt(0) > 0x7f && !/\s/.test(ch) && !known.has(ch)))];
    assert.deepEqual(fresh, [], '改了文案后请重新运行 tools/subset-font.py');
    assert.ok(fs.statSync(path.join(root, 'fonts/ZCOOLXiaoWei-subset.woff2')).size > 50000);
});

test('the bundled body-font subset covers every text on the page, and nothing loads from Google Fonts', () => {
    const fs = require('node:fs'), path = require('node:path');
    const root = path.join(__dirname, '..');
    const [included, absent = ''] = fs.readFileSync(path.join(root, 'fonts/NotoSerifSC-subset.chars.txt'), 'utf8').split('\n');
    const known = new Set([...included, ...absent]);
    const f = fixture();
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const text = f.run(`GUA.map(g=>g.join('')).join('') + Object.values(DA_XIANG).join('')`) + html.replace(/<!--[\s\S]*?-->/g, '');
    const fresh = [...new Set([...text].filter(ch => ch.codePointAt(0) > 0x7f && !/\s/.test(ch) && !known.has(ch)))];
    assert.deepEqual(fresh, [], '改了文案后请重新运行 tools/subset-text-font.py');
    assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/);
    const ext = fs.readFileSync(path.join(root, 'fonts/NotoSerifSC-ext.css'), 'utf8');
    const range = /unicode-range:\s*([^;]+);/.exec(ext);
    assert.ok(range, '扩展字库要按 unicode-range 声明，不然每次都会下载');
    // 扩展那份不能和常用那份重叠，否则浏览器会为本站自己的字也去下载扩展字库
    const inRange = cp => range[1].split(',').some(r => { const [a, b = a] = r.trim().slice(2).split('-').map(h => parseInt(h, 16)); return cp >= a && cp <= b; });
    assert.deepEqual([...included].filter(ch => inRange(ch.codePointAt(0))), []);
    assert.ok(inRange('您'.codePointAt(0)), '常用字应该在扩展字库里');
});

test('day stem-branch, clash animal and benming year follow the almanac', () => {
    const f = fixture();
    // 2000-01-01 戊午日，2024-02-10（甲辰年春节）甲辰日
    assert.equal(f.run(`ganZhiDay(new Date(2000, 0, 1))`), '戊午');
    assert.equal(f.run(`ganZhiDay(new Date(2024, 1, 10))`), '甲辰');
    const html = f.run(`dailyAlmanacHtml(new Date(2024, 1, 10))`);
    assert.match(html, /甲辰日/);
    assert.match(html, /冲狗/);          // 辰戌相冲
    assert.match(html, /<svg/);          // 配了生肖线稿
    assert.doesNotMatch(html, /本命年/);  // 没填生辰
    // 1990 年（庚午，马）出生，2026 年丙午是本命年；2025 年不是；出生前的春节前后按农历年算
    f.run(`localStorage.setItem('tianyan_settings', JSON.stringify({ method: 'bazi', bazi: { year: 1990, month: 5, day: 1, hour: 3 } }))`);
    assert.equal(f.run(`benmingZhi(new Date(2026, 10, 23))`), 6);
    assert.equal(f.run(`benmingZhi(new Date(2025, 10, 23))`), -1);
    assert.equal(f.run(`benmingZhi(new Date(2026, 0, 20))`), -1);   // 2026 年春节前还是乙巳年
    assert.match(f.run(`dailyAlmanacHtml(new Date(2026, 10, 23))`), /本命年/);
    // 起卦签落款写起卦那年的干支和生肖
    assert.match(f.run(`shareCardYear(2026)`), /丙午年/);
    assert.match(f.run(`shareCardYear(2026)`), /data:image\/svg\+xml/);
});

test('every judgement and line has a plain reading, and the main reading carries the one it reads', () => {
    const f = fixture();
    // 六十四卦都有卦辞白话和六条爻辞白话，乾坤另有用九、用六
    assert.equal(f.run(`GUA.filter(g => GUA_PLAIN[g[0]] && GUA_PLAIN[g[0]].ci && GUA_PLAIN[g[0]].yao.length === 6 && GUA_PLAIN[g[0]].yao.every(Boolean)).length`), 64);
    assert.ok(f.run(`YONG_PLAIN['乾为天'] && YONG_PLAIN['坤为地']`));
    const plainOf = (bin, lines) => JSON.parse(f.run(`JSON.stringify(getMainReading(lookupGua('${bin}'), calculateChangeGua(${JSON.stringify(lines)}, '${bin}')).lines.map(l => l.plain))`));
    // 坤卦只有六三动：读本卦六三的白话
    assert.deepEqual(plainOf('000000', [8,8,6,8,8,8]), [f.run(`GUA_PLAIN['坤为地'].yao[2]`)]);
    // 没有动爻：读本卦卦辞的白话
    assert.deepEqual(plainOf('111111', [7,7,7,7,7,7]), [f.run(`GUA_PLAIN['乾为天'].ci`)]);
    // 乾卦六爻全动：读用九的白话
    assert.deepEqual(plainOf('111111', [9,9,9,9,9,9]), [f.run(`YONG_PLAIN['乾为天']`)]);
    // 三爻动：本卦、之卦两句卦辞各带白话
    assert.equal(plainOf('111111', [9,9,9,7,7,7]).filter(Boolean).length, 2);
    // 起卦签从末尾取整句，取到能单独读懂为止
    assert.match(f.run(`shareCardPlain([{ plain: GUA_PLAIN['乾为天'].yao[0] }], '')`), /先沉住气，别急着出头。/);
    assert.equal(f.run(`shareCardPick('前面一句。不过后面接着说。')`), '前面一句。不过后面接着说。');
    assert.equal(f.run(`shareCardPick('前面一句。这时候先等等。')`), '这时候先等等。');
    // 每一条白话都要印得出来，而且开头不能是接着上文的字
    const bad = JSON.parse(f.run(`JSON.stringify(Object.values(GUA_PLAIN).flatMap(p => [p.ci, ...p.yao]).concat(Object.values(YONG_PLAIN))
        .map(t => [t, shareCardPick(t)]).filter(([t, s]) => !s || (s !== t && SHARE_PLAIN_DANGLING.test(s.split(/(?<=[。？！])/)[0]) && !SHARE_PLAIN_STANDALONE.test(s))).map(([t]) => t))`));
    assert.deepEqual(bad, []);
    assert.equal(f.run(`shareCardPlain([{ plain: GUA_PLAIN['乾为天'].yao[0] }], ' xl')`), '');
    assert.equal(f.run(`shareCardPlain([{ plain: 'a。b。' }, { plain: 'c。' }], '')`), '');
});

test('ritual pace defaults to the full ceremony and remembers the chosen pace', () => {
    const f = fixture();
    assert.equal(f.run('loadSettings().ritual'), 'full');
    assert.equal(f.run(`saveSetting('ritual', 'quick')`), true);
    assert.equal(f.run('loadSettings().ritual'), 'quick');
    // 生辰起卦的过程单独存，不跟着掷钱那一项变
    assert.equal(f.run('loadSettings().ritualBazi'), 'full');
    assert.equal(f.run(`saveSetting('ritualBazi', 'none')`), true);
    assert.equal(f.run('loadSettings().ritual + "/" + loadSettings().ritualBazi'), 'quick/none');
    assert.equal(f.run(`new HexRitual({}, GUA[0], [7,7,7,7,7,7], { changingYaos: [] }, 'coin', 'quick').quick`), true);
    assert.equal(f.run(`new HexRitual({}, GUA[0], [7,7,7,7,7,7], { changingYaos: [] }, 'coin').quick`), false);
});

test('on the circular chart every cast leaves one unbroken arc, halving down to a single hexagram', () => {
    const f = fixture();
    // 圆图上的位置：与 cosmos.js 的 angle() 同一套次序（乾在正上，两侧各三十二卦向下）
    const bad = f.run(`(()=>{const pos=v=>v>=32?-((63-v)+.5):((31-v)+.5);let bad=0;
        for(let target=0;target<64;target++){let alive=[...Array(64).keys()];
            for(let i=0;i<6;i++){alive=alive.filter(v=>shaoBit(v,i)===shaoBit(target,i));
                const p=alive.map(pos).sort((a,b)=>a-b);
                if(alive.length!==(64>>(i+1))||p[p.length-1]-p[0]!==alive.length-1)bad++}
            if(alive.length!==1||alive[0]!==target)bad++}
        return bad})()`);
    assert.equal(bad, 0);
});

test('the result page records the six line values the share card draws from', () => {
    const f = fixture();
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../js/share.js'), 'utf8');
    // 分享图不再从页面元素的样子反推阴阳（那样页面一改版，卦就画错）
    assert.equal(/yao-line/.test(src), false);
    f.run(`(()=>{const l=[7,7,9,7,6,7];const b=l.map(v=>(v===7||v===9)?'1':'0').reverse().join('');
        renderResult(lookupGua(b),l,calculateChangeGua(l,b),'测',b,null,null,{method:'coin'})})()`);
    assert.equal(f.run(`document.getElementById('resultArea').dataset.lines`), '779767');
});

test('every ?v= cache key matches the file it points to (run tools/stamp-versions.py after editing)', () => {
    const crypto = require('node:crypto');
    const stale = [];
    for (const rel of ['style.css', 'index.html', 'fonts/NotoSerifSC-ext.css']) {
        const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        for (const m of text.matchAll(/(?:src|href)="([\w./-]+)\?v=([\w-]*)"|url\("([\w./-]+)\?v=([\w-]*)"/g)) {
            const file = m[1] || m[3], v = m[2] || m[4];
            const want = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, path.dirname(rel), file))).digest('hex').slice(0, 8);
            if (v !== want) stale.push(`${rel}: ${file}`);
        }
    }
    assert.deepEqual(stale, []);
});

test('judgements and line texts are the full received text, punctuated', () => {
    const f = fixture();
    // 卦辞、爻辞都以句号或问号收尾（不再是截短的几个字）；每卦六条，每条带爻题
    assert.equal(f.run(`GUA.filter(g => !/[。？]$/.test(g[1])).length`), 0);
    assert.equal(f.run(`GUA.filter(g => g[3].split('|').length !== 6 || g[3].split('|').some(y => !/^[初上]?[九六][二三四五]?：.+[。？]$/.test(y))).length`), 0);
    // 抽几条对原文：旧数据里装反、写错的几处
    assert.equal(f.run(`GUA.find(g => g[0] === '火天大有')[3].split('|')[0]`), '初九：无交害，匪咎，艰则无咎。');
    assert.equal(f.run(`GUA.find(g => g[0] === '雷水解')[3].split('|')[0]`), '初六：无咎。');
    assert.equal(f.run(`GUA.find(g => g[0] === '艮为山')[1]`), '艮其背，不获其身；行其庭，不见其人，无咎。');
});

test('daily detail always opens the visible snapshot', () => {
    const f = fixture();
    f.run(`renderDailyGua();var shown=getDailyGua()[0];showGuaDetail=g=>globalThis.clicked=g[0];
        getDailyGua=()=>GUA.find(g=>g[0]!==shown);document.getElementById('dailyGua').onclick();`);
    assert.equal(f.run('clicked'), f.run('shown'));
});

function setBirthForm(f) {
    for (const [id, value] of Object.entries({ baziYear: '1990', baziMonth: '1', baziDay: '1', baziHour: '0' })) f.byId(id).value = value;
}

test('birth save refreshes daily display and its matching detail', () => {
    const f = fixture(); setBirthForm(f);
    f.run(`renderDailyGua();saveBazi();showGuaDetail=g=>globalThis.clicked=g[0];document.getElementById('dailyGua').onclick();`);
    assert.equal(f.run('clicked'), f.run('getDailyGua()[0]'));
    assert.ok(f.byId('dailyGua').innerHTML.includes(f.run('clicked')));
});

test('with a saved birth the daily hexagram does not loop through 8 hexagrams within a lunar month', () => {
    const f = fixture(); setBirthForm(f);
    f.run('saveBazi()');
    assert.notEqual(f.run('loadSettings().bazi'), null);
    // 2026-11-09 是农历十月初一，往后 29 天同属一个农历月
    const month = f.run(`Array.from({length: 29}, (_, i) => getDailyGua(new Date(2026, 10, 9 + i))[0])`);
    assert.ok(new Set(month).size > 16, 'distinct in one lunar month: ' + new Set(month).size);
    assert.ok(month.some((g, i) => i >= 8 && g !== month[i - 8]), 'must not repeat every 8 days');
    const year = f.run(`new Set(Array.from({length: 730}, (_, i) => getDailyGua(new Date(2026, 0, 1 + i))[0])).size`);
    assert.equal(year, 64);
    assert.equal(f.run('getDailyGua(new Date(2026, 10, 10))[0] === getDailyGua(new Date(2026, 10, 10))[0]'), true);
});

test('daily refresh is skipped on same day and occurs when date changes', () => {
    const f = fixture();
    f.run(`renderDailyGua();var count=0;var renderDailyOriginal=renderDailyGua;
        renderDailyGua=(...args)=>{count++;renderDailyOriginal(...args)};refreshDailyGuaIfNeeded();`);
    assert.equal(f.run('count'), 0);
    f.advanceDay(); f.run('refreshDailyGuaIfNeeded();refreshDailyGuaIfNeeded()');
    assert.equal(f.run('count'), 1);
});

test('failed birth save reports error, preserves form and does not refresh daily display', () => {
    const f = fixture(); setBirthForm(f); f.failWrites();
    f.run(`var refreshes=0;renderDailyGua=()=>refreshes++;saveBazi();`);
    assert.match(f.byId('baziStatus').textContent, /保存失败/);
    assert.equal(f.byId('baziYear').value, '1990');
    assert.equal(f.run('loadSettings().bazi'), null);
    assert.equal(f.run('refreshes'), 0);
});

test('failed AI save keeps edits and connection test makes no request', async () => {
    const f = fixture(); configureAi(f); f.byId('aiApiKey').value = 'unsaved-edit'; f.failWrites();
    let calls = 0; f.context.fetch = () => { calls++; throw new Error('Must not request'); };
    assert.equal(f.run('saveAiConfig()'), false);
    await f.run('testAiConnection()');
    assert.equal(calls, 0);
    assert.equal(f.byId('aiApiKey').value, 'unsaved-edit');
    assert.match(f.byId('aiStatus').textContent, /保存失败/);
});

test('failed profile switch, create and delete leave stored profiles and edits intact', async () => {
    const f = fixture(); configureAi(f, `settings.ai.profiles.push(makeAiProfile('second',{}));`);
    f.byId('aiApiKey').value = 'unsaved-edit'; f.failWrites();
    f.run('switchAiProfile(1)');
    assert.equal(f.byId('aiProfileSelect').value, '0');
    assert.equal(f.run('loadSettings().ai.activeProfile'), 0);
    f.run('newAiProfile()');
    assert.equal(f.run('loadSettings().ai.profiles.length'), 2);
    await f.run('showConfirm=async()=>true;deleteAiProfile();Promise.resolve();');
    assert.equal(f.run('loadSettings().ai.profiles.length'), 2);
    assert.equal(f.byId('aiApiKey').value, 'unsaved-edit');
    assert.match(f.byId('aiStatus').textContent, /删除失败/);
});

test('startup survives unavailable local storage; failed switches revert without clearing forms', async () => {
    const f = fixture();
    f.context.localStorage.getItem = () => { throw new Error('SecurityError'); }; f.failWrites();
    f.load('js/main.js');
    for (const fn of f.documentEvents.get('DOMContentLoaded')) fn();
    f.byId('aiApiKey').value = 'keep-this';
    f.byId('settingMethod').value = 'bazi'; await f.byId('settingMethod').fire('change');
    assert.equal(f.byId('settingMethod').value, 'coin');
    f.byId('settingDaily').checked = false; await f.byId('settingDaily').fire('change');
    assert.equal(f.byId('settingDaily').checked, true);
    for (const id of ['settingAiEnabled', 'settingAiAuto']) {
        f.byId(id).checked = true; await f.byId(id).fire('change'); assert.equal(f.byId(id).checked, false);
    }
    assert.equal(f.byId('aiApiKey').value, 'keep-this');
});

test('foreground visibility and minute timer both check for daily rollover', () => {
    const f = fixture(); f.load('js/main.js');
    for (const fn of f.documentEvents.get('DOMContentLoaded')) fn();
    f.run('var checks=0;refreshDailyGuaIfNeeded=()=>checks++');
    for (const fn of f.documentEvents.get('visibilitychange')) fn();
    for (const timer of f.timers.values()) if (timer.delay === 60000) timer.fn();
    assert.equal(f.run('checks'), 2);
});

test('card numbers follow the received (King Wen) sequence, not the binary array order', () => {
    const f = fixture();
    assert.equal(f.run("new Set(GUA.map(guaNumber)).size"), 64);
    assert.equal(f.run("guaOrdinal(lookupGua('111111'))"), '第一卦');
    assert.equal(f.run("guaOrdinal(GUA.find(g=>g[0]==='山风蛊'))"), '第十八卦');
    assert.equal(f.run("guaOrdinal(GUA.find(g=>g[0]==='火水未济'))"), '第六十四卦');
});

test('escHtml tolerates fields missing from old or hand-edited records', () => {
    const f = fixture();
    assert.equal(f.run(`escHtml(undefined) + '|' + escHtml(null) + '|' + escHtml('<a>')`), '||&lt;a&gt;');
});

test('the daily motto is the Great Image line of that day\'s hexagram', () => {
    const f = fixture();
    assert.equal(f.run('Object.keys(DA_XIANG).length'), 64);
    assert.equal(f.run('GUA.every(g => DA_XIANG[g[0]])'), true);
    for (let m = 0; m < 12; m++) {
        assert.equal(f.run(`getDailyMotto(new Date(2026, ${m}, 7)) === DA_XIANG[getDailyGua(new Date(2026, ${m}, 7))[0]]`), true);
    }
});

test('the frame marks today\'s day stem and the current two-hour period', () => {
    const f = fixture();
    // 2000-01-01 是戊午日；13:30 是未时
    assert.deepEqual(Array.from(f.run('frameNow(new Date(2000, 0, 1, 13, 30))')), [4, 7]);
    // 23:00 起算子时
    assert.equal(f.run('frameNow(new Date(2026, 10, 12, 23, 10))[1]'), 0);
});

test('without storage the daily seed stays the same for the whole page session', () => {
    const f = fixture();
    f.context.localStorage.getItem = () => { throw new Error('SecurityError'); };
    assert.equal(f.run('getUserSeed() === getUserSeed()'), true);
});

test('AI stream keeps the final event even when it has no trailing newline', async () => {
    const f = fixture();
    configureAi(f);
    const enc = new TextEncoder();
    const chunks = [
        enc.encode('data: {"choices":[{"delta":{"content":"甲"}}]}\n'),
        enc.encode('data: {"choices":[{"delta":{"content":"乙"}}]}')
    ];
    f.context.fetch = async () => {
        let i = 0;
        return {
            ok: true,
            headers: { get: () => 'text/event-stream' },
            body: { getReader: () => ({ read: async () => i < chunks.length ? { done: false, value: chunks[i++] } : { done: true } }) }
        };
    };
    const text = await f.run(`requestAiReading(gua, change, '问', document.getElementById('aiBody'), {})`);
    assert.equal(text, '甲乙');
});

test('AI streams stop at a split DONE marker even when the connection stays open', async () => {
    const f = fixture();
    configureAi(f);
    const enc = new TextEncoder();
    let canceled = false;
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"解读"}}]}\r\n\r\ndata: [DO'));
            controller.enqueue(enc.encode('NE]'));
        },
        cancel() { canceled = true; }
    });
    f.context.fetch = async () => ({ ok: true, headers: { get: () => 'text/event-stream' }, body });
    const text = await f.run(`requestAiReading(gua, change, '问', document.getElementById('aiBody'))`);
    assert.equal(text, '解读');
    assert.equal(canceled, true);
    assert.equal(body.locked, false);
});

test('an error reported in the middle of an AI stream is shown instead of being swallowed', async () => {
    const f = fixture();
    configureAi(f);
    const enc = new TextEncoder();
    const chunks = [enc.encode('data: {"error":{"message":"quota exceeded"}}\n')];
    f.context.fetch = async () => {
        let i = 0;
        return { ok: true, headers: { get: () => 'text/event-stream' },
            body: { getReader: () => ({ read: async () => i < chunks.length ? { done: false, value: chunks[i++] } : { done: true } }) } };
    };
    const body = f.byId('aiBody');
    const text = await f.run(`requestAiReading(gua, change, '问', document.getElementById('aiBody'), {})`);
    assert.equal(text, undefined);
    assert.match(body.innerHTML, /quota exceeded/);
    assert.match(body.innerHTML, /class="btn" id="aiRetryBtn"/);
});

test('AI stream errors retain partial text, stop reading, and allow retry without caching', async () => {
    const f = fixture();
    configureAi(f);
    const enc = new TextEncoder();
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"写了一半"}}]}\ndata: {"error":{"message":"quota exceeded"}}\n'));
        }
    });
    f.context.fetch = async () => ({ ok: true, headers: { get: () => 'text/event-stream' }, body });
    const text = await f.run(`runAiReading(gua, change, '问', document.getElementById('aiBody'), {historyId:'failed'})`);
    assert.equal(text, undefined);
    const result = f.byId('aiBody');
    assert.match(result.querySelector('.ai-reading-text').textContent, /写了一半[\s\S]*quota exceeded/);
    assert.equal(result.children.at(-1).id, 'aiRetryBtn');
    assert.equal(f.run(`_aiByRecord.has('failed')`), false);
    assert.equal(body.locked, false);
});

test('a shared result waits for an explicit AI request after its configuration becomes ready', async () => {
    for (const unconfigured of [false, true]) {
        const f = fixture();
        if (unconfigured) f.run(`setAiField('enabled', true)`);
        else configureAi(f, 'settings.ai.enabled = false; settings.ai.autoRun = true;');
        const retired = f.byId('previousAiBody');
        const current = f.byId('aiReadingBody');
        current.dispatchEvent = event => current.fire(event.type);
        f.context.Event = Event;
        f.run(`renderAiResult(gua, change, 'previous question', document.getElementById('previousAiBody'), null);
            renderResult(gua, lines, change, 'shared question', '111111', null, null, { shared: true });`);
        assert.equal(f.documentEvents.has('ai-config-saved'), false);
        let calls = 0;
        f.context.fetch = async () => {
            calls++;
            return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ choices: [{ message: { content: '解读' } }] }) };
        };
        if (unconfigured) {
            configureAi(f, 'settings.ai.autoRun = true;');
            f.run('emitAiConfigSaved()');
        } else {
            f.run(`setAiField('enabled', true)`);
        }
        assert.equal(calls, 0);
        assert.match(current.innerHTML, /id="aiRunBtn"/);
        assert.doesNotMatch(retired.innerHTML, /id="aiRunBtn"/);
        f.run(`setAiField('enabled', false)`);
        assert.match(current.innerHTML, /class="ai-copy-note"/);
        f.run(`setAiField('enabled', true)`);
        assert.match(current.innerHTML, /id="aiRunBtn"/);
        assert.equal(calls, 0);
        await f.byId('aiRunBtn').fire('click');
        assert.equal(calls, 1);
        assert.equal(current.querySelector('.ai-reading-text').textContent, '解读');
    }
});

test('AI connection tests require text and report a timeout while reading the body', async () => {
    const f = fixture();
    f.byId('aiBaseUrl').value = 'https://invalid.example/v1';
    f.byId('aiApiKey').value = 'test-only';
    f.byId('aiModel').value = 'test';
    f.context.AbortController = AbortController;
    f.context.fetch = async () => ({ ok: true, text: async () => '{"id":"request","object":"chat.completion"}' });
    await f.run('testAiConnection()');
    assert.match(f.byId('aiStatus').textContent, /没有返回测试内容/);
    f.context.fetch = async () => ({ ok: true, text: async () => '{"choices":[{"message":{"content":"通"}}]}' });
    await f.run('testAiConnection()');
    assert.equal(f.byId('aiStatus').textContent, '连接成功');
    f.context.fetch = async (_url, options) => ({
        ok: true,
        text: () => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
        }))
    });
    const pending = f.run('testAiConnection()');
    await new Promise(resolve => setImmediate(resolve));
    const [timer] = [...f.timers].find(([, task]) => task.delay === 15000);
    f.fireTimer(timer);
    await pending;
    assert.match(f.byId('aiStatus').textContent, /连接超时/);
});

test('a failed divination sends the chart back to the home circle', async () => {
    const f = fixture();
    const calls = [];
    f.context.Cosmos = { toCircle: () => calls.push('toCircle'), hide() {}, toDial() {} };
    await f.run(`showInvocation=async()=>{throw new Error('boom')};console.error=()=>{};divine();`);
    await new Promise(r => setImmediate(r));
    assert.deepEqual(calls, ['toCircle']);
});

test('profiles still holding the old default prompt move to the new one; edited prompts are kept', () => {
    const f = fixture();
    const legacy = f.run('LEGACY_AI_PROMPTS[0]');
    const ai = f.run(`ensureAiProfiles({ profiles: [{ name: 'a', prompt: LEGACY_AI_PROMPTS[0] }, { name: 'b', prompt: '我自己的提示词 {question}' }], activeProfile: 0 })`);
    assert.equal(ai.profiles[0].prompt, f.run('DEFAULT_AI_PROMPT'));
    assert.equal(ai.profiles[1].prompt, '我自己的提示词 {question}');
    assert.match(legacy, /变爻玄机/);
    assert.doesNotMatch(f.run('DEFAULT_AI_PROMPT'), /玄机|叩问/);
});

test('share card shows when the reading was cast, not when the image is made', () => {
    const f = fixture();
    const date = f.run(`var r = document.getElementById('resultArea');
        r.dataset.createdAt = new Date(2020, 0, 2, 3, 4).toISOString();
        r.dataset.lines = '777777';
        getCurrentGuaData().date`);
    assert.match(date, /2020/);
    assert.doesNotMatch(date, /2026/);
});

test('every line label (九/六) matches the hexagram bars', () => {
    const f = fixture();
    // 二进制串上爻在前：第 i 爻（自下而上）是 b[5 - i]
    const bad = f.run(`Object.keys(GUA_LOOKUP).flatMap(b => lookupGua(b)[3].split('|').map((y, i) =>
        (y.charAt(i === 0 || i === 5 ? 1 : 0) === '九') === (b[5 - i] === '1') ? null : lookupGua(b)[0] + ' ' + y).filter(Boolean))`);
    assert.deepEqual(Array.from(bad), []);
});

test('AI JSON reply without content offers a retry instead of saving a placeholder', async () => {
    const f = fixture();
    configureAi(f);
    f.context.fetch = async () => ({ ok: true, headers: { get: () => 'application/json' }, body: null, json: async () => ({ choices: [{ message: { content: '' } }] }) });
    const body = f.byId('aiBody');
    const text = await f.run(`requestAiReading(gua, change, '问', document.getElementById('aiBody'), {})`);
    assert.equal(text, undefined);
    assert.match(body.innerHTML, /ai-error/);
    assert.match(body.innerHTML, /aiRetryBtn/);
});

test('AI request that stops answering is aborted and offers a retry', async () => {
    const f = fixture();
    configureAi(f);
    f.context.AbortController = AbortController;
    f.context.fetch = (_, options) => new Promise((_, reject) => options.signal.addEventListener('abort', () => {
        const err = new Error('aborted'); err.name = 'AbortError'; reject(err);
    }));
    const body = f.byId('aiBody');
    const pending = f.run(`requestAiReading(gua, change, '问', document.getElementById('aiBody'), {})`);
    const [id] = [...f.timers].find(([, t]) => t.delay === 90000);
    f.fireTimer(id);
    assert.equal(await pending, undefined);
    assert.match(body.innerHTML, /90 秒没有回应/);
    assert.match(body.innerHTML, /aiRetryBtn/);
});

test('opening the archive reuses the drawn grid unless records, filter or day changed', () => {
    const f = fixture(); twoRecords(f);
    f.run(`var drawn = 0; var _ram = renderArchiveMap; renderArchiveMap = h => { drawn++; _ram(h); };`);
    f.byId('historyMap').childElementCount = 1;
    f.run('loadHistory()');
    assert.equal(f.run('drawn'), 1);
    f.run('loadHistory({ reuse: true })');
    assert.equal(f.run('drawn'), 1, 'nothing changed: keep the drawn archive');
    f.run(`saveToHistory('新的一卦', gua, '111111', lines, change, {method:'coin'})`);
    f.run('loadHistory({ reuse: true })');
    assert.equal(f.run('drawn'), 2, 'a new record redraws');
    f.advanceDay();
    f.run('loadHistory({ reuse: true })');
    assert.equal(f.run('drawn'), 3, '今天/昨天 labels move with the date');
    f.run('_archiveFilter = 63; loadHistory({ reuse: true })');
    assert.equal(f.run('drawn'), 4, 'a filter change redraws');
});

test('one record asks the AI only once per page session, even when reopened mid-request or without saving', async () => {
    const f = fixture();
    configureAi(f, 'settings.ai.saveToHistory=false;');
    let calls = 0, release;
    f.context.fetch = () => { calls++; return new Promise(r => { release = () => r({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ choices: [{ message: { content: '解读一次' } }] }) }); }); };
    const first = f.byId('aiFirst'), again = f.byId('aiAgain'), later = f.byId('aiLater');
    [first, again, later].forEach(el => { el.isConnected = true; });
    const ctx = '{ historyId: "rec-1" }';
    const p1 = f.run(`runAiReading(gua, change, '问', document.getElementById('aiFirst'), ${ctx})`);
    const p2 = f.run(`runAiReading(gua, change, '问', document.getElementById('aiAgain'), ${ctx})`);
    await new Promise(r => setImmediate(r));
    release();
    assert.equal(await p1, '解读一次');
    assert.equal(await p2, '解读一次');
    await f.run(`runAiReading(gua, change, '问', document.getElementById('aiLater'), ${ctx})`);
    await new Promise(r => setImmediate(r));
    assert.equal(calls, 1);
    assert.equal(again.querySelector('.ai-reading-text').textContent, '解读一次');
    assert.equal(later.querySelector('.ai-reading-text').textContent, '解读一次');
});

test('a failed AI request is not remembered, so the record can be asked again', async () => {
    const f = fixture();
    configureAi(f);
    let calls = 0;
    f.context.fetch = async () => { calls++; return { ok: false, status: 500, text: async () => 'down' }; };
    await f.run(`runAiReading(gua, change, '问', document.getElementById('aiBody'), { historyId: 'rec-2' })`);
    await f.run(`runAiReading(gua, change, '问', document.getElementById('aiBody'), { historyId: 'rec-2' })`);
    assert.equal(calls, 2);
});

test('a birth after 23:00 (late 子 hour) counts as 子 hour of the next day', () => {
    const f = fixture();
    const same = (a, b) => assert.deepEqual(JSON.parse(f.run(`JSON.stringify(birthNumbers(${a}))`)), JSON.parse(f.run(`JSON.stringify(birthNumbers(${b}))`)));
    same('{year:1990,month:3,day:3,hour:12}', '{year:1990,month:3,day:4,hour:0}');
    same('{year:2024,month:2,day:29,hour:12}', '{year:2024,month:3,day:1,hour:0}');
    same('{year:1999,month:12,day:31,hour:12}', '{year:2000,month:1,day:1,hour:0}');
    assert.notDeepEqual(JSON.parse(f.run('JSON.stringify(birthNumbers({year:1990,month:3,day:3,hour:12}))')), JSON.parse(f.run('JSON.stringify(birthNumbers({year:1990,month:3,day:3,hour:0}))')));
    assert.match(f.run('baziSummary({year:1990,month:3,day:3,hour:12})'), /子时（23点后，算作第二天）/);
});

test('term tips speak about the hexagram on screen, and the how line names the line it reads', () => {
    const f = fixture();
    const g = `GUA.find(x => x[0] === '风火家人')`;
    assert.match(f.run(`TIPS.shangxia(${g}, shaoValue(guaBinary(${g})))`), /上巽下离，巽为风、离为火，故名风火家人/);
    assert.match(f.run(`TIPS.guaxu(${g})`), /家人卦前面是明夷卦，后面是睽卦/);
    assert.match(f.run(`TIPS.guaxu(lookupGua('111111'))`), /乾卦排第一/);
    // 坤卦只有六三动：取法小字点名六三，六爻浮窗的例子落在同一爻
    const m = JSON.parse(f.run(`JSON.stringify(getMainReading(lookupGua('000000'), calculateChangeGua([8,8,6,8,8,8], '000000')))`));
    assert.equal(m.how, '只有六三一爻动，看本卦这一爻的爻辞。');
    assert.equal(m.at, 2);
    assert.match(f.run(`TIPS.liuyao([8,8,6,8,8,8], 2)`), /这一卦主断取六三，即自下第三爻（阴爻）/);
    // 浮窗标题取页面上的词本身，解释进 data-tip 并转义
    assert.equal(f.run(`term('本卦吉凶', '他说"吉"')`), '<span class="term" tabindex="0" data-tip="他说&quot;吉&quot;">本卦吉凶</span>');
    assert.match(f.run(`TIPS.yaotype(9, 'coin')`), /三枚都是背面/);
    assert.doesNotMatch(f.run(`TIPS.yaotype(9, 'bazi')`), /掷钱/);
});

test('a share link reopens the same reading, and the question only travels when asked to', () => {
    const f = fixture();
    f.context.URLSearchParams = URLSearchParams;
    const base = `'https://example.test/Divination/'`;
    const plain = f.run(`buildShareLink([9,7,7,8,6,7], { date: '2026/11/5 22:03:09', method: 'coin', base: ${base} })`);
    assert.equal(plain, 'https://example.test/Divination/?y=977867&d=20261105&m=c&from=share');
    const withQ = f.run(`buildShareLink([9,7,7,8,6,7], { question: '  年底换不换工作 ', method: 'bazi', base: ${base} })`);
    assert.match(withQ, /[?&]m=b&q=%E5%B9%B4/);
    const back = JSON.parse(f.run(`JSON.stringify(parseShareLink(${JSON.stringify(withQ.slice(withQ.indexOf('?')))}))`));
    assert.deepEqual(back, { lines: [9, 7, 7, 8, 6, 7], question: '年底换不换工作', date: '', method: 'bazi' });
    assert.equal(f.run(`parseShareLink('?y=97786&q=x')`), null);
    assert.equal(f.run(`parseShareLink('?y=9778a7')`), null);
    assert.equal(JSON.parse(f.run(`JSON.stringify(parseShareLink('?y=777777&d=2026115'))`)).date, '');
});

test('the paper share card keeps only the question, the hexagram and the main reading', () => {
    const f = fixture();
    const card = f.run(`(() => { const lines = [9,6,7,6,9,9]; const bin = lines.map(n => (n === 7 || n === 9) ? '1' : '0').reverse().join('');
        const gua = lookupGua(bin), change = calculateChangeGua(lines, bin);
        return createShareCard({ gua, change, main: getMainReading(gua, change), hexagramLines: lines, question: '家里人总吵架', date: '2026/11/11', createdAt: '' }, true); })()`);
    assert.match(card, /class="sc-ask-q">家里人总吵架</);
    assert.match(card, /五爻动/);
    assert.equal((card.match(/class="sc-bar yin/g) || []).length, 2);
    assert.equal((card.match(/class="sc-bar[^"]*moving/g) || []).length, 5);
    // 主断按小句包块，换行只落在标点后
    assert.match(card, /<span class="cl">不恒其德<span class="pu">，<\/span><\/span><span class="cl">或承之羞/);
    assert.doesNotMatch(card, /sc-reading|sc-seal|sc-ring/);
    assert.match(card, /<div class="sc-site">guashen\.xyz<\/div>/);
    const blank = f.run(`(() => { const lines = [8,8,8,8,8,8]; const gua = lookupGua('000000'), change = calculateChangeGua(lines, '000000');
        return createShareCard({ gua, change, main: getMainReading(gua, change), hexagramLines: lines, question: '不应公开的所问', date: '', createdAt: '' }); })()`);
    assert.match(blank, /sc-ask-q blank">心中所念/);
    assert.doesNotMatch(blank, /不应公开的所问/);
    assert.match(blank, /没有动爻/);
});

test('admin stats bucket by Beijing day and hour, and compare against the matching previous span', () => {
    const { buildStats } = require(path.join(ROOT, 'cloudfunctions/adminStats/stats.js'));
    const at = s => new Date(s);
    const visits = [
        { created_at: at('2026-03-09T08:30:00+08:00'), uid: 'a', source: '', ref: '', ua: 'Mozilla/5.0 (iPhone)' },     // 上一段（截到同一钟点 09:00 之前）
        { created_at: at('2026-03-09T23:30:00+08:00'), uid: 'c', source: '', ref: '', ua: 'Mozilla/5.0 (iPhone)' },     // 过了同一钟点，不算进上一段
        { created_at: at('2026-03-10T00:10:00+08:00'), uid: 'a', source: 'bilibili', ref: '', ua: 'Mozilla/5.0 (Windows NT 10.0)' },
        { created_at: { $date: '2026-03-10T15:59:00.000Z' }, uid: 'b', source: '', ref: 'www.baidu.com', ua: 'Mozilla/5.0 (Linux; Android 14)' }, // 北京时间 3-10 23:59
        { created_at: '2026-03-10T16:00:00.000Z', uid: 'b', source: '', ref: '', ua: 'Mozilla/5.0 (Windows NT 10.0)' }        // 北京时间 3-11 00:00
    ];
    const readings = [
        { created_at: at('2026-03-10T00:20:00+08:00'), uid: 'a', source: 'bilibili', gua: '乾为天', change_gua: '天风姤', changing: [0], method: 'coin' },
        { created_at: at('2026-03-11T08:05:00+08:00'), uid: 'b', source: '', gua: '坤为地', change_gua: '', changing: [], method: 'bazi' }
    ];
    const s = buildStats({ visits, readings, days: 2, now: Date.parse('2026-03-11T09:00:00+08:00'), allTime: { visits: 40, readings: 9 } });
    assert.deepEqual(s.daily.map(d => [d.date, d.visits, d.visitors, d.readings]), [['2026-03-10', 2, 2, 1], ['2026-03-11', 1, 1, 1]]);
    assert.deepEqual(s.total, { visits: 3, visitors: 2, readings: 2, readers: 2 });
    assert.deepEqual(s.prev, { visits: 1, visitors: 1, readings: 0, readers: 0 });
    assert.deepEqual(s.allTime, { visits: 40, readings: 9 });
    assert.deepEqual(s.sources, [
        { source: 'bilibili', visits: 1, visitors: 1, readings: 1 },
        { source: '', visits: 1, visitors: 1, readings: 0 },
        { source: 'ref:www.baidu.com', visits: 1, visitors: 1, readings: 0 }
    ]);
    assert.deepEqual(s.devices, [{ device: 'desktop', count: 2 }, { device: 'mobile', count: 1 }]);
    assert.equal(s.hours[23].visits, 1);
    assert.equal(s.hours[0].visits, 2);
    assert.deepEqual(s.changing, [{ n: 0, count: 1 }, { n: 1, count: 1 }]);
    assert.deepEqual(s.recent.map(r => r.at), ['03-11 08:05', '03-10 00:20']);
    assert.equal(s.today.visits, 1);
});

test('meihua methods: time casting reproduces the plum-blossom example, numbers and natal follow the same counting', () => {
    const f = fixture();
    const show = expr => f.run(`(()=>{const l=${expr};const b=l.map(n=>n%2?'1':'0').reverse().join('');return lookupGua(b)[0]+'/'+(l.findIndex(n=>n===6||n===9)+1)+'/'+l.filter(n=>n===6||n===9).length})()`);
    // 观梅占：辰年十二月十七日申时，34 起兑为上、43 起离为下，43 除六余一，初爻动（甲辰年腊月十七 = 2025-01-16）
    assert.equal(show('generateHexagramTime(new Date(2025, 0, 16, 16, 0))'), '泽火革/1/1');
    // 23 点后的子时按第二天算；0 点是子时，22 点还是亥时
    assert.equal(f.run('[23, 0, 22].map(h => hourIndexOf(new Date(2025, 0, 16, h, 30))).join()'), '12,0,11');
    // 报数：5 定上卦巽、3 定下卦离，5+3 加子时 1 得 9，除六余三，三爻动
    assert.equal(show('generateHexagramNumber(5, 3, new Date(2025, 0, 16, 0, 30))'), '风火家人/3/1');
    assert.equal(show('generateHexagramNumber(16, 8, new Date(2025, 0, 16, 0, 30))'), '坤为地/1/1');
    // 本命卦只看生辰，和生辰起卦不写问题时同一卦
    const b = '{ year: 1990, month: 5, day: 1, hour: 3 }';
    assert.equal(f.run(`generateHexagramNatal(${b}).join('')`), f.run(`generateHexagramBazi(${b}, '').join('')`));
    assert.notEqual(f.run(`generateHexagramBazi(${b}, '这次面试能不能过').join('')`), f.run(`generateHexagramNatal(${b}).join('')`));
});

test('every casting method has a name, a one-line lead and a note, and survives settings, share links and stats', () => {
    const f = fixture();
    const order = JSON.parse(f.run('JSON.stringify(METHOD_ORDER)'));
    assert.deepEqual(order, ['coin', 'time', 'number', 'bazi', 'natal']);
    for (const m of order) assert.equal(f.run(`!!(METHODS['${m}'].name && METHODS['${m}'].lead && METHODS['${m}'].note && AI_METHOD_LABEL['${m}'])`), true);
    // 设置里存了不认识的起法（比如以后删掉了某一种）时退回铜钱
    f.run(`localStorage.setItem('tianyan_settings', JSON.stringify({ method: 'yarrow' }))`);
    assert.equal(f.run('loadSettings().method'), 'coin');
    // 分享链接带上起法，打开时认得出来
    f.context.URLSearchParams = URLSearchParams;
    const base = JSON.stringify('https://guashen.xyz/');
    for (const m of order) {
        const link = f.run(`buildShareLink([9,7,7,8,6,7], { method: '${m}', base: ${base} })`);
        assert.equal(f.run(`parseShareLink(${JSON.stringify(link.slice(link.indexOf('?')))}).method`), m);
    }
    // 统计函数只收这五种，别的记成铜钱
    const src = fs.readFileSync(path.join(ROOT, 'cloudfunctions/logReading/index.js'), 'utf8');
    for (const m of order) assert.match(src, new RegExp(`'${m}'`));
});

test('switching to number casting shows the two number fields, and a time cast needs nothing filled in', () => {
    const f = fixture();
    assert.equal(f.run("saveSetting('method', 'number')"), true);
    assert.match(f.byId('methodHint').innerHTML, /下一步填两个 1 至 9999 的整数/);
    assert.equal(f.run('numbersShown()'), false);
    f.run('flipToNumbers(true, { quiet: true })');
    assert.equal(f.run('numbersShown()'), true);
    assert.equal(f.byId('baziSettings').hidden, true);
    assert.equal(f.byId('coinRitualGroup').hidden, true);
    assert.equal(f.byId('baziRitualGroup').hidden, false);
    f.byId('numA').value = '0'; f.byId('numB').value = '3';
    assert.equal(f.run('readNumberPair()'), null);
    f.byId('numA').value = '12'; f.byId('numB').value = '7';
    assert.equal(f.run('readNumberPair().join()'), '12,7');
    assert.equal(f.run("saveSetting('method', 'natal')"), true);
    assert.equal(f.run('numbersShown()'), false);
    assert.equal(f.byId('baziSettings').hidden, false);
    assert.equal(f.run("saveSetting('method', 'coin')"), true);
    assert.equal(f.byId('coinRitualGroup').hidden, false);
});

test('number casting validates each field the same way and ignores a second press while the fields are still turning over', () => {
    const f = fixture();
    for (const [v, ok] of [['1', true], ['9999', true], [' 42 ', true], ['0', false], ['12345', false], ['3.5', false], ['', false]])
        assert.equal(f.run(`isValidNumber(${JSON.stringify(v)})`), ok, v);
    const src = fs.readFileSync(path.join(__dirname, '..', 'js/divination.js'), 'utf8');
    // 占时、报数按点「起卦」那一刻取数，和牌册记的时间一致
    assert.match(src, /const now = startedAt;/);
    // 刚翻过去时再按一次不弹提示；两个数等卦出来后才清
    assert.match(src, /Date\.now\(\) - _numbersFlippedAt < NUMBER_FLIP_MS/);
    assert.match(src, /renderResult\([^\n]*\);\n\s*if \(nums\) \['numA', 'numB'\]/);
});

test('solarToLunar rejects NaN and out-of-range dates past 2100 instead of returning month 13', () => {
    const f = fixture();
    assert.equal(f.run('solarToLunar(NaN, 1, 1)'), null);
    assert.equal(f.run('solarToLunar(2101, 1, 29)'), null);
    assert.equal(f.run('solarToLunar(2102, 6, 1)'), null);
    assert.equal(f.run('solarToLunar(1900, 1, 30)'), null);
    const valid = JSON.parse(f.run('JSON.stringify(solarToLunar(2100, 12, 31))'));
    assert.ok(valid && valid.month >= 1 && valid.month <= 12);
});

test('saveBazi rejects scientific notation and decimals instead of corrupting year/day', () => {
    const f = fixture();
    f.byId('baziYear').value = '2e3';
    f.byId('baziMonth').value = '5';
    f.byId('baziDay').value = '15';
    f.byId('baziHour').value = '3';
    f.run('saveBazi()');
    assert.equal(f.run('loadSettings().bazi'), null);
    f.byId('baziYear').value = '1990.9';
    f.run('saveBazi()');
    assert.equal(f.run('loadSettings().bazi'), null);
    f.byId('baziYear').value = '1990';
    f.run('saveBazi()');
    assert.equal(f.run('loadSettings().bazi.year'), 1990);
});

test('fillPrompt ignores prototype keys and shared readings never auto-trigger AI', () => {
    const f = fixture();
    assert.equal(f.run(`fillPrompt('{toString}|{constructor}|{question}', { question: '测' })`), '{toString}|{constructor}|测');
    configureAi(f, 'settings.ai.autoRun = true;');
    let fetched = 0;
    f.context.fetch = () => { fetched++; throw new Error('should not fetch'); };
    f.run(`renderResult(gua, lines, change, '测', '111111', null, null, { method: 'coin', shared: true })`);
    assert.equal(fetched, 0);
});

test('showConfirm is re-entrant and cancels an earlier prompt instead of confirming twice', async () => {
    const f = fixture();
    const p1 = f.run(`showConfirm('第一条')`);
    const p2 = f.run(`showConfirm('第二条')`);
    assert.equal(await p1, false);
    await f.byId('confirmYes').fire('click');
    assert.equal(await p2, true);
});

test('parseShareLink rejects impossible dates and adminStats bounds current window to now', () => {
    const f = fixture();
    f.context.URLSearchParams = URLSearchParams;
    assert.equal(f.run(`parseShareLink('?y=777777&d=99999999').date`), '');
    assert.equal(f.run(`parseShareLink('?y=777777&d=20260230').date`), '');
    assert.equal(f.run(`parseShareLink('?y=777777&d=20260228').date`), '2026/2/28');
    const { buildStats } = require(path.join(ROOT, 'cloudfunctions/adminStats/stats.js'));
    const now = Date.parse('2026-06-10T15:59:59Z'); // 23:59:59 Beijing
    const visits = [
        { created_at: now - 1000, visitor: 'a', source: '', ua: 'Mozilla/5.0' },
        { created_at: now + 5000, visitor: 'b', source: '', ua: 'Mozilla/5.0' }, // post-midnight future row
    ];
    const out = buildStats({ visits, readings: [], days: 7, now, allTime: { visits: 2, readings: 0 } });
    const sumDaily = out.daily.reduce((s, d) => s + d.visits, 0);
    assert.equal(out.total.visits, 1);
    assert.equal(sumDaily, out.total.visits);
});

test('aborting a coin ritual during actUnfold does not leak a global keydown listener', async () => {
    const f = fixture();
    const before = (f.documentEvents.get('keydown') || []).length;
    const done = f.run(`(()=>{
        const r = new HexRitual(document.getElementById('resultArea'), gua, lines, change, 'coin', 'full');
        r.buildStage();
        const p = r.actUnfold().then(() => r.actCast());
        r.abort();
        return p;
    })()`);
    // Flush any pending sleep timers created by actUnfold
    for (let i = 0; i < 6 && f.timers.size; i++) {
        for (const id of [...f.timers.keys()]) f.fireTimer(id);
        await Promise.resolve();
    }
    await done;
    const after = (f.documentEvents.get('keydown') || []).length;
    assert.equal(after, before);
});

test('page scroll helpers target .site when mobile view-result scrolls internally and fall back to window otherwise', () => {
    const f = fixture();
    const site = {
        scrollTop: 120,
        scrollTo(opts) { this.scrollTop = typeof opts === 'number' ? opts : (opts && opts.top) || 0; },
    };
    const origQuery = f.context.document.querySelector;
    f.context.document.querySelector = sel => sel === '.site' ? site : origQuery.call(f.context.document, sel);
    f.context.window.scrollY = 45;
    let winScrolledTo = null;
    f.context.window.scrollTo = opts => { winScrolledTo = opts; f.context.window.scrollY = typeof opts === 'number' ? opts : (opts && opts.top) || 0; };
    f.context.getComputedStyle = el => ({ overflowY: el === site ? 'auto' : 'visible' });

    // Desktop / non-result view uses window scrolling
    f.context.document.body.classList.remove('view-result');
    assert.equal(f.run('getPageScroller()'), null);
    assert.equal(f.run('getPageScrollY()'), 45);
    f.run('scrollPageTo(10, true)');
    assert.equal(winScrolledTo.top, 10);
    assert.equal(winScrolledTo.behavior, 'smooth');

    // Mobile view-result uses .site as inner scroll container
    f.context.document.body.classList.add('view-result', 'scrolled');
    assert.equal(f.run('getPageScroller()'), site);
    assert.equal(f.run('getPageScrollY()'), 120);
    f.run('scrollPageTo(240, false)');
    assert.equal(site.scrollTop, 240);
    f.run('resetPageScroll()');
    assert.equal(site.scrollTop, 0);
    assert.equal(f.context.document.body.classList.contains('scrolled'), false);
});
