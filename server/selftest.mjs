// 自检：验证 initData 签名、额度/订阅权益、Stars 下单这三条最容易出错的路径。
// 跑法：node server/selftest.mjs
import crypto from 'node:crypto';
import worker from './worker.js';

const BOT_TOKEN = '123456:TEST-TOKEN-NOT-REAL';
const DAY = 86400000;
let pass = 0, fail = 0;
const ok = (cond, name) => cond ? (pass++, console.log('  ok   ' + name)) : (fail++, console.log('  FAIL ' + name));

// 按 Telegram 的算法签一份 initData，和 Worker 里的校验互为镜像
function signInitData(user, authAgeSec = 0) {
    const p = new URLSearchParams({
        auth_date: String(Math.floor(Date.now() / 1000) - authAgeSec),
        query_id: 'AAHtest',
        user: JSON.stringify(user)
    });
    const dcs = [...p.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    p.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
    return p.toString();
}

function mockKV() {
    const m = new Map();
    return {
        async get(k) { return m.has(k) ? m.get(k) : null; },
        async put(k, v) { m.set(k, v); },
        async delete(k) { m.delete(k); },
        _map: m
    };
}

const env = {
    BOT_TOKEN,
    KV: mockKV(),
    AI_BASE_URL: 'https://ai.test/v1',
    AI_MODEL: 'test-model',
    AI_API_KEY: 'sk-test',
    APP_ORIGIN: '*'
};

// 一个 fetch 顶两边：发往 api.telegram.org 的记进 tgCalls 由用例断言，
// 其余都当上游模型接口。
let tgCalls = [];
let tgHandler = async () => ({ ok: true, result: true });
let upstreamHandler = async () => new Response('boom', { status: 500 });
globalThis.fetch = async (url, opt) => {
    const u = String(url);
    const body = opt && opt.body ? JSON.parse(opt.body) : null;
    if (u.includes('api.telegram.org')) {
        const method = u.split('/').pop();
        tgCalls.push({ method, body });
        return new Response(JSON.stringify(await tgHandler(method, body)), { status: 200 });
    }
    return upstreamHandler(url, opt);
};
const streamOk = () => new Response('data: {"choices":[{"delta":{"content":"x"}}]}\n\n', {
    status: 200, headers: { 'content-type': 'text/event-stream' }
});

const call = (path, initData, body) => worker.fetch(new Request('https://w.test' + path, {
    method: 'POST',
    headers: initData ? { 'Content-Type': 'application/json', 'X-Tg-Initdata': initData } : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
}), env);

const hook = (payload) => worker.fetch(new Request('https://w.test/api/tg/webhook', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
}), env);

const paid = ({ pack = 'p1', chargeId = 'ch_1', exp = 0 } = {}) => hook({
    message: {
        chat: { id: 42 },
        from: { id: 42 },
        successful_payment: {
            invoice_payload: `pack:${pack}:42`,
            telegram_payment_charge_id: chargeId,
            currency: 'XTR',
            total_amount: 60,
            ...(exp ? { subscription_expiration_date: exp } : {})
        }
    }
});

const command = (text) => hook({ message: { chat: { id: 42 }, from: { id: 42 }, text } });
const setBal = (b) => env.KV.put('u:42', JSON.stringify(b));
const getBal = async () => JSON.parse(await env.KV.get('u:42'));
const lastText = () => (tgCalls.length ? tgCalls[tgCalls.length - 1].body.text : '');

// 牌册同步走 GET/PUT，和其它接口的 POST 不一样，单独一个调用器
const savedCall = (method, initData, body) => worker.fetch(new Request('https://w.test/api/saved', {
    method,
    headers: initData ? { 'Content-Type': 'application/json', 'X-Tg-Initdata': initData } : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
}), env);

// 一条合法记录：binary 必须是 6 位 0/1，缺了会被服务端整条丢掉
const rec = (id, over) => ({
    id, question: 'q' + id, gua: '乾', symbol: '111111', title: '乾为天',
    binary: '111111', hexagramLines: [7, 7, 7, 7, 7, 7], changeBinary: null,
    hasChange: false, changingYaos: [], date: '2026/1/1 12:00:00',
    createdAt: '2026-01-01T12:00:00.000Z', method: 'coin', updatedAt: 1000,
    ...over
});

const user = { id: 42, first_name: 'Test', username: 'tester' };

