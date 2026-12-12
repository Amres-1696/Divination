// ritual —— 起卦仪式(HexRitual)：圆图当刻度盘 → 六次掷钱、每爻去掉半段弧 → 剩下一卦
// 卦象在仪式前已经算好（铜钱随机或生辰取数），仪式负责把它一爻一爻揭出来。
// 只用 style / classList / sleep 和可选的 Cosmos，测试环境里也能跑完。


class HexRitual {
    // mode：'full' 一爻一爻掷；'quick' 点一次六爻连掷，各处停顿也短一些
    // note：推演类起法开头那一行小字（铜钱起卦不用）
    constructor(stage, finalGua, hexLines, change, method, mode, note) {
        this.stage = stage;
        this.finalGua = finalGua;
        this.hexLines = hexLines;
        this.change = change;
        // 铜钱之外的起法都是取数推演：不掷钱，六爻一根根显出来
        this.method = METHODS[method] ? method : 'coin';
        this.derived = this.method !== 'coin';
        this.note = note || '';
        this.quick = mode === 'quick';
        this.cast = 0;
        const bits = hexLines.map(n => (n === 7 || n === 9) ? '1' : '0');
        this.value = shaoValue(bits.slice().reverse().join(''));
        this.chosenCard = null;
        this.dead = false;
        this._cancelCast = null;
    }
    // 跳过后停止一切后续动作，避免旧仪式继续改动图层或监听按键
    abort() {
        this.dead = true;
        this._ended = true;
        if (this._cancelCast) this._cancelCast();
        if (this._coins3d) this._coins3d.destroy();
    }
    async run() {
        this.buildStage();
        await this.actUnfold();
        await this.actCast();
        await this.actSettle();
    }
    buildStage() {
        // 圆心那一块：状态、铜钱、正在长出来的卦、掷钱按钮。圆图（Cosmos）以它的中心为圆心
        this.stage.innerHTML = `
<div class="dial-core" id="dialCenter">
  <p class="ritual-status" id="ritualStatus" aria-live="polite"></p>
  <div class="coins" id="coins">${buildCoin()}${buildCoin()}${buildCoin()}</div>
  <div class="cast-build" id="castBuild">${buildHexBars(null, [], 'hx-build')}</div>
  <div class="cast-actions" id="castActions"></div>
  <div class="ritual-foot"><button type="button" class="ritual-skip" id="ritualSkip">跳过，直接看结果</button></div>
</div>
<p class="sr-only" id="gridCount" aria-live="polite"></p>`;
        this.statusEl = this.stage.querySelector('#ritualStatus');
        this.countEl = this.stage.querySelector('#gridCount');
        this.coinsEl = this.stage.querySelector('#coins');
        this.buildEl = this.stage.querySelector('#castBuild');
        this.actionsEl = this.stage.querySelector('#castActions');
        if (this.stage.classList) {
            this.stage.classList.add('pre');
            if (this.derived) this.stage.classList.add('by-birth');
        }
        // 立体铜钱：素材在首页就开始取了。到了这里已经取到的，趁圆图展开先把画布搭好、预热；还在取的，取到了再搭
        if (!this.derived && typeof Coins3D !== 'undefined') {
            this.ensure3d();
            Coins3D.preload().then(() => this.ensure3d());
        }
        const skipBtn = this.stage.querySelector('#ritualSkip');
        if (skipBtn) skipBtn.addEventListener('click', () => { if (this._onSkip) this._onSkip(); });
    }
    setStatus(main, sub) {
        const html = `<span class="ritual-status-main">${main}</span>` +
            (sub ? `<span class="ritual-status-sub">${sub}</span>` : '');
        this.statusEl.innerHTML = html;
    }
    async actUnfold() {
        if (this.dead) return;
        this.setStatus('六十四卦', '每定一爻，圆图上的卦减半');
        if (typeof Cosmos !== 'undefined') Cosmos.toDial();
        await sleep(this.quick ? 250 : 450);
        if (this.dead) return;
        if (this.stage.classList) this.stage.classList.remove('pre');
        await sleep(this.quick ? 500 : 900);
        if (this.dead) return;
    }
    async actCast() {
        if (this.dead) return;
        if (this.derived) {
            const head = { time: '按此刻取数', number: '按所报的数取数' }[this.method] || '按生辰取数';
            this.setStatus(head, this.note);
            await sleep(this.quick ? 350 : 700);
            if (this.dead) return;
            for (let i = 0; i < 6; i++) {
                if (this.dead) return;
                await this.revealLine(i, false);
            }
            return;
        }
        const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        const wide = (window.innerWidth || 1000) > 768 && !coarse;
        if (this.quick) this.setStatus('六爻连掷', wide ? '点击「掷钱」或按空格，六爻连续掷完' : '点击「掷钱」，六爻连续掷完');
        else this.setStatus('第一爻', wide ? '点击「掷钱」或按空格，自下而上掷六次' : '点击「掷钱」，自下而上掷六次');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cast-btn';
        btn.textContent = '掷钱';
        this.actionsEl.appendChild(btn);
        if (btn.focus) btn.focus({ preventScroll: true });

        return new Promise((resolve, reject) => {
            let busy = false;
            const onKey = (e) => {
                if (e.key !== ' ' && e.key !== 'Enter') return;
                if (document.body?.classList?.contains('dialog-open')) return;
                if (['settingsPanel', 'historyPanel', 'confirmOverlay', 'shareImageContainer']
                    .some(id => document.getElementById && document.getElementById(id)?.classList?.contains('show'))
                    || (document.querySelector && document.querySelector('.detail-overlay.show'))) return;
                const tag = (e.target && e.target.tagName) || '';
                if (/INPUT|TEXTAREA|SELECT/.test(tag) || (e.target && e.target !== btn && tag === 'BUTTON')) return;
                e.preventDefault();
                cast();
            };
            const cleanup = () => {
                document.removeEventListener?.('keydown', onKey);
                btn.removeEventListener?.('click', cast);
                this._cancelCast = null;
            };
            const finish = () => {
                cleanup();
                resolve();
            };
            const cast = this._castHandler = async () => {
                if (busy || this.cast >= 6 || this.dead) return;
                busy = true;
                btn.disabled = true;
                try {
                    do {
                        await this.revealLine(this.cast, true);
                        if (this.dead) return;
                        this.cast++;
                    } while (this.quick && this.cast < 6);
                    if (this.cast >= 6) {
                        btn.remove();
                        finish();
                        return;
                    }
                    busy = false;
                    btn.disabled = false;
                    btn.textContent = `掷第${'一二三四五六'[this.cast]}爻`;
                    if (btn.focus) btn.focus({ preventScroll: true });
                } catch (error) {
                    cleanup();
                    reject(error);
                }
            };
            btn.addEventListener('click', cast);
            document.addEventListener('keydown', onKey);
            this._cancelCast = finish;
        });
    }
    // 搭立体铜钱的画布（素材取到了才搭；搭不成就一直用平面铜钱）。中途才取到的，从下一掷起换成立体的
    ensure3d() {
        if (this._coins3d || this._3dFailed || this._ended || this.dead || this.derived || typeof Coins3D === 'undefined' || !Coins3D.ready()) return;
        const first = this.coinsEl.querySelector && this.coinsEl.querySelector('.coin');
        const px = (first && first.offsetWidth) || 48;
        this._coins3d = Coins3D.attach(this.coinsEl, px);
        if (!this._coins3d) this._3dFailed = true;
    }
    // 立体铜钱：返回最后一枚着地还要多少毫秒；用不了就照旧翻平面铜钱（不返回）
    tossCoins(line) {
        this.ensure3d();
        if (this._coins3d) {
            const duration = this._coins3d.toss(line, this.quick);
            if (Number.isFinite(duration) && duration >= 0) return duration;
            this._coins3d = null;
            this._3dFailed = true;
        }
        const bei = LINE_TO_BEI[line];
        const coins = Array.from(this.coinsEl.querySelectorAll ? this.coinsEl.querySelectorAll('.coin') : []);
        const order = [0, 1, 2].sort(() => Math.random() - 0.5);
        coins.forEach(c => {
            c.classList.remove('toss-zi', 'toss-bei', 'landed');
        });
        if (coins[0]) void coins[0].offsetHeight;
        coins.forEach((c, k) => {
            const isBei = order.indexOf(k) < bei;
            c.style.setProperty('--dur', (this.quick ? 300 + Math.random() * 100 : 560 + Math.random() * 260) + 'ms');
            c.style.setProperty('--turns', String(this.quick ? 2 + Math.floor(Math.random() * 2) : 3 + Math.floor(Math.random() * 3)));
            c.classList.add(isBei ? 'toss-bei' : 'toss-zi');
        });
    }
    async revealLine(i, withCoins) {
        if (this.dead) return;
        const line = this.hexLines[i];
        const moving = this.change.changingYaos.includes(i);
        if (withCoins) {
            // 素材还在路上的话稍等一下（最多 1.5 秒），尽量让第一把就是立体铜钱
            if (!this._coins3d && typeof Coins3D !== 'undefined' && Coins3D.pending && Coins3D.pending()) {
                await Promise.race([Coins3D.preload(), sleep(1500)]);
                if (this.dead) return;
            }
            haptic(10);
            const land = this.tossCoins(line);
            await sleep(typeof land === 'number' ? land + (this.quick ? 60 : 160) : (this.quick ? 430 : 880));
        }
        if (this.dead) return;
        const bar = this.buildEl.querySelector(`[data-i="${i}"]`);
        if (bar && bar.classList) {
            bar.classList.remove('empty');
            bar.classList.add((line === 7 || line === 9) ? 'yang' : 'yin', 'drop');
            if (moving) bar.classList.add('chg');
        }
        const typeText = YAO_TYPE_CN[line] + (moving ? '，动爻' : '');
        const bei = LINE_TO_BEI[line];
        this.setStatus(`${yaoLabel(line, i)}　${typeText}`,
            withCoins ? COIN_FACE_CN[bei] : `第${'一二三四五六'[i]}爻`);
        const left = 64 >> (i + 1);
        const leftText = left === 1 ? '只剩这一卦' : left === 2 ? '还剩两卦' : `还剩${toChineseNum(left)}卦`;
        this.countEl.textContent = leftText;
        // 圆图转到位要花的时间。掷钱时下一爻等人来点；生辰起卦是自己往下走的，
        // 得等这一下转完再出下一爻，不然圆图转到一半又被拽去别处，来回晃
        const turn = withCoins ? (this.quick ? 420 : 900) : (this.quick ? 320 : 600);
        if (typeof Cosmos !== 'undefined') Cosmos.narrow(i, shaoBit(this.value, i), leftText, turn);
        if (!withCoins) { await sleep(turn + (this.quick ? 60 : 200)); return; }
        await sleep(this.quick ? 150 : 420);
    }
    async actSettle() {
        if (this.dead) return;
        if (typeof Cosmos !== 'undefined') Cosmos.settle(this.value, '只剩这一卦');
        this.setStatus(this.finalGua[0], this.change.hasChange && this.change.changeGua
            ? `${'一两三四五六'[this.change.changingYaos.length - 1]}爻动，之卦为${this.change.changeGua[0]}` : '没有动爻');
        this.chosenCard = { cosmosValue: this.value };
        await sleep(this.quick ? 700 : 1200);
        if (this.dead) return;
        if (this.stage.classList) this.stage.classList.add('settling');
        await sleep(320);
        if (this.dead) return;
        this._ended = true;
        if (this._coins3d) this._coins3d.destroy();
    }
}

