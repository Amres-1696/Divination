// 天衍 Telegram 后端（Cloudflare Worker，单文件）
// 职责：校验 initData、代理 AI 解卦、卖 Stars 额度和包月订阅、接 Bot webhook。
//
// 为什么必须有这一层：原来 AI Key 存在浏览器里、由前端直连。做 C 端产品时
// 那等于把 Key 发给所有用户，而且没人愿意自己去填 Key。搬到服务端之后，
// Key 只在 Worker 里，按次扣额度，也就是唯一的收费点。
//
// 环境变量（wrangler secret put）：
//   BOT_TOKEN      BotFather 给的 token
//   AI_API_KEY     上游模型 Key
//   WEBHOOK_SECRET 可选，setWebhook 时带的 secret_token
// 普通变量（wrangler.toml [vars]）：
//   AI_BASE_URL、AI_MODEL、APP_ORIGIN、APP_URL、BOT_USERNAME、APP_SHORT_NAME

const DAY = 86400000;
// Telegram 目前只接受 2592000（30 天），传别的值 createInvoiceLink 直接报错
const SUB_PERIOD_SEC = 2592000;
// 包月写的「随便问」有个内部上限，纯粹是防脚本刷，正常用户一个月问不到这么多
const SUB_QUOTA = 300;

// 定价逻辑：占卜是情绪高峰上的冲动消费，单价定低了反而显得不值钱。
// 单次 60 星（约 $0.78）是入口，10 次包把单价压到 45 星，30 次包压到 35 星。
const PACKS = {
  p1:  { title: '1 reading',        desc: 'One AI reading of your hexagram',         stars: 60,   credits: 1 },
  p10: { title: '10 readings',      desc: 'Ten AI readings, 45 stars each',          stars: 450,  credits: 10, pick: true },
  p30: { title: '30 readings',      desc: 'Thirty AI readings, 35 stars each',       stars: 1050, credits: 30 },
  sub: { title: 'Unlimited 30 days', desc: 'Read as often as you like for 30 days',   stars: 600,  sub: true }
};

// 合规护栏：这一段是整件事里最不能省的部分。
// 占卜类产品出事的从来不是"算得准不准"，而是对疾病、生死、投资给了确定性结论。
const SYSTEM_PROMPT = [
  'You interpret the I Ching (Yijing / Book of Changes) as a tool for reflection and entertainment.',
  'Always follow these rules:',
  '- Never predict death, illness, accidents, pregnancy, legal outcomes, election results, or financial market movements.',
  '- Never give medical, legal, financial, or psychological advice. If asked, reframe the question as "what to pay attention to".',
  '- Never state that something will happen. Use "this reading points to", not "this will happen".',
  '- Never mention rituals, curses, spells, talismans, or "removing bad luck", and never ask for personal data.',
  '- If the user mentions self-harm or a crisis, reply briefly and warmly that they should talk to someone they trust or a local helpline, then stop.',
  '- Be concrete about the hexagram and its changing lines, and keep the whole answer between 150 and 250 words.'
].join('\n');

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      switch (url.pathname) {
        case '/api/me':        return await me(req, env, cors);
        case '/api/interpret': return await interpret(req, env, cors);
        case '/api/invoice':   return await invoice(req, env, cors);
        case '/api/saved':     return await saved(req, env, cors);
        case '/api/tg/webhook': return await webhook(req, env);
        case '/healthz':       return json({ ok: true }, 200, cors);
        default:               return json({ error: 'not_found' }, 404, cors);
      }
    } catch (e) {
      return json({ error: 'internal', detail: String((e && e.message) || e) }, 500, cors);
    }
  }
};

/* ---------------------------------------------------------------- 工具 */

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allow = env.APP_ORIGIN || '*';
  const ok = allow === '*' || origin === allow;
  return {
    'Access-Control-Allow-Origin': ok ? (allow === '*' ? '*' : origin) : 'null',
    'Access-Control-Allow-Methods': 'POST, GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Tg-Initdata',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

const enc = new TextEncoder();

async function hmac(keyBytes, msgBytes) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, msgBytes));
}

function toHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Telegram 的算法：secret = HMAC("WebAppData", bot_token)，再对排序后的 data_check_string 签名。
// 顺序错一步、忘了删 hash、忘了按字节序排序，都会验不过——这是最常见的三处坑。
async function verifyInitData(initData, botToken, maxAgeSec = 86400) {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret = await hmac(enc.encode('WebAppData'), enc.encode(botToken));
  const sig = toHex(await hmac(secret, enc.encode(dataCheckString)));
  if (sig !== hash) return null;

  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) return null;

  let user = null;
  try { user = JSON.parse(params.get('user') || 'null'); } catch (e) { /* 没有 user 字段就是匿名 */ }
  return { user, authDate };
}

