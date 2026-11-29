'use strict';

/* ================= таймер виводу =================
   Мінімальні суми читаються з js/withdraw.js як ТЕКСТ (файл не виконується).
   Якщо прочитати не вдалося (наприклад, сторінка відкрита через file://) — беремо запасні значення. */
const WD_SOURCE = 'js/withdraw.js?v=19';
const WD_FALLBACK = {BTC: 85e-5, ETH: .014, SOL: .6, DOGE: 220, BNB: .06, LTC: 5, XRP: 40, TRX: 300, POL: 300};
const WD_GAME_TOKENS = new Set(['rlt', 'rst', 'hmt']);   // ігрові токени не виводяться
const WD_STORE = {balance: 'wd_balances', min: 'wd_custom_min', date: 'wd_show_date', open: 'wd_open', sort: 'wd_sort'};

const wd = {mins: WD_FALLBACK, fromFile: false, power: 0, league: ''};

const wdRead = key => { try { return JSON.parse(store.get(key)) || {}; } catch (e) { return {}; } };

function parseMinimums(source) {
    const block = source.match(/\{BTC:[\d.e+-]+,ETH:[^{}]*\}/);
    if (!block) return null;
    const mins = {};
    for (const [, coin, value] of block[0].matchAll(/([A-Z]+):([\d.]+(?:e[+-]?\d+)?)/g)) mins[coin] = Number(value);
    return mins.DOGE > 0 ? mins : null;
}

async function loadMinimums() {
    try {
        const response = await fetch(WD_SOURCE);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const mins = parseMinimums(await response.text());
        if (!mins) throw new Error('суми не знайдено у файлі');
        wd.mins = mins;
        wd.fromFile = true;
    } catch (e) {
        console.warn('Таймер виводу: використано запасні суми.', e.message);
    }
    renderWithdraw();
}

function formatWait(days) {
    const totalHours = Math.ceil(days * 24);
    const d = Math.floor(totalHours / 24), h = totalHours % 24;
    const months = Math.floor(d / 30), rest = d % 30;
    const part = (n, key, fb) => `${n} ${t(key, fb)}`;
    if (months) return part(months, 'wd_month', 'міс') + ' ' + part(rest, 'wd_day', 'д');
    if (d) return part(d, 'wd_day', 'д') + ' ' + part(h, 'wd_hour', 'год');
    return part(h, 'wd_hour', 'год');
}

/** курс монети в доларах (CoinGecko); 0 — якщо ще не завантажений */
function wdPrice(coin) {
    if (USD_DIRECT.has(coin)) return 1;
    const {geckoId} = coinConfig(coin);
    return (geckoId && state.prices[geckoId]) || 0;
}
const wdUsd = v => '$' + v.toFixed(v > 0 && v < .01 ? 4 : 2);

const wdNumber = (v, prec) => String(parseFloat(v.toFixed(prec)));