console.log('initData 校验');
{
    const good = signInitData(user);
    const r = await call('/api/me', good);
    const d = await r.json();
    ok(r.status === 200 && d.credits === 3, '签名正确 → 200，新用户给 3 次免费');
    ok(d.packs && d.packs.sub && d.packs.sub.sub === true, '/api/me 带上在售的包（含订阅）');

    // 改一个字符，签名就对不上
    const bad = good.replace(/%22id%22%3A42/, '%22id%22%3A43');
    const r2 = await call('/api/me', bad);
    ok(bad !== good && r2.status === 401, '改动 user 字段 → 401');

    // 超过 24 小时的旧签名要拒掉，否则重放攻击可以无限白嫖
    const stale = signInitData(user, 60 * 60 * 25);
    const r3 = await call('/api/me', stale);
    ok(r3.status === 401, 'auth_date 超过 24 小时 → 401');

    const r4 = await call('/api/me', '');
    ok(r4.status === 401, '没有 initData → 401');
}

console.log('免费试用');
{
    // 新用户（KV 里什么都没有）先拿 3 次。这几次是「读」出来的默认值，不落库，
    // 只有真解过一次才写回实际剩余，所以用完之后不会再变回 3
    const u = { id: 99, first_name: 'Newcomer' };
    const sig = signInitData(u);
    upstreamHandler = async () => streamOk();

    const d0 = await (await call('/api/me', sig)).json();
    ok(d0.credits === 3, '/api/me 给新用户 3 次免费');

    for (let i = 0; i < 3; i++) await call('/api/interpret', sig, { prompt: 'q' + i });
    const b = JSON.parse(await env.KV.get('u:99'));
    ok(b.credits === 0, '解三次刚好用完，实际剩余写回 KV');

    ok((await call('/api/interpret', sig, { prompt: 'q3' })).status === 402, '试用用完 → 402');
    ok((await (await call('/api/me', sig)).json()).credits === 0, '用完后再查不会又变回 3 次');

    upstreamHandler = async () => new Response('boom', { status: 500 });   // 恢复默认，不影响后面的用例
}

console.log('次数包');
{
    await setBal({ credits: 0, paid: 0 });
    const r = await call('/api/interpret', signInitData(user), { prompt: '测试' });
    ok(r.status === 402, '没有权益时解卦 → 402（前端据此弹购买卡）');

    upstreamHandler = async () => streamOk();
    await setBal({ credits: 5, paid: 5 });
    const r2 = await call('/api/interpret', signInitData(user), { prompt: '问一件事' });
    ok(r2.status === 200, '有额度时解卦 → 200');
    ok((await getBal()).credits === 4, '成功后扣 1 次');

    // 上游报错时不该扣
    upstreamHandler = async () => new Response('boom', { status: 500 });
    const r3 = await call('/api/interpret', signInitData(user), { prompt: '问一件事' });
    ok(r3.status === 502 && (await getBal()).credits === 4, '上游 500 → 502，且不扣额度');
}

console.log('定价与下单');
{
    tgCalls = [];
    tgHandler = async () => ({ ok: true, result: 'https://t.me/$test-invoice' });

    const r = await call('/api/invoice', signInitData(user), { pack: 'p10' });
    const d = await r.json();
    const sent = tgCalls[0].body;
    ok(d.url === 'https://t.me/$test-invoice', '下单返回发票链接');
    ok(sent.currency === 'XTR' && sent.provider_token === undefined, 'currency=XTR 且不带 provider_token（Stars 的唯一正确写法）');
    ok(sent.prices[0].amount === 450, '10 次包 = 450 星（合 45 星/次）');
    ok(sent.subscription_period === undefined, '次数包不带订阅周期（否则会变成自动续费）');

    const r2 = await call('/api/invoice', signInitData(user), { pack: 'sub' });
    const sent2 = tgCalls[1].body;
    ok(r2.status === 200 && sent2.subscription_period === 2592000, '包月带上 subscription_period=2592000');
    ok(sent2.prices[0].amount === 600, '包月 = 600 星/月');
}

console.log('支付回调');
{
    await setBal({ credits: 0, paid: 0 });
    tgCalls = [];
    tgHandler = async () => ({ ok: true, result: true });

    await paid({ pack: 'p1', chargeId: 'ch_a' });
    ok((await getBal()).credits === 1, '买 1 次包 → +1 次');
    ok(lastText().includes('+1 readings'), '付款后给用户回一条确认');

    tgCalls = [];
    await paid({ pack: 'p1', chargeId: 'ch_a' });   // 同一笔重放
    ok((await getBal()).credits === 1, '同一笔 charge_id 重放不重复加（幂等）');
    ok(tgCalls.length === 0, '重放时不再重复回话');
}