async function requireUser(req, env) {
  const auth = await verifyInitData(req.headers.get('X-Tg-Initdata') || '', env.BOT_TOKEN);
  if (!auth || !auth.user || !auth.user.id) return null;
  return auth.user;
}

/* ------------------------------------------------------------ 额度存取 */
// KV 最终一致，同时并发解卦时余额可能少扣一次。个人项目可以接受；
// 真要为它加锁，把 KV 换成 Durable Object，一个用户一个实例。
//
// 一条记录长这样：
//   { credits: 12, paid: 30, sub: { until, periodStart, used, quota, chargeId } }
// credits 是买来的次数，sub 是包月，两者互不覆盖。

const userKey = id => 'u:' + id;

// 订阅过期不需要定时任务：读的时候发现过期就清掉，下次进页面自然变成「未订阅」
function normalize(b, now) {
  b.credits = b.credits || 0;
  b.paid = b.paid || 0;
  if (!b.sub) return b;
  if (!(b.sub.until > now)) { delete b.sub; return b; }
  b.sub.quota = b.sub.quota || SUB_QUOTA;
  b.sub.used = b.sub.used || 0;
  // webhook 万一漏送续费通知，按 30 天周期自己滚一次额度，不让用户白等一个月
  if (!b.sub.periodStart) b.sub.periodStart = now;
  else if (now - b.sub.periodStart >= SUB_PERIOD_SEC * 1000) {
    b.sub.periodStart = now;
    b.sub.used = 0;
  }
  return b;
}

// 新用户送几次免费解读。占卜这个品类，第一卦是最关键的一步：
// 用户刚掷完钱、正在好奇心上，这时候先要他掏 60 星，绝大多数人会直接走掉。
const FREE_TRIAL = 3;

async function readBal(env, id) {
  const raw = await env.KV.get(userKey(id));
  // 从没写过库 = 新用户，先给试用次数。这是「读」时给的默认值，不落库；
  // 等他真解了一次，consume 会把实际剩余写回去，此后就读不到这个默认值了，不会反复白嫖
  if (!raw) return normalize({ credits: FREE_TRIAL, paid: 0, trial: true }, Date.now());
  let b = { credits: 0, paid: 0 };
  try { b = JSON.parse(raw); } catch (e) { /* 存坏了就当没有额度，不给试用，免得弄坏数据就能白嫖 */ }
  return normalize(b, Date.now());
}

async function writeBal(env, id, b) {
  b.updatedAt = Date.now();
  await env.KV.put(userKey(id), JSON.stringify(b));
}

const subActive = b => !!(b.sub && b.sub.until > Date.now());
const subLeft = b => (subActive(b) ? Math.max(0, (b.sub.quota || SUB_QUOTA) - (b.sub.used || 0)) : 0);
const canRead = b => subLeft(b) > 0 || b.credits > 0;

// 先扣订阅额度、再扣次数包：订阅的钱已经付过了，让它先消耗，
// 用户买的次数包才不会放着不用而过期，体感也更像一个「会员」。
function consume(b) {
  if (subLeft(b) > 0) { b.sub.used = (b.sub.used || 0) + 1; return; }
  if (b.credits > 0) b.credits -= 1;
}

/* ---------------------------------------------------------------- 接口 */

async function me(req, env, cors) {
  const user = await requireUser(req, env);
  if (!user) return json({ error: 'unauthorized' }, 401, cors);
  const b = await readBal(env, user.id);
  return json({
    credits: b.credits,
    paid: b.paid,
    sub: subActive(b) ? { until: b.sub.until, used: b.sub.used, quota: b.sub.quota } : null,
    packs: PACKS
  }, 200, cors);
}

async function interpret(req, env, cors) {
  const user = await requireUser(req, env);
  if (!user) return json({ error: 'unauthorized' }, 401, cors);

  const { prompt } = await req.json();
  if (!prompt || typeof prompt !== 'string' || prompt.length > 8000) {
    return json({ error: 'bad_prompt' }, 400, cors);
  }

  const bal = await readBal(env, user.id);
  if (!canRead(bal)) return json({ error: 'no_credits' }, 402, cors);

  const upstream = await fetch(env.AI_BASE_URL.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.AI_API_KEY },
    body: JSON.stringify({
      model: env.AI_MODEL,
      temperature: 0.8,
      stream: true,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt }
      ]
    })
  });

  if (!upstream.ok) {
    const detail = (await upstream.text()).slice(0, 300);
    return json({ error: 'upstream', status: upstream.status, detail }, 502, cors);
  }

  // 上游确实开始回话了才扣，失败的不收费。重新读一次再写，
  // 免得用上面那次读数覆盖掉期间到账的支付
  const after = await readBal(env, user.id);
  consume(after);
  await writeBal(env, user.id, after);

  return new Response(upstream.body, {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': upstream.headers.get('content-type') || 'text/event-stream',
      'Cache-Control': 'no-store'
    }
  });
}

