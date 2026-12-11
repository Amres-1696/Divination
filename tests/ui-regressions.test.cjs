const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

test('nested confirmation makes only its own controls tabbable and returns focus to its opener', async () => {
    const byId = new Map();
    const background = [];
    const document = {
        getElementById: id => byId.get(id),
        querySelector: () => null,
        querySelectorAll: () => background
    };
    function element(id, parent) {
        const classes = new Set();
        const events = new Map();
        const node = {
            id, isConnected: true, tabIndex: 0,
            classList: {
                add: name => classes.add(name), remove: name => classes.delete(name),
                contains: name => classes.has(name),
                toggle: (name, on) => on ? classes.add(name) : classes.delete(name)
            },
            contains: item => item === node || item?.parent === node,
            closest: () => node.inert || parent?.inert,
            matches: () => false,
            getClientRects: () => [{}],
            focus: () => { if (!node.closest()) document.activeElement = node; },
            addEventListener: (type, fn) => events.set(type, fn),
            removeEventListener: type => events.delete(type),
            click: () => events.get('click')?.(),
            parent
        };
        byId.set(id, node);
        return node;
    }
    document.body = element('body');
    document.documentElement = element('html');
    const page = element('page');
    const masthead = element('masthead');
    background.push(page, masthead);
    const history = element('historyPanel');
    const historyButton = element('historyBtn', masthead);
    const clearButton = element('clearHistoryBtn', history);
    const confirm = element('confirmOverlay');
    const confirmYes = element('confirmYes', confirm);
    const confirmNo = element('confirmNo', confirm);
    element('confirmMsg', confirm);
    confirm.querySelectorAll = () => [confirmYes, confirmNo];

    const context = vm.createContext({ document, getComputedStyle: () => ({ visibility: 'visible' }) });
    vm.runInContext(readFileSync(join(__dirname, '../js/core.js'), 'utf8'), context);
    history._opener = historyButton;
    history.classList.add('show');
    context.syncDialogLock();
    clearButton.focus();
    const answer = context.showConfirm('清空？');
    assert.equal(document.activeElement, confirmNo);
    assert.equal(history.inert, true);
    assert.equal(page.inert, true);
    assert.equal(masthead.inert, true);

    const tab = { shiftKey: false, preventDefault() { this.prevented = true; } };
    context.trapDialogTab(tab, confirm);
    assert.equal(tab.prevented, true);
    assert.equal(document.activeElement, confirmYes);
    confirmNo.click();
    assert.equal(await answer, false);
    assert.equal(history.inert, false);
    assert.equal(page.inert, true);
    assert.equal(document.activeElement, clearButton);

    history.classList.remove('show');
    context.syncDialogLock();
    context.restoreDialogFocus(history);
    assert.equal(page.inert, false);
    assert.equal(masthead.inert, false);
    assert.equal(document.activeElement, historyButton);
});
