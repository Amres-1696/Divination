const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const historyKey = 'divinationHistory';

function appFixture() {
    const storage = new Map(), notices = [], keyHandlers = new Set();
    const undoButton = { addEventListener(_event, handler) { this.click = handler; } };
    const visible = new Set();
    const note = {
        querySelector: () => undoButton,
        classList: {
            add: name => visible.add(name),
            remove: name => visible.delete(name),
            contains: name => visible.has(name)
        }
    };
    const foot = { querySelector: () => note };
    const context = vm.createContext({
        localStorage: {
            getItem: key => storage.get(key) || null,
            setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key)
        },
        window: { innerWidth: 1200 }, navigator: {},
        document: {
            getElementById() { return null; },
            querySelector: selector => selector.endsWith('.undo-note') ? note : foot,
            querySelectorAll: () => [],
            addEventListener: (_type, handler) => keyHandlers.add(handler),
            removeEventListener: (_type, handler) => keyHandlers.delete(handler),
            createElement: () => ({ addEventListener() {}, removeEventListener() {}, remove() {} })
        },
        setTimeout() {}, clearTimeout() {}
    });
    const run = code => vm.runInContext(code, context);
    for (const file of ['data.js', 'js/core.js', 'js/glyphs.js', 'js/history.js', 'js/ritual.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
    }
    run('let _divineRunning = false;');
    context.showToast = (...args) => notices.push(args);
    return { context, storage, keyHandlers, notices, note, undoButton, run };
}

test('mixed malformed history retains readable records and reconstructs moving lines for legacy shares', () => {
    const f = appFixture();
    f.storage.set(historyKey, JSON.stringify([
        null, 'bad row', [], { question: 'no casting data' },
        { symbol: '☰☰', changeBinary: '111110', changingYaos: {}, date: '2020/1/1 12:00:00' },
        { id: 'recent', binary: '000000', hexagramLines: [8, 8, 8, 8, 8, 8], aiReading: 'saved' }
    ]));
    f.context.localStorage.setItem = () => { throw new Error('storage write failed'); };
    f.context.renderResult = (...args) => { f.rendered = args; };
    f.context.toggleHistory = () => {};

    const list = f.run('readHistorySafe()');
    assert.equal(list.length, 2);
    assert.equal(list[0].id, f.run('readHistorySafe()[0].id'));
    assert.equal(list[1].aiReading, 'saved');
    f.run('loadHistoryItem(readHistorySafe()[0].id)');
    assert.equal(f.rendered[0][0], '乾为天');
    assert.equal(f.rendered[1].join(''), '977777');
    assert.equal(f.rendered[2].changeBinary, '111110');
    assert.equal(f.rendered[7].date, '2020/1/1 12:00:00');
});

test('failed archive clearing preserves persisted records, undo state, and current filter', async () => {
    const f = appFixture();
    const saved = JSON.stringify([{ id: 'reading', binary: '111111' }]);
    f.storage.set(historyKey, saved);
    f.context.localStorage.removeItem = () => { throw new Error('storage removal failed'); };
    f.context.showConfirm = async () => true;
    f.context.loadHistory = () => assert.fail('archive must not redraw as cleared');
    f.note.classList.add('on');
    await f.run('_archiveFilter = 63; clearHistory()');

    assert.equal(f.storage.get(historyKey), saved);
    assert.equal(f.note.classList.contains('on'), true);
    assert.equal(f.run('_archiveFilter'), 63);
    assert.match(f.notices.at(-1)[0], /清空失败/);
});

test('failed archive undo leaves the action available and retries without duplicating the item', () => {
    const f = appFixture();
    let draws = 0;
    f.context.loadHistory = () => { draws++; };
    const setItem = f.context.localStorage.setItem;
    f.context.localStorage.setItem = () => { throw new Error('storage write failed'); };
    f.run("offerUndoDelete({ id: 'reading', binary: '111111' }, 0)");
    f.undoButton.click();
    assert.equal(f.note.classList.contains('on'), true);
    assert.equal(f.storage.has(historyKey), false);
    assert.match(f.notices.at(-1)[0], /撤销失败/);

    f.context.localStorage.setItem = setItem;
    f.undoButton.click();
    f.undoButton.click();
    assert.equal(f.note.classList.contains('on'), false);
    assert.equal(draws, 1);
    assert.equal(JSON.parse(f.storage.get(historyKey))[0].id, 'reading');
    assert.equal(JSON.parse(f.storage.get(historyKey)).length, 1);
});

test('coin cast errors reject the ritual and release its global key handler', async () => {
    const f = appFixture();
    const cast = f.run(`(() => {
        const ritual = new HexRitual({}, lookupGua('111111'), [7,7,7,7,7,7], {}, 'coin', 'full');
        ritual.statusEl = {};
        ritual.actionsEl = { appendChild() {} };
        ritual.revealLine = async () => { throw new Error('cast failed'); };
        const result = ritual.actCast();
        return { result, trigger: ritual._castHandler };
    })()`);
    assert.equal(f.keyHandlers.size, 1);
    const rejected = assert.rejects(cast.result, /cast failed/);
    await cast.trigger();
    await rejected;
    assert.equal(f.keyHandlers.size, 0);
});