async function invoice(req, env, cors) {
  const user = await requireUser(req, env);
  if (!user) return json({ error: 'unauthorized' }, 401, cors);

  const { pack } = await req.json();
  const p = PACKS[pack];
  if (!p) return json({ error: 'bad_pack' }, 400, cors);

  // provider_token 留空 + currency: 'XTR' 才是 Stars。数字商品只能这么卖。
  const body = {
    title: p.title,
    description: p.desc,
    payload: `pack:${pack}:${user.id}`,
    currency: 'XTR',
    prices: [{ label: p.title, amount: p.stars }]
  };
  // 不写 subscription_period 就是一次性付款；写了才是自动续费的订阅
  if (p.sub) body.subscription_period = SUB_PERIOD_SEC;

  const r = await tg(env, 'createInvoiceLink', body);
  if (!r.ok) return json({ error: 'invoice_failed', detail: r.description }, 502, cors);
  return json({ url: r.result }, 200, cors);
}

/* -------------------------------------------------------------- 牌册同步 */
// 牌册原来只存在 localStorage，换设备、清浏览器数据就没了——付费买的解读也跟着丢。
// 这里按 Telegram user id 存一份，两边合并。
//
// 合并策略：按 id 取并集 + 删除墓碑。
//   · 只取并集的话，在一台设备上删掉的记录，会被另一台设备上还没同步的旧副本复活；
//   · 整表覆盖的话，另一台设备新起的卦直接没了。所以删除要记墓碑，墓碑带时间戳，
//     压过比它更早的记录；而「撤销删除」会把记录的 updatedAt 刷到比墓碑更新，记录就又活过来。
//   · 墓碑只留 90 天，过期清掉，免得键一直长。
//
// 记录内容完全来自客户端，这里一律当不可信输入：字段白名单、长度截断、条数上限。
// 不这样做的话，一个改过的客户端能把 KV 当免费网盘用。

const savedKey = id => 's:' + id;
const SAVED_MAX = 50;              // 和前端 HISTORY_MAX 一致
const SAVED_BODY_MAX = 256 * 1024; // 50 条带 AI 解读的记录远小于这个数
const TOMB_TTL = 90 * DAY;

const clampStr = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const clampInt = (v, lo, hi) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.trunc(n))) : lo;
};
// 卦的二进制串：必须正好 6 位 0/1。不合法的整条丢掉，不猜。
const isBin = v => typeof v === 'string' && /^[01]{6}$/.test(v);

function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = clampStr(raw.id, 64);
  if (!id) return null;
  if (!isBin(raw.binary)) return null;

  const lines = Array.isArray(raw.hexagramLines) && raw.hexagramLines.length === 6
    ? raw.hexagramLines.map(n => clampInt(n, 6, 9))
    : null;
  const yaos = Array.isArray(raw.changingYaos)
    ? raw.changingYaos.map(n => clampInt(n, 0, 5)).slice(0, 6)
    : [];

  const item = {
    id,
    question: clampStr(raw.question, 200),
    gua: clampStr(raw.gua, 40),
    symbol: clampStr(raw.symbol, 40),
    title: clampStr(raw.title, 80),
    binary: raw.binary,
    hexagramLines: lines,
    changeBinary: isBin(raw.changeBinary) ? raw.changeBinary : null,
    hasChange: !!raw.hasChange,
    changingYaos: yaos,
    date: clampStr(raw.date, 64),
    createdAt: clampStr(raw.createdAt, 64) || null,
    method: clampStr(raw.method, 24) || null,
    updatedAt: clampInt(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER)
  };
  // AI 解读是唯一「花了钱」的东西，原样留（只截断长度），不能丢
  if (typeof raw.aiReading === 'string' && raw.aiReading) item.aiReading = raw.aiReading.slice(0, 8000);
  return item;
}

function sanitizeTombstones(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, ts] of Object.entries(raw)) {
    if (!id || id.length > 64) continue;
    const t = clampInt(ts, 0, Number.MAX_SAFE_INTEGER);
    if (t) out[id] = t;
  }
  return out;
}