// 起卦前的一句开场：首页内容依次退场，句子逐字浮现在圆心。
// 每次打开页面只出现一次，之后起卦只留首页退场的那一小段；出现时点一下或按 Esc 可以直接过去
let _invocationShown = false;
async function showInvocation(signal, question = '') {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
        _invocationShown = true;
        return;
    }
    document.body.classList.add('casting');
    const cancelled = new Promise(resolve => {
        signal?.addEventListener('abort', resolve, { once: true });
    });
    if (_invocationShown) {
        await Promise.race([sleep(420), cancelled]);
        document.body.classList.remove('casting');
        return;
    }
    _invocationShown = true;
    // 未填写所问或只按生辰取卦时，使用同一句简短开场。
    const text = question ? '所问既定，六爻将起' : '六爻将起';
    const inv = document.createElement('div');
    inv.className = 'invocation';
    inv.innerHTML = '<p>' + text.split('').map((ch, i) => `<span style="--k:${i}">${ch}</span>`).join('') + '</p>';
    document.body.appendChild(inv);
    let dismiss = () => {};
    const tapped = new Promise(resolve => { dismiss = resolve; });
    // 不听回车和空格：起卦本身就是回车触发的，那一下按键还在往上冒泡
    const onKey = e => {
        if (e.key === 'Escape' && !document.body.classList.contains('dialog-open')) dismiss();
    };
    inv.addEventListener('click', () => dismiss());
    document.addEventListener('keydown', onKey);
    await Promise.race([sleep(1650), tapped, cancelled]);
    if (document.removeEventListener) document.removeEventListener('keydown', onKey);
    inv.classList.add('fade-out');
    if (!signal?.aborted) await Promise.race([sleep(380), cancelled]);
    inv.remove();
    document.body.classList.remove('casting');
}
