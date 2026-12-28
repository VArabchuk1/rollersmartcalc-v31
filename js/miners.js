'use strict';

/* ================= підбір майнерів на видалення ================= */
function filterMiners(miners) {
    const sellFilter = $('minerSellableFilterRec').value;
    const widthFilter = $('minerWidthFilterRec').value;
    const noSets = $('minerSetFilterRec').value !== 'all';

    return miners.filter(m =>
        (sellFilter === 'all' || m.sellable === (sellFilter === 'true')) &&
        (!noSets || m.isInSet === false) &&
        (widthFilter === 'all' || m.width === Number(widthFilter)));
}

/* ---- режим «% / потужність» ----
   Ефективний відсоток майнера ділимо на його потужність. Якщо в кімнаті є однакові майнери
   (однакова назва + рівень), відсоток рахується лише з одного, тому повтор (DUPE) має відсоток 0. */
const minerKey = m => `${m.name}|${m.levelLabel}`;

function pctPerPower(m) {
    const pct = m.isDupe ? 0 : (m.bonusPct || 0);
    if (!(m.power > 0)) return pct > 0 ? Infinity : 0;
    return pct / m.power;
}

/** Від найбільшого відношення до найменшого; при рівності — спершу менша потужність.
    Щоб розвернути порядок, поміняй місцями 1 і -1 у рядку з rb > ra. */
function compareByRatio(a, b) {
    const ra = pctPerPower(a), rb = pctPerPower(b);
    if (ra !== rb) return rb > ra ? 1 : -1;
    return (a.power - b.power) || a.name.localeCompare(b.name);
}

/** Додає в блок сортування варіант «% / потужність», якщо його немає в index.html */
function ensureRatioSortOption() {
    if (document.querySelector('input[name="minerSortDir"][value="ratio"]')) return;
    const row = document.querySelector('.sort-row');
    if (!row) return;
    const label = document.createElement('label');
    label.innerHTML = '<input type="radio" name="minerSortDir" value="ratio"><span data-lang="sort_ratio">% / потужність</span>';
    row.appendChild(label);
}
ensureRatioSortOption();

/** Другий прохід: два варіанти, щоб різниця після змін була якомога ближчою до нуля.
    plus  — найменша різниця, що лишається ≥ 0;  minus — найменша різниця, що йде в мінус.
    Варіант = додатково зняти ще одну групу або поміняти одну зі знятих на іншу (swapFor). */
function pickBalanceOptions(list, chosen, P, B, diffOf) {
    const chosenSet = new Set(chosen);
    const rest = list.filter(g => !chosenSet.has(g));
    const D = diffOf(P, B);
    let plus = null, minus = null;

    const consider = (g, swapFor, diff) => {
        if (diff >= 0) {
            if (diff < D && (!plus || diff < plus.diff)) plus = {g, swapFor, diff};
        } else if (!minus || diff > minus.diff) {
            minus = {g, swapFor, diff};
        }
    };
    for (const g of rest) {
        consider(g, null, diffOf(P - g.power, B - g.pct));
        for (const c of chosen) consider(g, c, diffOf(P + c.power - g.power, B + c.pct - g.pct));
    }
    return [plus, minus].filter(Boolean);
}