console.log('订阅');
{
    await setBal({ credits: 3, paid: 3 });
    tgCalls = [];
    await paid({ pack: 'sub', chargeId: 'ch_sub1', exp: Math.floor((Date.now() + 30 * DAY) / 1000) });
    const b = await getBal();
    ok(!!b.sub && b.sub.until > Date.now(), '订阅支付后 sub 生效');
    ok(b.sub.used === 0 && b.credits === 3, '开订阅不动次数包');
    ok(lastText().includes('renews every 30 days'), '订阅成功提示里说明会自动续费');

    // 会员期内解卦先扣订阅额度，次数包留着
    upstreamHandler = async () => streamOk();
    await call('/api/interpret', signInitData(user), { prompt: '问一件事' });
    const b2 = await getBal();
    ok(b2.sub.used === 1 && b2.credits === 3, '会员期内先扣订阅额度，不扣次数包');

    // 续费：带新的到期时间，额度重置
    tgCalls = [];
    await paid({ pack: 'sub', chargeId: 'ch_sub2', exp: Math.floor((Date.now() + 60 * DAY) / 1000) });
    const b3 = await getBal();
    ok(b3.sub.used === 0, '续费后本周期额度重置');
    ok(b3.sub.until > b2.sub.until, '续费把到期时间往后推');

    // /status 能查到
    tgCalls = [];
    await command('/status');
    ok(lastText().includes('active until') && lastText().includes('3.'), '/status 报出订阅到期日和剩余次数');

    // /cancel 关掉续费
    tgCalls = [];
    tgHandler = async () => ({ ok: true, result: true });
    await command('/cancel');
    const cancelCall = tgCalls.find(c => c.method === 'editUserStarSubscription');
    ok(!!cancelCall && cancelCall.body.is_canceled === true, '/cancel 调 editUserStarSubscription 关续费');
    ok((await getBal()).sub.canceled === true, '记下已取消，/status 不再说要续费');
    ok(lastText().includes('Renewal stopped'), '取消后告诉用户还能用到哪天');

    // 过期：读的时候就清掉，不给任何权益
    await setBal({ credits: 0, paid: 3, sub: { until: Date.now() - 1000, periodStart: Date.now() - 31 * DAY, used: 0, quota: 300 } });
    const r = await call('/api/interpret', signInitData(user), { prompt: '问一件事' });
    const d = await call('/api/me', signInitData(user));
    ok(r.status === 402, '订阅过期且没有次数 → 402');
    ok((await d.json()).sub === null, '过期后 /api/me 不再报订阅');
}