// 并集 + 墓碑。items 按 updatedAt 倒序返回，前端直接当牌册顺序用。
function mergeSaved(stored, incoming, now) {
  const tombs = { ...stored.deleted, ...incoming.deleted };
  for (const [id, ts] of Object.entries(tombs)) {
    // 客户端时钟偏快时墓碑会带未来时间，不夹住的话它永远不过期
    if (ts > now) tombs[id] = now;
    if (now - tombs[id] > TOMB_TTL) delete tombs[id];
  }

  const byId = new Map();
  for (const raw of [...stored.items, ...incoming.items]) {
    const item = sanitizeItem(raw);
    if (!item) continue;
    // 同样夹住记录的时间戳：客户端时钟偏快的设备，它的记录会带未来时间，
    // 墓碑（记的是服务端 now）就永远压不过它，那条记录会变成删不掉
    if (item.updatedAt > now) item.updatedAt = now;
    const prev = byId.get(item.id);
    // 同一条记录两边都有时留新的。AI 解读只在其中一边有的话，以有解读那份为准，
    // 否则「解读刚写好、另一台设备的旧副本先到」会把花钱买的内容抹掉。
    if (!prev || item.updatedAt > prev.updatedAt) byId.set(item.id, item);
    else if (item.updatedAt === prev.updatedAt && item.aiReading && !prev.aiReading) byId.set(item.id, item);
  }

  const items = [];
  for (const item of byId.values()) {
    const ts = tombs[item.id];
    if (ts && ts >= item.updatedAt) continue;   // 删除时间不早于记录 → 这条已删
    items.push(item);
  }
  items.sort((a, b) => b.updatedAt - a.updatedAt);

  // 超出上限的记进墓碑，而不是直接丢：否则另一台设备再同步时又把它们送回来。
  // 墓碑取 now 和记录自身 updatedAt 里较大的那个——客户端时钟快于服务端时，
  // 记 now 会让墓碑比记录还旧，下一次同步这条就复活了。
  const keep = items.slice(0, SAVED_MAX);
  for (const item of items.slice(SAVED_MAX)) tombs[item.id] = Math.max(now, item.updatedAt);

  return { items: keep, deleted: tombs, updatedAt: now };
}

async function readSaved(env, id) {
  const raw = await env.KV.get(savedKey(id));
  if (!raw) return { items: [], deleted: {} };
  try {
    const p = JSON.parse(raw);
    return {
      items: Array.isArray(p.items) ? p.items : [],
      deleted: p.deleted && typeof p.deleted === 'object' ? p.deleted : {}
    };
  } catch (e) { return { items: [], deleted: {} }; }
}

async function saved(req, env, cors) {
  const user = await requireUser(req, env);
  if (!user) return json({ error: 'unauthorized' }, 401, cors);

  if (req.method === 'GET') {
    const s = await readSaved(env, user.id);
    return json({ items: s.items, deleted: s.deleted }, 200, cors);
  }
  if (req.method !== 'PUT') return json({ error: 'method_not_allowed' }, 405, cors);

  const text = await req.text();
  if (text.length > SAVED_BODY_MAX) return json({ error: 'too_large' }, 413, cors);

  let body;
  try { body = JSON.parse(text); } catch (e) { return json({ error: 'bad_json' }, 400, cors); }
  if (!body || typeof body !== 'object') return json({ error: 'bad_body' }, 400, cors);

  const stored = await readSaved(env, user.id);
  const merged = mergeSaved(stored, {
    items: Array.isArray(body.items) ? body.items.slice(0, SAVED_MAX * 2) : [],
    deleted: sanitizeTombstones(body.deleted)
  }, Date.now());

  await env.KV.put(savedKey(user.id), JSON.stringify(merged));
  return json({ items: merged.items, deleted: merged.deleted }, 200, cors);
}

/* -------------------------------------------------------------- webhook */

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  return r.json();
}

// 把钱换成权益。同一笔 charge_id 只处理一次——Telegram 会重投 webhook。
async function grant(env, uid, pack, sp) {
  const chargeId = sp.telegram_payment_charge_id;
  if (chargeId && (await env.KV.get('c:' + chargeId))) return false;

  const p = PACKS[pack];
  const now = Date.now();
  const b = await readBal(env, uid);

  if (p.sub) {
    // 续费时会带 subscription_expiration_date，直接采信；没有就按 30 天顺延。
    // 并发订阅多份只会留最后一份——Stars 允许同时订阅多份，我们不按份数叠加。
    const exp = sp.subscription_expiration_date ? sp.subscription_expiration_date * 1000 : 0;
    b.sub = {
      until: exp > now ? exp : now + SUB_PERIOD_SEC * 1000,
      periodStart: now,
      used: 0,
      quota: SUB_QUOTA,
      chargeId
    };
  } else {
    b.credits += p.credits;
    b.paid += p.credits;
  }

  await writeBal(env, uid, b);
  if (chargeId) await env.KV.put('c:' + chargeId, '1', { expirationTtl: 60 * 60 * 24 * 365 });
  return true;
}