function suggestMinersToRemove() {
    const target = $('minerPower').value;
    if (!target) return;

    const sortRadio = document.querySelector('input[name="minerSortDir"]:checked');
    const sortBy = sortRadio ? sortRadio.value : 'name';
    const byRatio = sortBy === 'ratio';

    const newPower = (parseFloat(target) || 0) * UNIT_GH[$('minerUnit').value];
    const newBonus = num($('minerBonus').value);

    const basePower = state.minersRaw;
    // чистий відсоток унікальних майнерів (як у калькуляторі); поки кімнати не завантажені — з API
    const baseBonus = (typeof state.uniqueBonusPct === 'number') ? state.uniqueBonusPct : state.bonusPercentClear;
    const baseEfficiency = basePower * (1 + baseBonus / 100);

    const tbodyId = 'minersTableBodyRecommendation';
    $(tbodyId).innerHTML = '';

    const toRemove = [];
    let tempPower = basePower;
    let tempBonus = baseBonus;
    const candidates = filterMiners(state.efficiency);
    const diffOf = (power, bonus) => (power + newPower) * (1 + (bonus + newBonus) / 100) - baseEfficiency;
    let options = [];

    if (byRatio) {
        // Однакові майнери (назва + рівень) розглядаються ОДНІЄЮ групою: знімаються всі копії разом.
        // Відсоток групи = відсоток однієї (унікальної) копії, віднімається один раз.
        // Відношення для черги = відсоток однієї копії / сумарна потужність усіх копій групи.
        // Окремо зняти лише дублікати не пропонуємо.
        const groups = new Map();
        for (const m of candidates) {
            const k = minerKey(m);
            let g = groups.get(k);
            if (!g) groups.set(k, g = {uniq: null, dupes: []});
            if (m.isDupe) g.dupes.push(m); else g.uniq = m;
        }
        const list = [...groups.values()].filter(g => g.uniq).map(g => {
            const pct = g.uniq.bonusPct || 0;
            const power = g.uniq.power + g.dupes.reduce((sum, d) => sum + d.power, 0);
            const ratio = power > 0 ? pct / power : (pct > 0 ? Infinity : 0);
            return {...g, pct, power, ratio};
        });
        // від найбільшого відношення до найменшого; при рівності — менша потужність. Для зворотного порядку поміняй 1 і -1.
        list.sort((a, b) => (a.ratio !== b.ratio ? (b.ratio > a.ratio ? 1 : -1) : (a.power - b.power) || a.uniq.name.localeCompare(b.uniq.name)));

        const chosen = [];
        for (const g of list) {
            const nextPower = tempPower - g.power;
            const nextBonus = tempBonus - g.pct;
            const testEfficiency = (nextPower + newPower) * (1 + (nextBonus + newBonus) / 100);
            if (testEfficiency < baseEfficiency) continue;   // група не вписується — пропускаємо
            toRemove.push({...g.uniq, lostPct: g.pct}, ...g.dupes.map(d => ({...d, lostPct: 0})));
            chosen.push(g);
            tempPower = nextPower;
            tempBonus = nextBonus;
        }
        options = pickBalanceOptions(list, chosen, tempPower, tempBonus, diffOf);
    } else {
        for (const m of candidates) {
            const nextPower = tempPower - m.power;
            const nextBonus = tempBonus - (!m.isDupe ? m.bonusPct : 0);
            const testEfficiency = (nextPower + newPower) * (1 + (nextBonus + newBonus) / 100);
            if (testEfficiency < baseEfficiency) break;   // межа: далі видаляти невигідно
            toRemove.push(m);
            tempPower = nextPower;
            tempBonus = nextBonus;
        }
    }

    const gainEl = $('minPowerGainResult');
    if (!toRemove.length) {
        gainEl.textContent = formatPower(0);
        return;
    }

    const withoutOld = tempPower * (1 + tempBonus / 100);
    const finalWithNew = (tempPower + newPower) * (1 + (tempBonus + newBonus) / 100);
    const oldLoss = baseEfficiency - withoutOld;
    const newGain = finalWithNew - withoutOld;
    gainEl.textContent = formatPower(newGain - oldLoss);

    // у режимі «% / потужність» порядок уже визначений відношенням
    if (sortBy === 'name') toRemove.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortBy === 'power') toRemove.sort((a, b) => a.power - b.power);

    renderOptimalTable(tbodyId, toRemove, oldLoss, newGain, options);
}

const sellText = sellable => sellable
    ? `<span class="yes" data-lang="filter_sellable_yes">${esc(t('filter_sellable_yes', 'Так'))}</span>`
    : `<span class="no" data-lang="filter_sellable_no">${esc(t('filter_sellable_no', 'Ні'))}</span>`;