console.log('牌册同步');
{
    const sig = signInitData(user);
    await env.KV.delete('s:42');
    // 墓碑按 90 天过期，所以时间戳得用真实量级，不能拿 100/200 这种假值
    const T = Date.now() - 3600000;

    // 新用户什么都没存过
    const empty = await (await savedCall('GET', sig)).json();
    ok(Array.isArray(empty.items) && empty.items.length === 0, 'GET 没存过 → 空牌册');

    // 鉴权：牌册是付费内容，不带签名一律拒
    ok((await savedCall('GET', '')).status === 401, '没有 initData → 401');
    ok((await savedCall('PUT', '', { items: [] })).status === 401, 'PUT 没有 initData → 401');

    // 第一台设备推两条
    const put1 = await (await savedCall('PUT', sig, { items: [rec('a', { updatedAt: T }), rec('b', { updatedAt: T + 100 })] })).json();
    ok(put1.items.length === 2, 'PUT 两条 → 存下两条');

    // 第二台设备有另一条新卦 + 第一条的旧副本：取并集，不覆盖
    const put2 = await (await savedCall('PUT', sig, {
        items: [rec('c', { updatedAt: T + 200 }), rec('a', { updatedAt: T - 50, question: '旧副本' })]
    })).json();
    ok(put2.items.length === 3, '两台设备各有的记录取并集，不互相覆盖');
    ok(put2.items.find(i => i.id === 'a').question === 'qa', '同 id 保留 updatedAt 更新的那份');
    ok(put2.items[0].id === 'c', '按 updatedAt 倒序返回');

    // 删除墓碑：压过更早的记录
    const put3 = await (await savedCall('PUT', sig, { items: [], deleted: { b: T + 500 } })).json();
    ok(!put3.items.some(i => i.id === 'b'), '墓碑压过更早的记录（删掉的不会复活）');
    ok(put3.items.length === 2, '删一条后剩两条');

    // 撤销删除：updatedAt 刷到比墓碑更新，记录就活回来
    const put4 = await (await savedCall('PUT', sig, { items: [rec('b', { updatedAt: T + 900 })] })).json();
    ok(put4.items.some(i => i.id === 'b'), '撤销删除（updatedAt 比墓碑新）→ 记录恢复');

    // AI 解读不能被旧副本抹掉
    await savedCall('PUT', sig, { items: [rec('a', { updatedAt: T + 1000, aiReading: 'paid reading' })] });
    const put5 = await (await savedCall('PUT', sig, { items: [rec('a', { updatedAt: T + 900 })] })).json();
    ok(put5.items.find(i => i.id === 'a').aiReading === 'paid reading', '旧副本不带解读时，不抹掉已存的解读');

    // 非法输入：binary 不合法的整条丢掉，不猜
    const put6 = await (await savedCall('PUT', sig, {
        items: [rec('ok1', { updatedAt: T + 2000 }), { id: 'bad', binary: 'xx' }, { id: '', binary: '111111' }, null, 'str']
    })).json();
    ok(put6.items.some(i => i.id === 'ok1') && !put6.items.some(i => i.id === 'bad'), 'binary 不合法 / 缺 id 的记录被丢掉，合法的照存');

    // 超长字段截断而不是整条拒
    const put7 = await (await savedCall('PUT', sig, { items: [rec('long', { updatedAt: T + 3000, question: 'x'.repeat(5000) })] })).json();
    ok(put7.items.find(i => i.id === 'long').question.length === 200, '超长字段截断到上限');

    // 条数上限：超出部分记墓碑，免得另一台设备再送回来
    const many = Array.from({ length: 80 }, (_, i) => rec('m' + i, { updatedAt: T + 10000 + i }));
    const put8 = await (await savedCall('PUT', sig, { items: many })).json();
    ok(put8.items.length === 50, '超出 50 条只留 50 条');
    ok(put8.deleted['m0'] >= put8.items[0].updatedAt, '被挤掉的记录记进墓碑，且墓碑不比留下的记录旧');
    ok(put8.items[0].id === 'm79', '留下的是最新的 50 条');
    const put9 = await (await savedCall('PUT', sig, { items: many })).json();
    ok(put9.items.length === 50, '再推一次同样的 80 条仍是 50 条（被挤掉的不会复活）');

    // 过期墓碑会被清掉
    const stale = await (await savedCall('PUT', sig, { items: [], deleted: { gone: Date.now() - 200 * DAY } })).json();
    ok(!('gone' in stale.deleted), '超过 90 天的墓碑被清掉');

    // 时钟偏快的设备：未来时间戳必须夹到服务端 now，否则那条记录删不掉
    const future = await (await savedCall('PUT', sig, {
        items: [rec('skew', { updatedAt: Date.now() + 3600000 })],
        deleted: { skew2: Date.now() + 3600000 }
    })).json();
    ok(future.items.find(i => i.id === 'skew').updatedAt <= Date.now(), '未来时间戳被夹到服务端 now');
    ok(future.deleted.skew2 <= Date.now(), '未来的墓碑时间也被夹住（否则永不过期）');
    const afterDel = await (await savedCall('PUT', sig, { items: [], deleted: { skew: Date.now() } })).json();
    ok(!afterDel.items.some(i => i.id === 'skew'), '时钟偏快设备上的记录仍能删掉');

    // 别的用户的牌册互相看不见
    const other = signInitData({ id: 777, first_name: 'Other' });
    const mine = await (await savedCall('GET', sig)).json();
    const theirs = await (await savedCall('GET', other)).json();
    ok(mine.items.length > 0 && theirs.items.length === 0, '按 user id 隔离，看不到别人的牌册');

    // 额度记录和牌册用不同的键，互不干扰
    const balBefore = await env.KV.get('u:42');
    await savedCall('PUT', sig, { items: [rec('x', { updatedAt: T + 20000 })] });
    ok((await env.KV.get('u:42')) === balBefore, '写牌册不动额度键 u:<id>');

    // 坏 JSON 和超大体
    ok((await savedCall('PUT', sig, undefined)).status === 400, '空 body → 400');
    const big = JSON.stringify({ items: [rec('big', { updatedAt: T + 30000, aiReading: 'y'.repeat(400000) })] });
    const r = await worker.fetch(new Request('https://w.test/api/saved', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Tg-Initdata': sig }, body: big
    }), env);
    ok(r.status === 413, '超大 body → 413');
}

console.log('合规');
{
    tgCalls = [];
    await command('/paysupport');
    ok(/refund|Refund/.test(lastText()), '/paysupport 有退款口径的回复');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
