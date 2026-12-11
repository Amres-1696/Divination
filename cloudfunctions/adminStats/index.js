// adminStats —— 后台页 admin.html 的数据接口
// 密码放在函数的环境变量 ADMIN_PASSWORD 里，不进代码仓库。密码不对一律 401，什么都不返回。
// 从文档数据库取出这段时间的记录，交给 stats.js 汇总。
const crypto = require('crypto');
const cloudbase = require('@cloudbase/node-sdk');

const { buildStats, windowOf } = require('./stats');

const app = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
const db = app.database();
const _ = db.command;

// 冻结查询的时间上界，按时间和文档 ID 翻页，同一毫秒写入的记录也不会漏掉。
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;
class StatsRangeTooLarge extends Error {}
async function readRange(name, from, to, fields) {
    const range = { created_at: _.gte(new Date(from)).lte(to) };
    const query = db.collection(name)
        .orderBy('created_at', 'asc')
        .orderBy('_id', 'asc')
        .field({ ...fields, _id: true });
    const { total } = await query.where(range).count();
    if (!Number.isInteger(total)) throw new Error(`Cannot count ${name}`);
    if (total > PAGE_SIZE * MAX_PAGES) throw new StatsRangeTooLarge();

    const rows = [];
    let last = null;
    const nextPage = async limit => {
        const where = last ? _.and(range, _.or(
            { created_at: _.gt(last.created_at) },
            { created_at: _.eq(last.created_at), _id: _.gt(last._id) }
        )) : range;
        const { data } = await query.where(where).limit(limit).get();
        if (!Array.isArray(data)) throw new Error(`Cannot read ${name}`);
        return data;
    };
    for (let page = 0; page < MAX_PAGES; page++) {
        const data = await nextPage(PAGE_SIZE);
        rows.push(...data);
        if (data.length < PAGE_SIZE) return rows;
        last = data[data.length - 1];
    }
    // 正好读完上限仍是完整结果。再读一条，用来识别确实放不下的时间范围。
    if ((await nextPage(1)).length) throw new StatsRangeTooLarge();
    return rows;
}

const ALLOWED_ORIGINS = [
    'https://guashen.xyz',
    'https://www.guashen.xyz',
    'https://divination-ty-169609-d6g6rgkbq099d5815.webapps.tcloudbase.com',
    'https://ty-169609-d6g6rgkbq099d5815-1327988716.tcloudbaseapp.com',
    'https://amres-1696.github.io'
];

function reply(statusCode, origin, body) {
    const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
    if (ALLOWED_ORIGINS.includes(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
        headers['Access-Control-Allow-Headers'] = 'Content-Type';
        headers['Vary'] = 'Origin';
    }
    return { statusCode, headers, body: JSON.stringify(body || {}) };
}

// 比较摘要而不是原文，长度不同也不会提前返回，免得按耗时猜密码
function passwordOk(given) {
    const expected = process.env.ADMIN_PASSWORD || '';
    if (!expected || typeof given !== 'string') return false;
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(a, b);
}

exports.main = async (event) => {
    const h = event.headers || {};
    const origin = h.origin || h.Origin || '';
    if (event.httpMethod === 'OPTIONS') return reply(204, origin);
    if (event.httpMethod !== 'POST') return reply(405, origin, { error: 'method' });
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return reply(403, origin, { error: 'origin' });

    let data;
    try {
        const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
        if (raw.length > 1024) return reply(413, origin, { error: 'too large' });
        data = JSON.parse(raw);
    } catch (e) {
        return reply(400, origin, { error: 'bad json' });
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return reply(400, origin, { error: 'bad json' });

    if (!passwordOk(data.password)) {
        // 拖一下再回，暴力试密码会很慢
        await new Promise(r => setTimeout(r, 800));
        return reply(401, origin, { error: 'password' });
    }

    const days = [7, 30, 90].includes(data.days) ? data.days : 30;
    try {
        const now = Date.now();
        const { prevStart } = windowOf(days, now);
        const end = new Date(now);
        const untilNow = { created_at: _.lte(end) };
        const [visits, readings, vc, rc] = await Promise.all([
            readRange('visits', prevStart, end, { created_at: true, uid: true, source: true, ref: true, ua: true }),
            readRange('readings', prevStart, end, { created_at: true, uid: true, source: true, gua: true, change_gua: true, changing: true, method: true }),
            db.collection('visits').where(untilNow).count(),
            db.collection('readings').where(untilNow).count()
        ]);
        if (!Number.isInteger(vc.total) || !Number.isInteger(rc.total)) throw new Error('Cannot read all-time counts');
        const stats = buildStats({ visits, readings, days, now, allTime: { visits: vc.total, readings: rc.total } });
        return reply(200, origin, stats);
    } catch (error) {
        if (error instanceof StatsRangeTooLarge) return reply(422, origin, { error: 'range too large' });
        console.error('admin_stats failed', error);
        return reply(500, origin, { error: 'query' });
    }
};