function thankText(p, sp) {
  if (p.sub) {
    const until = sp.subscription_expiration_date
      ? new Date(sp.subscription_expiration_date * 1000).toISOString().slice(0, 10)
      : '';
    return `Subscribed${until ? ' until ' + until : ''}. It renews every 30 days — /cancel to stop renewing, /status to check.`;
  }
  return `+${p.credits} readings added. Open the app to use them.`;
}

async function webhook(req, env) {
  if (env.WEBHOOK_SECRET && req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }

  const u = await req.json();

  if (u.pre_checkout_query) {
    await tg(env, 'answerPreCheckoutQuery', { pre_checkout_query_id: u.pre_checkout_query.id, ok: true });
    return new Response('ok');
  }

  const msg = u.message;
  if (!msg) return new Response('ok');
  const chatId = msg.chat && msg.chat.id;

  if (msg.successful_payment) {
    const sp = msg.successful_payment;
    const [, pack, uid] = (sp.invoice_payload || '').split(':');
    const p = PACKS[pack];
    if (p && uid) {
      const granted = await grant(env, uid, pack, sp);
      // 重投的旧事件不再回一次话，否则用户会看到两条「已到账」
      if (granted) await tg(env, 'sendMessage', { chat_id: chatId, text: thankText(p, sp) });
    }
    return new Response('ok');
  }

  const text = (msg.text || '').trim();

  // Telegram 要求所有卖数字商品的 Bot 都能处理 /paysupport
  if (text === '/paysupport') {
    await tg(env, 'sendMessage', {
      chat_id: chatId,
      text: 'Payment questions: reply to this message with your Telegram username and the approximate time of the purchase. '
        + 'Refunds are handled within 7 days. Subscriptions renew every 30 days — /cancel stops the renewal, '
        + 'and you keep access until the end of the paid period.'
    });
    return new Response('ok');
  }

  if (text === '/status') {
    const b = await readBal(env, msg.from.id);
    const lines = [];
    if (subActive(b)) {
      const until = new Date(b.sub.until).toISOString().slice(0, 10);
      lines.push(`Subscription: active until ${until} (${subLeft(b)} of ${b.sub.quota} readings left this period).`);
      if (b.sub.canceled) lines.push('Renewal is off — it will not be charged again.');
    } else {
      lines.push('Subscription: none.');
    }
    lines.push(`Reading credits: ${b.credits}.`);
    await tg(env, 'sendMessage', { chat_id: chatId, text: lines.join('\n') });
    return new Response('ok');
  }

  if (text === '/cancel') {
    const b = await readBal(env, msg.from.id);
    if (!subActive(b) || !b.sub.chargeId) {
      await tg(env, 'sendMessage', { chat_id: chatId, text: 'No active subscription to cancel.' });
      return new Response('ok');
    }
    // Stars 订阅只能由 Bot 关掉续费，用户自己取消不了，所以这条命令必须有
    const r = await tg(env, 'editUserStarSubscription', {
      user_id: msg.from.id,
      telegram_payment_charge_id: b.sub.chargeId,
      is_canceled: true
    });
    const until = new Date(b.sub.until).toISOString().slice(0, 10);
    if (r.ok) {
      b.sub.canceled = true;
      await writeBal(env, msg.from.id, b);
      await tg(env, 'sendMessage', {
        chat_id: chatId,
        text: `Renewal stopped. You keep full access until ${until}, and you will not be charged again.`
      });
    } else {
      await tg(env, 'sendMessage', {
        chat_id: chatId,
        text: 'Could not cancel just now. Please try again later or use /paysupport.'
      });
    }
    return new Response('ok');
  }

  if (text.startsWith('/start')) {
    const appUrl = (env.APP_URL || '').replace(/^https?:\/\//, '');
    await tg(env, 'sendMessage', {
      chat_id: chatId,
      text: 'Cast six coins, read the hexagram.\n\nTap below to open.',
      reply_markup: appUrl ? { inline_keyboard: [[{ text: 'Open 天衍', url: 'https://t.me/' + (env.BOT_USERNAME || '') + '/' + (env.APP_SHORT_NAME || 'app') }]] } : undefined
    });
  }

  return new Response('ok');
}