function renderOptimalTable(tbodyId, miners, oldLoss, newGain, options = []) {
    const body = $(tbodyId);
    let totalPower = 0, totalPercent = 0;

    const rows = miners.map(m => {
        totalPower += m.power;
        totalPercent += m.lostPct !== undefined ? m.lostPct : (m.isDupe ? 0 : (m.bonusPct || 0));
        return `<tr>
<td class="miner-cell bold rec">${thumbHtml(m.name, 'thumb-50')}<div class="mn-info"><span class="mn-name">${esc(m.name)}</span> <br><small class="mn-lvl">${esc(m.levelLabel)}</small> ${TAGS_HTML(m)}${m.locationHtml}</div></td>
<td class="c-gray fs10 pad-sm">${formatPowerShort(m.power)}</td>
<td class="c-orange fs10 pad-sm">${m.realBonusDisplay}%</td>
<td class="yes fs10">${m.width}</td>
<td>${sellText(m.sellable)}</td>
</tr>`;
    });

    rows.push(`<tr>
<td class="tot-orange" data-lang="text_total">${esc(t('text_total', 'Усього:'))}</td>
<td class="tot-green">${formatPowerShort(totalPower)}</td>
<td class="tot-green">${totalPercent.toFixed(2)}%</td>
<td class="tot-green"><span data-lang="text_loss">Втрата</span><br>-${formatPower(oldLoss)}</td>
<td class="tot-green"><span data-lang="text_gain">Приріст</span><br>+${formatPower(newGain)}</td>
</tr>`);

    if (options.length) {
        rows.push(`<tr><td colspan="5" class="tot-orange" style="text-align:center">${esc(t('text_balance_options', 'Варіанти для точнішої різниці (+ / −)'))}</td></tr>`);
        for (const o of options) {
            const u = o.g.uniq, positive = o.diff >= 0;
            const copies = o.g.dupes.length + 1;
            const locs = [u, ...o.g.dupes].map(m => m.locationHtml).join('');
            const swap = o.swapFor ? `<br><small class="mn-lvl">↔ ${esc(o.swapFor.uniq.name)} ${esc(o.swapFor.uniq.levelLabel)}</small>` : '';
            const dupe = copies > 1 ? `<span class="tag tag-dupe">×${copies}</span>` : '';
            rows.push(`<tr>
<td class="miner-cell bold rec">${thumbHtml(u.name, 'thumb-50')}<div class="mn-info"><span class="mn-name">${positive ? '➕' : '➖'} ${esc(u.name)}</span> <br><small class="mn-lvl">${esc(u.levelLabel)}</small> ${dupe}${swap}${locs}</div></td>
<td class="c-gray fs10 pad-sm">${formatPowerShort(o.g.power)}</td>
<td class="c-orange fs10 pad-sm">${o.g.pct.toFixed(2)}%</td>
<td class="yes fs10">${u.width}</td>
<td style="font-weight:bold;color:${positive ? '#00ff88' : '#ff4757'}">${positive ? '+' : '-'}${formatPower(Math.abs(o.diff))}</td>
</tr>`);
        }
    }

    body.innerHTML = rows.join('');
    applyLanguage(body);
}

/* ================= пошук майнерів (серверний, з пагінацією) ================= */
const MINERS_PER_PAGE = 50;
let searchSeq = 0;

function renderMinersTable(miners) {
    const tbody = $('minersTableBody');
    if (!miners.length) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty-row">${esc(t('text_no_results', 'Нічого не знайдено'))}</td></tr>`;
        return;
    }
    tbody.innerHTML = miners.map(m => `<tr>
<td class="name-cell"><div class="nm">${esc(m.name)}</div>${thumbHtml(m.name, 'thumb-75')}</td>
<td><span>${formatPower(parseFloat(m.power))}</span></td>
<td><span>${m.realBonusDisplay || parseFloat(m.bonus).toFixed(2)}</span>%</td>
<td>${m.cells || 1}</td>
<td>${sellText(m.sellable)}</td>
</tr>`).join('');
    state.minersLoaded = true;
}

function renderPagination(current, incomingLength) {
    let html = '';
    if (current > 1) html += `<button class="pg-btn" type="button" data-page="${current - 1}">❮</button>`;
    html += `<span class="pg-cur">${current}</span>`;
    if (incomingLength >= MINERS_PER_PAGE) html += `<button class="pg-btn" type="button" data-page="${current + 1}">❯</button>`;
    $('paginationContainer').innerHTML = html;
}

async function handleMinerSearch(page = 1) {
    const seq = ++searchSeq;
    const loader = $('minersLoader');
    loader.hidden = false;

    const query = $('minerSearchInside').value.trim();
    const sellable = $('minerSellableFilter').value;
    const params = new URLSearchParams({page, per_page: String(MINERS_PER_PAGE)});
    if (query) params.append('q', query);
    if (sellable === 'true' || sellable === 'false') params.append('sellable', sellable);

    try {
        const miners = await fetchJson(`${ENDPOINTS.miners}?${params}`);
        if (seq !== searchSeq) return;          // прийшла застаріла відповідь
        loader.hidden = true;
        if (!Array.isArray(miners)) throw new Error('Unexpected response');
        renderMinersTable(miners);
        renderPagination(page, miners.length);
        applyLanguage($('minersTableBody'));
    } catch (error) {
        console.error('Помилка:', error);
        if (seq === searchSeq) loader.hidden = true;
    }
}

let searchTimeout;
function onSearchInput() {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => handleMinerSearch(), 500);
}