test('aborting mid-throw settles the ritual and late completion leaves it cancelled', async () => {
    const f = appFixture();
    const casting = f.run(`(() => {
        const ritual = new HexRitual({}, lookupGua('111111'), [7,7,7,7,7,7], {}, 'coin', 'full');
        ritual.statusEl = {};
        ritual.actionsEl = { appendChild() {} };
        let finishThrow;
        ritual.revealLine = () => new Promise(resolve => { finishThrow = resolve; });
        const result = ritual.actCast();
        const trigger = ritual._castHandler();
        ritual.abort();
        return { result, trigger, finishThrow, ritual };
    })()`);
    await casting.result;
    assert.equal(f.keyHandlers.size, 0);
    casting.finishThrow();
    await casting.trigger;
    assert.equal(casting.ritual.cast, 0);
});

test('a destroyed 3D canvas falls back to three animated planar coins', () => {
    const f = appFixture();
    const result = f.run(`(() => {
        const ritual = new HexRitual({}, lookupGua('111111'), [7,7,7,7,7,7], {}, 'coin', 'full');
        const faces = [];
        const coin = { classList: { remove() {}, add(name) { faces.push(name); } }, style: { setProperty() {} } };
        ritual.coinsEl = { querySelectorAll: () => [coin, coin, coin] };
        ritual._coins3d = { toss: () => 0 };
        const validDuration = ritual.tossCoins(7);
        ritual._coins3d = { toss: () => undefined };
        const fallback = ritual.tossCoins(7);
        return { validDuration, fallback, faces, failed: ritual._3dFailed, canvas: ritual._coins3d };
    })()`);
    assert.equal(result.validDuration, 0);
    assert.equal(result.fallback, undefined);
    assert.equal(result.failed, true);
    assert.equal(result.canvas, null);
    assert.equal(result.faces.length, 3);
});

function statsFixture(visits, now) {
    const { buildStats, windowOf } = require('../cloudfunctions/adminStats/stats.js');
    const predicate = test => ({ test, lte: cap => predicate(value => test(value) && value <= cap) });
    const matches = (criteria, row) => typeof criteria === 'function' ? criteria(row) :
        Object.entries(criteria).every(([field, condition]) => condition.test(row[field]));
    const command = {
        eq: value => predicate(other => +other === +value),
        gt: value => predicate(other => other > value),
        gte: value => predicate(other => other >= value),
        lte: value => predicate(other => other <= value),
        and: (...criteria) => row => criteria.every(x => matches(x, row)),
        or: (...criteria) => row => criteria.some(x => matches(x, row))
    };
    const pages = [];
    const database = {
        command,
        collection(name) {
            let rows = name === 'visits' ? visits : [], size;
            return {
                orderBy() { return this; },
                field() { return this; },
                where(criteria) { rows = rows.filter(row => matches(criteria, row)); return this; },
                limit(limit) { size = limit; return this; },
                async get() { pages.push([name, size]); return { data: rows.slice(0, size) }; },
                async count() { return { total: rows.length }; }
            };
        }
    };
    class FixedDate extends Date {
        static now() { return now; }
    }
    const exports = {};
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'cloudfunctions/adminStats/index.js'), 'utf8'), {
        Date: FixedDate, exports, process: { env: { ADMIN_PASSWORD: 'test-only' } }, console,
        require(name) {
            if (name === '@cloudbase/node-sdk') return { init: () => ({ database: () => database }) };
            if (name === './stats') return { buildStats, windowOf };
            return require(name);
        }
    });
    return { pages, query: () => exports.main({ httpMethod: 'POST', body: JSON.stringify({ password: 'test-only', days: 7 }) }) };
}

test('admin query pages through tied timestamps and freezes the window and all-time totals', async () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    const visits = Array.from({ length: 1001 }, (_, i) => ({
        created_at: new Date(now), _id: String(i).padStart(4, '0'), uid: 'visitor'
    }));
    visits.unshift({ created_at: new Date(now - 7 * 86400000), _id: 'previous', uid: 'earlier' });
    visits.push({ created_at: new Date(now + 1), _id: 'future', uid: 'later' });
    const f = statsFixture(visits, now);
    const response = await f.query();
    const stats = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(stats.total.visits, 1001);
    assert.equal(stats.total.visitors, 1);
    assert.equal(stats.prev.visits, 1);
    assert.equal(stats.allTime.visits, 1002);
    assert.equal(stats.hours[20].visits, 1001);
    assert.equal(f.pages.filter(([name]) => name === 'visits').length, 2);
});

test('over-limit admin queries return an explicit error before downloading result pages', async () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    const visits = Array.from({ length: 50001 }, () => ({ created_at: new Date(now) }));
    const f = statsFixture(visits, now);
    const response = await f.query();
    assert.equal(response.statusCode, 422);
    assert.equal(JSON.parse(response.body).error, 'range too large');
    assert.equal(f.pages.some(([name]) => name === 'visits'), false);
});