/** Викликається з syncMarket (нова потужність/ліга), а також без аргументів для перемалювання. */
function renderWithdraw(power, league) {
    if (power !== undefined) Object.assign(wd, {power, league});
    const body = $('wdBody');
    if (!body) return;

    const income = new Map((wd.league ? buildCoinRows(wd.power, wd.league, null) : [])
        .map(r => [r.name, r]));
    // порядок і склад монет — як у головній таблиці; без даних ліги показуємо всі монети з порогами
    const coins = (income.size ? [...income.keys()] : Object.keys(wd.mins).map(c => c.toLowerCase()))
        .filter(c => !WD_GAME_TOKENS.has(c) && wd.mins[c.toUpperCase()] > 0);

    // рядки перестворюємо лише коли змінився список монет, щоб не губився курсор у полі
    const signature = [...coins].sort().join();
    if (body.dataset.coins !== signature) {
        body.dataset.coins = signature;
        body.innerHTML = coins.map(c => `<tr data-coin="${c}">
<td class="coin-cell"><img class="coin-icon" src="images/symbols/${c}.svg" width="24" height="24" alt=""><span>${c.toUpperCase()}</span><small class="wd-daily"></small></td>
<td><input type="number" class="wd-balance" min="0" step="any" placeholder="0" inputmode="decimal"></td>
<td><input type="number" class="wd-min" min="0" step="any" inputmode="decimal"><small class="usd wd-min-usd"></small></td>
<td class="wd-left"></td>
<td class="wd-time"></td></tr>`).join('');
    }

    const balances = wdRead(WD_STORE.balance), custom = wdRead(WD_STORE.min);
    const showDate = store.get(WD_STORE.date) === '1';
    const locale = document.documentElement.lang || 'uk';

    const order = [];
    for (const row of body.rows) {
        const coin = row.dataset.coin;
        const balanceIn = row.querySelector('.wd-balance'), minIn = row.querySelector('.wd-min');
        const min = custom[coin] ?? wd.mins[coin.toUpperCase()];
        const balance = num(balances[coin]);
        if (document.activeElement !== balanceIn) balanceIn.value = balances[coin] ?? '';
        if (document.activeElement !== minIn) minIn.value = min;
        minIn.classList.toggle('custom', custom[coin] !== undefined);

        const data = income.get(coin);
        const prec = data ? data.prec : 8;
        const left = Math.max(0, min - balance);
        row.querySelector('.wd-left').textContent = wdNumber(left, prec);

        const price = wdPrice(coin);
        const dailyUsd = data ? data.usdPrice : 0;
        row.querySelector('.wd-min-usd').textContent = price && min > 0 ? '≈ ' + wdUsd(min * price) : '';
        row.querySelector('.wd-daily').textContent = dailyUsd > 0
            ? `+${wdUsd(dailyUsd)}/${t('wd_day', 'д')}` : '';

        const cell = row.querySelector('.wd-time');
        const days = data && data.dailyRaw > 0 ? left / data.dailyRaw : Infinity;
        order.push({row, dailyUsd, days: min > 0 && left === 0 ? 0 : (min > 0 ? days : Infinity)});
        cell.className = 'wd-time';
        if (min > 0 && left === 0) {
            cell.textContent = t('wd_ready', '✅ Можна виводити');
            cell.classList.add('ready');
        } else if (!Number.isFinite(days) || !(min > 0)) {
            cell.textContent = '—';
        } else if (showDate) {
            const date = new Date(Date.now() + days * 864e5);
            cell.textContent = Number.isFinite(date.getTime())
                ? date.toLocaleDateString(locale, {day: 'numeric', month: 'short', year: 'numeric'}) : '—';
        } else {
            cell.textContent = formatWait(days);
        }
    }

    // сортування; поки користувач вводить число, рядки не переставляємо
    const sort = store.get(WD_STORE.sort) === 'fast' ? 'fast' : 'profit';
    if (!body.contains(document.activeElement)) {
        order.sort((a, b) => sort === 'fast'
            ? (a.days === b.days ? b.dailyUsd - a.dailyUsd : a.days - b.days)
            : b.dailyUsd - a.dailyUsd);
        order.forEach(o => body.appendChild(o.row));
    }
    document.querySelectorAll('[data-wd-sort]').forEach(b =>
        b.classList.toggle('active', b.dataset.wdSort === sort));

    $('wdHint').hidden = wd.power > 0 && income.size > 0;
    document.querySelectorAll('[data-wd-mode]').forEach(b =>
        b.classList.toggle('active', (b.dataset.wdMode === 'date') === showDate));
}

function initWithdraw() {
    const box = $('wdBox');
    if (!box) return;
    box.open = store.get(WD_STORE.open) === '1';
    box.addEventListener('toggle', () => store.set(WD_STORE.open, box.open ? '1' : '0'));

    box.addEventListener('click', e => {
        const sortBtn = e.target.closest('[data-wd-sort]');
        if (sortBtn) {
            store.set(WD_STORE.sort, sortBtn.dataset.wdSort);
            renderWithdraw();
            return;
        }
        const btn = e.target.closest('[data-wd-mode]');
        if (!btn) return;
        store.set(WD_STORE.date, btn.dataset.wdMode === 'date' ? '1' : '0');
        renderWithdraw();
    });
    // порожнє поле мінімуму повертає стандартну суму
    box.addEventListener('input', e => {
        const isMin = e.target.classList.contains('wd-min');
        if (!isMin && !e.target.classList.contains('wd-balance')) return;
        const key = isMin ? WD_STORE.min : WD_STORE.balance;
        const values = wdRead(key), coin = e.target.closest('tr').dataset.coin;
        if (e.target.value === '') delete values[coin];
        else values[coin] = Math.max(0, num(e.target.value));
        store.set(key, JSON.stringify(values));
        renderWithdraw();
    });
    box.addEventListener('focusout', () => setTimeout(renderWithdraw));
    document.addEventListener('langchange', () => renderWithdraw());

    renderWithdraw();
    loadMinimums();
}
