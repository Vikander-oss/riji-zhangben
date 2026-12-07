'use strict';

/* ============================================================
   日记账本 · 前端逻辑
   - 日记 Tab：按日期倒序列出全部日记（列表形式），点条 → 编辑当天
   - 日历视图：月历 + 下方近期日记 / 本月账目，点日期写日记或记账
   - 账本 Tab：整年汇总 + 按月合计（可展开当月每日金额）+ 全年分类排行
   - 我的：数据概览、改密、导出
   通过飞牛 /cgi/ThirdParty/diarybook/ 反向代理访问，接口前缀自动适配
   ============================================================ */

const $ = (sel, el) => (el || document).querySelector(sel);
const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));

/* 通过飞牛桌面打开时路径是 /cgi/ThirdParty/diarybook/...
   直接访问端口时路径是 /，两种情况都要能请求到同一个后端 */
const BASE = (function () {
    const p = location.pathname || '/';
    const m = p.match(/^\/cgi\/ThirdParty\/[^/]+(?:[\/]index\.cgi)?/);
    return m ? (m[0] + '/') : '/';
})();
const API = BASE + 'api';

const CAT_EXPENSE = ['餐饮', '买菜', '交通', '购物', '居住', '水电燃气', '通讯', '医疗', '教育', '娱乐', '人情', '孩子', '其他'];
const CAT_INCOME = ['工资', '奖金', '兼职', '理财收益', '报销', '红包', '其他'];

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
const keyOf = (y, m, d) => y + '-' + pad2(m + 1) + '-' + pad2(d);

const money = (n) => Number(n || 0).toFixed(2);

const shortMoney = (n) => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 10000) return (v / 10000).toFixed(1) + '万';
    return String(Math.round(v * 100) / 100);
};

const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const weekdayOf = (dateStr) => {
    const p = dateStr.split('-');
    const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return WEEK[d.getDay()] || '';
};

/* ---------------------------- 农历（1900-2100，内置年表不联网） ---------------------------- */
/* 每个 16 进制数编码一年：低 4 位 = 闰月月份（0 表示无闰月），
   中间 12 位 = 1-12 月大小（1 = 30 天），第 17 位 = 闰月大小（1 = 30 天）。 */
const LUNAR_INFO = [
    0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900-1909
    0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910-1919
    0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920-1929
    0x06566, 0x0d4a0, 0x0ea50, 0x16a95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930-1939
    0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940-1949
    0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950-1959
    0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960-1969
    0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970-1979
    0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980-1989
    0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x05ac0, 0x0ab60, 0x096d5, 0x092e0, // 1990-1999
    0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000-2009
    0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010-2019
    0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020-2029
    0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030-2039
    0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040-2049
    0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06aa0, 0x1a6c4, 0x0aae0, // 2050-2059
    0x092e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060-2069
    0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070-2079
    0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080-2089
    0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090-2099
    0x0d520,                                                                                    // 2100
];

const LUNAR_DAY_NAMES = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
const LUNAR_MONTH_NAMES = ['正月', '二月', '三月', '四月', '五月', '六月',
    '七月', '八月', '九月', '十月', '冬月', '腊月'];
/* 农历节日（固定日期，除夕单独按腊月最后一天判断） */
const LUNAR_FESTS = {
    '1-1': '春节', '1-15': '元宵', '5-5': '端午', '7-7': '七夕',
    '8-15': '中秋', '9-9': '重阳', '12-8': '腊八',
};

const lunarLeapMonth = (y) => LUNAR_INFO[y - 1900] & 0xf;
const lunarLeapDays = (y) => (lunarLeapMonth(y) ? ((LUNAR_INFO[y - 1900] & 0x10000) ? 30 : 29) : 0);
const lunarMonthDays = (y, m) => ((LUNAR_INFO[y - 1900] & (0x10000 >> m)) ? 30 : 29);
const lunarYearDays = (y) => {
    let sum = 348;
    for (let i = 0x8000; i > 0x8; i >>= 1) sum += (LUNAR_INFO[y - 1900] & i) ? 1 : 0;
    return sum + lunarLeapDays(y);
};

/* 公历 → 农历：以 1900-01-31（农历庚子年正月初一）为基准累加天数 */
function solarToLunar(y, m, d) {
    if (!(y >= 1900 && y <= 2100)) return null;
    let offset = (Date.UTC(y, m - 1, d) - Date.UTC(1900, 0, 31)) / 86400000;
    let i, temp = 0, leap = 0;
    for (i = 1900; i < 2101 && offset > 0; i++) {
        temp = lunarYearDays(i);
        offset -= temp;
    }
    if (offset < 0) { offset += temp; i -= 1; }
    const ly = i;
    leap = lunarLeapMonth(ly);
    let isLeap = false;
    for (i = 1; i < 13 && offset > 0; i++) {
        if (leap > 0 && i === leap + 1 && !isLeap) {
            i -= 1;
            isLeap = true;
            temp = lunarLeapDays(ly);
        } else {
            temp = lunarMonthDays(ly, i);
        }
        if (isLeap && i === leap + 1) isLeap = false;
        offset -= temp;
    }
    if (offset === 0 && leap > 0 && i === leap + 1) {
        if (isLeap) { isLeap = false; } else { isLeap = true; i -= 1; }
    }
    if (offset < 0) { offset += temp; i -= 1; }
    return { y: ly, m: i, d: offset + 1, isLeap: isLeap };
}

/* 某一公历日的农历信息；越界或非法日期返回 null */
function lunarOf(dateStr) {
    const p = String(dateStr || '').split('-');
    if (p.length !== 3) return null;
    const y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    if (!y || !m || !d) return null;
    const l = solarToLunar(y, m, d);
    if (!l) return null;
    const monthName = LUNAR_MONTH_NAMES[l.m - 1] || '';
    const dayName = LUNAR_DAY_NAMES[l.d - 1] || '';
    let fest = '';
    if (!l.isLeap) {
        fest = LUNAR_FESTS[l.m + '-' + l.d] || '';
        if (!fest && l.m === 12 && l.d === lunarMonthDays(l.y, 12)) fest = '除夕';
    }
    const monthLabel = (l.isLeap ? '闰' : '') + monthName;
    return {
        y: l.y, m: l.m, d: l.d, isLeap: l.isLeap,
        monthName, dayName, fest,
        short: l.d === 1 ? monthLabel : dayName,      /* 格子里只放两个字，初一换成月名 */
        text: monthLabel + dayName,                    /* 完整写法：冬月廿七 */
        full: (fest ? fest + ' · ' : '') + monthLabel + dayName,
    };
}

const lunarShortOf = (dateStr) => {
    const l = lunarOf(dateStr);
    return l ? l.text : '';
};
const lunarFestOf = (dateStr) => {
    const l = lunarOf(dateStr);
    return l ? l.fest : '';
};

/* ---------------------------- 纪念日日期 / 时间选择器 ---------------------------- */
const PICKER_MIN_YEAR = 1901;
const PICKER_MAX_YEAR = 2099;
const PICKER_ITEM_H = 42;
let pickerState = null;
let pickerHideTimer = 0;

const LUNAR_GAN = '甲乙丙丁戊己庚辛壬癸';
const LUNAR_ZHI = '子丑寅卯辰巳午未申酉戌亥';

function lunarGanzhi(year) {
    const n = Number(year) - 4;
    return LUNAR_GAN[((n % 10) + 10) % 10] + LUNAR_ZHI[((n % 12) + 12) % 12];
}

const daysInSolarMonth = (y, m) => new Date(Number(y), Number(m), 0).getDate();

function lunarInfoOf(y, m, d) {
    const l = lunarOf(y + '-' + pad2(m) + '-' + pad2(d));
    if (!l || !l.monthName || !l.dayName) return null;
    return {
        g: lunarGanzhi(l.y),
        month: (l.isLeap ? '闰' : '') + l.monthName,
        day: l.dayName,
        fest: l.fest || '',
        text: lunarGanzhi(l.y) + '年 ' + (l.isLeap ? '闰' : '') + l.monthName + l.dayName
    };
}

function dateColumnData(y, m, d) {
    y = Math.min(PICKER_MAX_YEAR, Math.max(PICKER_MIN_YEAR, Number(y)));
    m = Math.min(12, Math.max(1, Number(m)));
    const dim = daysInSolarMonth(y, m);
    d = Math.min(dim, Math.max(1, Number(d) || 1));

    const years = [];
    for (let yy = PICKER_MIN_YEAR; yy <= PICKER_MAX_YEAR; yy++) {
        const yyDim = daysInSolarMonth(yy, m);
        const info = lunarInfoOf(yy, m, Math.min(d, yyDim));
        years.push({ main: yy + '年', sub: info ? info.g : '—' });
    }

    const months = [];
    for (let mm = 1; mm <= 12; mm++) {
        const mmDim = daysInSolarMonth(y, mm);
        const info = lunarInfoOf(y, mm, Math.min(d, mmDim));
        months.push({ main: mm + '月', sub: info ? info.month : '—' });
    }

    const days = [];
    for (let dd = 1; dd <= dim; dd++) {
        const info = lunarInfoOf(y, m, dd);
        days.push({ main: dd + '日', sub: info ? info.day : '—' });
    }
    return [years, months, days];
}

function timeColumnData() {
    const hours = [];
    for (let h = 0; h < 24; h++) hours.push({ main: pad2(h) + ' 时', sub: '' });
    const minutes = [];
    for (let m = 0; m < 60; m++) minutes.push({ main: pad2(m) + ' 分', sub: '' });
    return [hours, minutes];
}

function timePeriod(h) {
    if (h < 6) return '凌晨';
    if (h < 9) return '早上';
    if (h < 12) return '上午';
    if (h < 14) return '中午';
    if (h < 18) return '下午';
    return '晚上';
}

function pickerColHtml(items, col) {
    const colLabel = ['年份', '月份', '日期'][col] || '';
    return '<div class="picker-col" data-col="' + col + '" role="listbox" aria-label="' + colLabel + '">'
        + items.map((it, i) => '<button type="button" class="picker-item" data-col="' + col + '" data-index="' + i + '">'
            + '<span class="pi-main">' + esc(it.main) + '</span>'
            + (it.sub ? '<span class="pi-sub">' + esc(it.sub) + '</span>' : '')
            + '</button>').join('')
        + '</div>';
}

function bindPickerCol(el) {
    if (el.dataset.bound === '1') return;
    el.dataset.bound = '1';
    el.addEventListener('scroll', () => {
        if (!pickerState) return;
        const col = Number(el.dataset.col);
        const max = Math.max(0, el.children.length - 1);
        const idx = Math.min(max, Math.max(0, Math.round(el.scrollTop / PICKER_ITEM_H)));
        if (idx === pickerState.idx[col]) return;
        pickerState.idx[col] = idx;
        if (pickerState.kind === 'date') {
            pickerState.y = PICKER_MIN_YEAR + pickerState.idx[0];
            pickerState.m = pickerState.idx[1] + 1;
            const dim = daysInSolarMonth(pickerState.y, pickerState.m);
            pickerState.d = Math.min(dim, pickerState.idx[2] + 1);
            pickerState.idx[2] = pickerState.d - 1;
        } else {
            pickerState.h = pickerState.idx[0];
            pickerState.mi = pickerState.idx[1];
        }
        paintPickerSelection();
        paintPickerHero();
        clearTimeout(pickerState.timer);
        pickerState.timer = setTimeout(() => {
            refreshPickerColumns();
            paintPickerSelection();
            paintPickerHero();
        }, 220);
    }, { passive: true });
}

function setPickerScroll(el, idx) {
    el.scrollTop = Math.max(0, idx) * PICKER_ITEM_H;
}

function renderPicker(cols) {
    const box = $('#pickerCols');
    if (!box) return;
    box.innerHTML = cols.map((items, i) => pickerColHtml(items, i)).join('');
    $$('.picker-col', box).forEach((el) => {
        bindPickerCol(el);
        setPickerScroll(el, pickerState.idx[Number(el.dataset.col)] || 0);
    });
    paintPickerSelection();
}

function refreshPickerColumns() {
    if (!pickerState) return;
    const cols = pickerState.kind === 'date'
        ? dateColumnData(pickerState.y, pickerState.m, pickerState.d)
        : timeColumnData();
    $$('.picker-col', $('#pickerCols')).forEach((el) => {
        const ci = Number(el.dataset.col);
        const items = cols[ci];
        const idx = pickerState.idx[ci] || 0;
        if (el.children.length !== items.length) {
            el.innerHTML = items.map((it, i) => '<button type="button" class="picker-item" data-col="' + ci + '" data-index="' + i + '">'
                + '<span class="pi-main">' + esc(it.main) + '</span>'
                + (it.sub ? '<span class="pi-sub">' + esc(it.sub) + '</span>' : '')
                + '</button>').join('');
            bindPickerCol(el);
            setPickerScroll(el, idx);
        } else {
            Array.from(el.children).forEach((btn, i) => {
                const main = btn.querySelector('.pi-main');
                const sub = btn.querySelector('.pi-sub');
                if (main) main.textContent = items[i].main;
                if (sub) sub.textContent = items[i].sub || '';
            });
        }
    });
}

function paintPickerSelection() {
    if (!pickerState) return;
    $$('.picker-item', $('#pickerCols')).forEach((btn) => {
        const c = Number(btn.dataset.col);
        const i = Number(btn.dataset.index);
        const on = pickerState.idx[c] === i;
        btn.classList.toggle('sel', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
}

function paintPickerHero() {
    if (!pickerState || !$('#pickerHero')) return;
    if (pickerState.kind === 'date') {
        const y = pickerState.y, m = pickerState.m, d = pickerState.d;
        const info = lunarInfoOf(y, m, d);
        const week = WEEK[new Date(y, m - 1, d).getDay()] || '';
        $('#pickerHero').innerHTML = '<div class="ph-solar">' + y + '年' + m + '月' + d + '日 ' + week + '</div>'
            + '<div class="ph-lunar">' + (info
                ? '农历 <b>' + info.g + '年</b> ' + info.month + info.day + (info.fest ? ' · ' + info.fest : '')
                : '农历日期暂不可用') + '</div>';
    } else {
        const h = pickerState.h, mi = pickerState.mi;
        const h12 = h % 12 === 0 ? 12 : h % 12;
        $('#pickerHero').innerHTML = '<div class="ph-solar">' + pad2(h) + ':' + pad2(mi) + '</div>'
            + '<div class="ph-lunar">' + timePeriod(h) + ' ' + h12 + ' 点' + (mi ? mi + ' 分' : '') + '</div>';
    }
}

function showPickerMask() {
    const mask = $('#pickerMask');
    if (!mask) return;
    clearTimeout(pickerHideTimer);
    document.body.classList.add('picker-open');
    mask.hidden = false;
    requestAnimationFrame(() => mask.classList.add('show'));
    setTimeout(() => {
        $$('.picker-col', $('#pickerCols')).forEach((el) => {
            if (pickerState) setPickerScroll(el, pickerState.idx[Number(el.dataset.col)] || 0);
        });
    }, 24);
}

function hidePickerMask() {
    const mask = $('#pickerMask');
    if (!mask) return;
    document.body.classList.remove('picker-open');
    mask.classList.remove('show');
    pickerHideTimer = setTimeout(() => { mask.hidden = true; }, 180);
}

function parsePickerDate(str) {
    const p = String(str || '').split('-');
    if (p.length === 3 && Number(p[0]) && Number(p[1]) && Number(p[2])) {
        return {
            y: Math.min(PICKER_MAX_YEAR, Math.max(PICKER_MIN_YEAR, Number(p[0]))),
            m: Math.min(12, Math.max(1, Number(p[1]))),
            d: Math.min(31, Math.max(1, Number(p[2])))
        };
    }
    const t = new Date();
    return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
}

function openDatePicker() {
    const cur = parsePickerDate($('#anDate') ? $('#anDate').value : '');
    const dim = daysInSolarMonth(cur.y, cur.m);
    cur.d = Math.min(cur.d, dim);
    pickerState = {
        kind: 'date', y: cur.y, m: cur.m, d: cur.d,
        idx: [cur.y - PICKER_MIN_YEAR, cur.m - 1, cur.d - 1], timer: 0
    };
    if ($('#pickerTitle')) $('#pickerTitle').textContent = '选择日期';
    if ($('#pickerFoot')) $('#pickerFoot').textContent = '上下滑动选择 · 公历日后面跟着真实农历';
    paintPickerHero();
    renderPicker(dateColumnData(cur.y, cur.m, cur.d));
    showPickerMask();
}

function openTimePicker() {
    const p = String(($('#anTime') && $('#anTime').value) || '08:00').split(':');
    const h = Math.min(23, Math.max(0, Number(p[0]) || 0));
    const mi = Math.min(59, Math.max(0, Number(p[1]) || 0));
    pickerState = { kind: 'time', h: h, mi: mi, idx: [h, mi], timer: 0 };
    if ($('#pickerTitle')) $('#pickerTitle').textContent = '选择提醒时间';
    if ($('#pickerFoot')) $('#pickerFoot').textContent = '上下滑动选择 · 24 小时制';
    paintPickerHero();
    renderPicker(timeColumnData());
    showPickerMask();
}

function syncAnnivDateField() {
    const v = $('#anDate') ? $('#anDate').value : '';
    if (!v) {
        if ($('#anDateMain')) $('#anDateMain').textContent = '选择公历日期';
        if ($('#anDateSub')) $('#anDateSub').textContent = '农历会跟着日期显示';
        return;
    }
    const d = parsePickerDate(v);
    const info = lunarInfoOf(d.y, d.m, d.d);
    if ($('#anDateMain')) $('#anDateMain').textContent = d.y + '年' + d.m + '月' + d.d + '日 ' + weekdayOf(v);
    if ($('#anDateSub')) $('#anDateSub').textContent = info ? '农历 ' + info.g + '年 ' + info.month + info.day : '农历日期暂不可用';
}

function syncAnnivTimeField() {
    const v = ($('#anTime') && $('#anTime').value) || '10:00';
    if ($('#anTimeMain')) $('#anTimeMain').textContent = v;
}

function closePicker(apply) {
    const ps = pickerState;
    if (!ps) return;
    if (apply) {
        if (ps.kind === 'date') {
            const v = ps.y + '-' + pad2(ps.m) + '-' + pad2(ps.d);
            if ($('#anDate')) $('#anDate').value = v;
            syncAnnivDateField();
        } else {
            const v = pad2(ps.h) + ':' + pad2(ps.mi);
            if ($('#anTime')) $('#anTime').value = v;
            syncAnnivTimeField();
        }
    }
    pickerState = null;
    hidePickerMask();
}

function initAnnivPickers() {
    if ($('#anDateBtn')) $('#anDateBtn').onclick = openDatePicker;
    if ($('#anTimeBtn')) $('#anTimeBtn').onclick = openTimePicker;
    if ($('#pickerCancel')) $('#pickerCancel').onclick = () => closePicker(false);
    if ($('#pickerDone')) $('#pickerDone').onclick = () => closePicker(true);
    if ($('#pickerMask')) {
        $('#pickerMask').addEventListener('click', (ev) => {
            if (ev.target === $('#pickerMask')) closePicker(false);
        });
    }
    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && pickerState) closePicker(false);
    });
    if ($('#pickerCols')) {
        $('#pickerCols').addEventListener('click', (ev) => {
            const btn = ev.target.closest('.picker-item');
            if (!btn || !pickerState) return;
            const col = Number(btn.dataset.col);
            const idx = Number(btn.dataset.index);
            pickerState.idx[col] = idx;
            if (pickerState.kind === 'date') {
                pickerState.y = PICKER_MIN_YEAR + pickerState.idx[0];
                pickerState.m = pickerState.idx[1] + 1;
                const dim = daysInSolarMonth(pickerState.y, pickerState.m);
                pickerState.d = Math.min(dim, pickerState.idx[2] + 1);
                pickerState.idx[2] = pickerState.d - 1;
            } else {
                pickerState.h = pickerState.idx[0];
                pickerState.mi = pickerState.idx[1];
            }
            const node = btn.parentElement;
            if (node) setPickerScroll(node, idx);
            paintPickerSelection();
            paintPickerHero();
            clearTimeout(pickerState.timer);
            pickerState.timer = setTimeout(() => {
                refreshPickerColumns();
                paintPickerSelection();
                paintPickerHero();
            }, 120);
        });
    }
}

/* ---------------------------- 农历（1900-2100） ---------------------------- */

const state = {
    tab: 'diary',          // diary | account | mine
    sub: 'home',           // home（日历主界面）| list（日记列表）
    year: 0,
    month: 0,
    today: '',
    diaryDates: new Set(),
    accountMap: new Map(),
    recent: [],
    annivUpcoming: [],           // 主页倒计时（最近的日子）
    annivList: [],               // 我的页：全部生日/纪念日
    annivEditingId: 0,
    annivRepeat: 'solar',
    calSheet: { open: false },   // 日历页下拉：逐日日记+账目
    calDiaries: [],              // 当月日记（供逐日详情用）
    monthData: { list: [], stats: { income: 0, expense: 0, balance: 0, count: 0 } },
    monthStats: { categories: [], daily: [] },
    diary: { list: [], offset: 0, limit: 40, done: false, loading: false },
    diarySearch: { q: '', active: false, list: [], busy: false },
    diaryFilter: { year: 0, month: 0 },
    diaryYears: [],
    accBook: 'all',        // all=综合；其余为具体账本名
    books: [],             // 后端返回的账本列表
    bookAll: { count: 0, income: 0, expense: 0 },
    /* 1.20.0 账本页：全部账目汇总 + 按年展开 + 明细游标分页 */
    accSum: { stats: { income: 0, expense: 0, balance: 0, count: 0 }, years: [] },
    accOpenYear: null,     // 当前展开的年份
    accYearAll: false,     // 按年汇总是否已展开「更多」（默认只看近五年）
    accFilter: { year: 0, month: 0 },   // 明细限定到的年月（0 表示全部）
    accDetail: [],         // 已加载的明细（用于点开查看）
    accCursor: null,
    accHasMore: true,
    accLoadBusy: false,
    accSeq: 0,             // 切换账本/月份时自增，用来丢弃过期响应
    accPending: null,      // 主页「本月账目」带来的年月，进账本页时消费掉
    cats: { expense: [], income: [] },  // 自定义分类候选
    accSearch: { q: '', active: false, list: [], stats: { income: 0, expense: 0, count: 0 }, busy: false },
    meta: {},
    userName: '', 
    modal: { date: '', kind: 'expense', editId: null, book: '', records: [], diaryExisting: false, diaryChanged: false, busy: false }
};

/* ---------------------------- 网络请求 ---------------------------- */
const TOKEN_KEY = 'diarybook_token';
let authToken = '';
try { authToken = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { authToken = ''; }

function saveToken(token) {
    authToken = token || '';
    try {
        if (authToken) localStorage.setItem(TOKEN_KEY, authToken);
        else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* 隐私模式下忽略 */ }
}

const REMEMBER_KEY = 'diarybook_remember';

function loadRemember() {
    try {
        const raw = localStorage.getItem(REMEMBER_KEY);
        if (!raw) return null;
        const o = JSON.parse(raw);
        // 旧版曾把明文密码存进 localStorage；读到时立刻抹掉，只保留账号。
        if (o && o.password) {
            localStorage.setItem(REMEMBER_KEY, JSON.stringify({ username: o.username || '' }));
        }
        if (o && o.username) return { username: o.username };
    } catch (e) { /* 忽略损坏的数据 */ }
    return null;
}

function saveRemember(obj) {
    try {
        if (obj && obj.username) localStorage.setItem(REMEMBER_KEY, JSON.stringify({ username: obj.username }));
        else localStorage.removeItem(REMEMBER_KEY);
    } catch (e) { /* 隐私模式下可能写不了 */ }
}

function withAuth(headers) {
    const h = Object.assign({}, headers || {});
    if (authToken) h['Authorization'] = 'Bearer ' + authToken;
    return h;
}

async function api(path, options) {
    const opts = Object.assign({}, options || {});
    opts.headers = withAuth(opts.headers);
    const res = await fetch(API + path, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }

    if (res.status === 401 || (data && data.code === 'unauthorized')) {
        saveToken('');
        showGate('登录已过期，请重新输入密码');
        throw new Error('未登录');
    }
    if (!res.ok || !data || data.ok === false) {
        const msg = (data && data.error) ? data.error : ('请求失败（HTTP ' + res.status + '）');
        throw new Error(msg);
    }
    return data;
}

const getJSON = (p) => api(p);
const postJSON = (p, body) => api(p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
});
const putJSON = (p, body) => api(p, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
});
const delJSON = (p) => api(p, { method: 'DELETE' });

async function apiBlob(path) {
    const res = await fetch(API + path, { headers: withAuth() });
    if (res.status === 401) {
        saveToken('');
        showGate('登录已过期，请重新输入密码');
        throw new Error('未登录');
    }
    if (!res.ok) {
        let msg = '下载失败（HTTP ' + res.status + '）';
        try {
            const data = await res.json();
            if (data && data.error) msg = data.error;
        } catch (e) { /* 不是 JSON */ }
        throw new Error(msg);
    }
    return res.blob();
}

/* ---------------------------- 提示条 ---------------------------- */
let toastTimer = null;
function toast(msg, isError) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('err', !!isError);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------------------------- 日记列表 ---------------------------- */
function renderDiaryList() {
    const box = $('#diaryList');
    const list = state.diary.list;
    const total = state.diaryDates.size;
    const f = state.diaryFilter;
    const filtered = !!(f.year || f.month);
    $('#diaryCount').textContent = total
        ? ('共 ' + total + ' 篇 · 当前列表 ' + list.length + ' 篇')
        : '还没有日记';
    if ($('#diyFilterHint')) {
        $('#diyFilterHint').textContent = f.year
            ? (f.year + ' 年' + (f.month ? ' ' + f.month + ' 月' : '全年'))
            : '全部日期';
    }

    if (!list.length) {
        box.innerHTML = '<div class="empty tall">'
            + (filtered ? '这个' + (f.month ? '月' : '年') + '还没有日记<br>换个年份/月份试试' : '还没有日记<br>点右上角「写今天」开始，或进日历按日期写')
            + '</div>';
        $('#btnMoreDiary').hidden = true;
        return;
    }

    let lastMonth = '';
    const parts = [];
    list.forEach((it) => {
        const ym = it.diary_date.slice(0, 7);
        if (ym !== lastMonth) {
            lastMonth = ym;
            parts.push('<div class="month-group">' + ym.replace('-', ' 年 ') + ' 月</div>');
        }
        const text = (it.preview && it.preview.trim()) ? it.preview : '（空白内容）';
        parts.push(
            '<div class="diary-card" data-date="' + it.diary_date + '">'
            + '<div class="dc-head">'
            + '<span class="dc-day">' + it.diary_date.slice(8) + '</span>'
            + '<span class="dc-meta">' + weekdayOf(it.diary_date)
                + ' · 农历' + lunarShortOf(it.diary_date)
                + ' · ' + (it.length || 0) + ' 字</span>'
            + '</div>'
            + '<div class="dc-text">' + esc(text) + '</div>'
            + '</div>'
        );
    });
    box.innerHTML = parts.join('');
    $('#btnMoreDiary').hidden = state.diary.done;
}

async function loadDiaryList(reset) {
    if (state.diary.loading) return;
    state.diary.loading = true;
    if (reset) {
        state.diary.list = [];
        state.diary.offset = 0;
        state.diary.done = false;
    }
    try {
        const f = state.diaryFilter || { year: 0, month: 0 };
        let qs = '/diary/list?limit=' + state.diary.limit + '&offset=' + state.diary.offset;
        if (f.year) qs += '&year=' + f.year;
        if (f.year && f.month) qs += '&month=' + f.month;
        const r = await getJSON(qs);
        const batch = r.list || [];
        if (r.years) {
            state.diaryYears = r.years;
            renderDiaryFilters();
        }
        state.diary.list = state.diary.list.concat(batch);
        state.diary.offset = state.diary.list.length;
        state.diary.done = batch.length < state.diary.limit;
        renderDiaryList();
    } catch (e) {
        toast(e.message, true);
    } finally {
        state.diary.loading = false;
    }
}

/* ---------------------------- 日记搜索（1.9.0）：全文 + 日期，跨全部年份 ---------------------------- */
function applyDiarySearchView(on) {
    ['diaryFilterRow', 'diaryList', 'diyYear', 'diyMonth', 'diyFilterHint', 'diarySearchTip'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.hidden = !!on;
    });
    const foot = document.querySelector('#viewDiary .page-foot');
    if (foot) foot.hidden = !!on;
    const panel = document.getElementById('diarySearchPanel');
    if (panel) panel.hidden = !on;
    const clr = document.getElementById('btnDiarySearchClear');
    if (clr) clr.hidden = !on;
}

function renderDiarySearch() {
    const box = $('#diarySearchList');
    const meta = $('#diarySearchMeta');
    if (!box) return;
    const d = state.diarySearch;
    if (meta) {
        meta.textContent = d.list.length ? ('全部年份｜共 ' + d.list.length + ' 篇') : '';
    }
    if ($('#diaryCount') && d.active) {
        $('#diaryCount').textContent = '搜索「' + d.q + '」· ' + d.list.length + ' 篇';
    }
    if (!d.active) { box.innerHTML = ''; return; }
    if (!d.list.length) {
        box.innerHTML = '<div class="empty">没搜到「' + esc(d.q) + '」相关的日记<br>'
            + '已经从全部年份里找过了<br>'
            + '可以试试正文里的词，或日期（2017 / 2017-08 / 08-19）</div>';
        return;
    }
    box.innerHTML = d.list.map((it) => (
        '<div class="ds-row" data-date="' + it.diary_date + '">'
            + '<div class="ds-head">'
            + '<span class="ds-date">' + it.diary_date + '</span>'
            + '<span class="ds-meta">' + weekdayOf(it.diary_date)
                + ' · 农历' + lunarShortOf(it.diary_date)
                + ' · ' + (it.length || 0) + ' 字</span>'
            + '<span class="ds-view">打开</span>'
            + '</div>'
            + '<div class="ds-text">' + (it.preview ? hl(it.preview, d.q) : '（空白内容）') + '</div>'
            + '</div>'
    )).join('');
}

async function runDiarySearch(raw) {
    const q = (raw == null ? (($('#diarySearchInput') || {}).value || '') : raw).trim();
    if (!q) {
        toast('要先输入要搜的内容', true);
        return;
    }
    if (state.diarySearch.busy) return;
    state.diarySearch.busy = true;
    const btn = $('#btnDiarySearch');
    if (btn) { btn.disabled = true; btn.textContent = '搜索中…'; }
    try {
        const r = await getJSON('/diary/list?limit=500&q=' + encodeURIComponent(q));
        state.diarySearch.q = q;
        state.diarySearch.list = r.list || [];
        state.diarySearch.active = true;
        applyDiarySearchView(true);
        renderDiarySearch();
    } catch (e) {
        toast(e.message, true);
    } finally {
        state.diarySearch.busy = false;
        if (btn) { btn.disabled = false; btn.textContent = '搜索'; }
        const inp = $('#diarySearchInput');
        if (inp) inp.blur();
    }
}

function exitDiarySearch() {
    state.diarySearch.active = false;
    state.diarySearch.q = '';
    state.diarySearch.list = [];
    applyDiarySearchView(false);
    const inp = $('#diarySearchInput');
    if (inp) inp.value = '';
    renderDiarySearch();
    renderDiaryList();
}

/* ----------------- 日记列表的年份 / 月份筛选 ----------------- */
function renderDiaryFilters() {
    const ySel = $('#diyYear');
    const mSel = $('#diyMonth');
    if (!ySel || !mSel) return;

    const nowY = new Date().getFullYear();
    let years = (state.diaryYears || []).slice();
    if (!years.length) years = [nowY];
    if (!years.includes(nowY)) years.unshift(nowY);
    if (state.diaryDates.size) {
        const ys = new Set(Array.from(state.diaryDates).map((d) => Number(d.slice(0, 4))));
        ys.forEach((y) => { if (!years.includes(y)) years.push(y); });
        years = years.filter((y) => ys.has(y) || y === nowY);
    }
    years.sort((a, b) => b - a);

    ySel.innerHTML = '<option value="0">全部年份</option>'
        + years.map((y) => '<option value="' + y + '">' + y + ' 年</option>').join('');
    ySel.value = String(state.diaryFilter.year || 0);

    mSel.innerHTML = '<option value="0">全部月份</option>'
        + Array.from({ length: 12 }, (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + ' 月</option>').join('');
    mSel.value = String(state.diaryFilter.month || 0);
    mSel.disabled = !state.diaryFilter.year;
}

/* ---------------- 法定节假日标记（以国务院办公厅通知为准） ---------------- */
/* 2026 年：国办发明电〔2025〕7号《关于2026年部分节假日安排的通知》
   rest = 放假日期（右上角蓝色「休」），work = 调休上班日期（右上角红色「班」）。
   以后每年通知发布后，按同样格式往 HOLIDAY_RULES 里加一年即可。 */
const HOLIDAY_RULES = {
    2026: {
        rest: [
            ['2026-01-01', '2026-01-03'],   /* 元旦 */
            ['2026-02-15', '2026-02-23'],   /* 春节 */
            ['2026-04-04', '2026-04-06'],   /* 清明 */
            ['2026-05-01', '2026-05-05'],   /* 劳动节 */
            ['2026-06-19', '2026-06-21'],   /* 端午 */
            ['2026-09-25', '2026-09-27'],   /* 中秋 */
            ['2026-10-01', '2026-10-07'],   /* 国庆 */
        ],
        work: [
            '2026-01-04', '2026-02-14', '2026-02-28',
            '2026-05-09', '2026-09-20', '2026-10-10',
        ],
    },
};

/* 后端自动同步回来的年份数据：{ "2027": { days:[{date,isOffDay,name}], source, papers } } */
let HOLIDAY_REMOTE = {};
let HOLIDAY_SYNC_META = { tried: false, updated_at: 0, source: '', last_error: '' };

function buildHolidayTags(rules) {
    const map = new Map();
    Object.keys(rules || {}).forEach((y) => {
        const r = rules[y] || {};
        (r.rest || []).forEach((pair) => {
            const from = String(pair[0]).split('-').map(Number);
            const to = String(pair[1]).split('-').map(Number);
            const dt = new Date(from[0], from[1] - 1, from[2]);
            const end = new Date(to[0], to[1] - 1, to[2]);
            while (dt <= end) {
                map.set(keyOf(dt.getFullYear(), dt.getMonth(), dt.getDate()), 'rest');
                dt.setDate(dt.getDate() + 1);
            }
        });
        (r.work || []).forEach((d) => map.set(String(d), 'work'));
    });
    return map;
}

/* 内置表打底，线上同步到的年份按年整年覆盖（线上更权威，也更新） */
function effectiveHolidayRules() {
    const merged = {};
    Object.keys(HOLIDAY_RULES).forEach((y) => { merged[y] = HOLIDAY_RULES[y]; });
    Object.keys(HOLIDAY_REMOTE).forEach((y) => {
        const days = (HOLIDAY_REMOTE[y] || {}).days || [];
        if (!days.length) return;
        const rest = [];
        const work = [];
        days.forEach((d) => {
            if (!d || !d.date) return;
            if (d.isOffDay) rest.push([d.date, d.date]);
            else work.push(d.date);
        });
        merged[y] = { rest: rest, work: work };
    });
    return merged;
}

let HOLIDAY_TAGS = buildHolidayTags(HOLIDAY_RULES);

function holidayTagOf(date) {
    return HOLIDAY_TAGS.get(date) || '';
}

function fmtSyncTime(ts) {
    if (!ts) return '未知';
    const d = new Date(ts * 1000);
    const p = (n) => (n < 10 ? '0' + n : String(n));
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/* 拉后端缓存；force=true 时让后端立刻去数据源抓一遍 */
async function loadHolidaySync(force) {
    try {
        const res = force ? await postJSON('/holiday/refresh', {}) : await getJSON('/holiday');
        const snap = (res && res.snapshot) || (res && res.data) || {};
        HOLIDAY_REMOTE = snap.years || {};
        HOLIDAY_SYNC_META = {
            tried: true,
            updated_at: snap.updated_at || 0,
            source: snap.source || '',
            last_error: snap.last_error || '',
        };
        HOLIDAY_TAGS = buildHolidayTags(effectiveHolidayRules());
        renderCalendar();
        if (typeof renderCalSheet === 'function') renderCalSheet();
        renderHolidayStatus();
        return true;
    } catch (e) {
        HOLIDAY_SYNC_META = { tried: true, updated_at: 0, source: '', last_error: e.message };
        renderHolidayStatus();
        return false;
    }
}

/* 进应用时：先读缓存，缺当年数据就顺手催一次同步，全程不阻塞界面 */
async function ensureHolidayData() {
    await loadHolidaySync(false);
    const cur = String(new Date().getFullYear());
    if (!Object.prototype.hasOwnProperty.call(HOLIDAY_REMOTE, cur)) {
        await loadHolidaySync(true);
    }
}

function renderHolidayStatus() {
    const box = $('#holidayStatus');
    if (!box) return;
    const meta = HOLIDAY_SYNC_META || {};
    const years = Object.keys(HOLIDAY_REMOTE || {}).sort();
    const err = meta.last_error
        ? '<br><span class="holiday-err">最近一次失败：' + esc(meta.last_error) + '（已沿用上次数据）</span>'
        : '';
    if (!years.length) {
        box.innerHTML = '当前使用应用内置的 <b>2026 年</b>节假日安排，尚未取到线上数据。'
            + '点右下「立即同步」可手动拉取，装好后每天也会自动同步。' + err;
        return;
    }
    box.innerHTML = '已同步 <b>' + years.join(' / ') + '</b> 年安排，来源 <b>'
        + esc(meta.source || '未知') + '</b>，更新于 ' + fmtSyncTime(meta.updated_at) + '。'
        + '日历上的「休 / 班」角标已按线上数据自动更新。' + err;
}


/* ---------------------------- 日历渲染 ---------------------------- */
function buildCells() {
    const first = new Date(state.year, state.month, 1);
    const lead = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
    const prevMonth = state.month === 0 ? 11 : state.month - 1;
    const prevYear = state.month === 0 ? state.year - 1 : state.year;
    const prevDays = new Date(prevYear, prevMonth + 1, 0).getDate();

    const cells = [];
    for (let i = lead - 1; i >= 0; i--) {
        cells.push({ date: keyOf(prevYear, prevMonth, prevDays - i), day: prevDays - i, other: true });
    }
    for (let d = 1; d <= daysInMonth; d++) {
        cells.push({ date: keyOf(state.year, state.month, d), day: d, other: false });
    }
    const nextYear = state.month === 11 ? state.year + 1 : state.year;
    const nextMonth = state.month === 11 ? 0 : state.month + 1;
    let nd = 1;
    while (cells.length % 7 !== 0) {
        cells.push({ date: keyOf(nextYear, nextMonth, nd), day: nd, other: true });
        nd += 1;
    }
    return cells;
}

function renderCalendar() {
    const grid = $('#calGrid');
    if (!grid) return;
    const cells = buildCells();
    const rows = Math.max(4, cells.length / 7);
    const sheetOpen = !!state.calSheet.open;
    /* 收起：日历与下方「近期日记 / 本月账目」分占高度；
       展开：下方收起，日历框整体放大，格子跟着变高就地把当天内容铺开 */
    grid.style.gridTemplateRows = 'repeat(' + rows + ', minmax(0, 1fr))';

    $('#calTitle').textContent = state.year + ' 年 ' + (state.month + 1) + ' 月';
    $('#calSub').textContent = '点日期写日记 + 记账';

    grid.innerHTML = cells.map((c) => {
        const isToday = c.date === state.today;
        const hasDiary = state.diaryDates.has(c.date);
        /* 今天及以前、当月真实日期里没写日记的日子：橙描边 + 浅橙底，一眼看出哪天漏了（1.19.11）
           未来日期不标，免得整月一片橙 */
        const noDiary = !c.other && !hasDiary && c.date <= state.today;
        const acc = state.accountMap.get(c.date);
        /* 日记内容只有当前月份才拿得到，别的月份格子只给圆点 */
        const entry = (state.calDiaries || []).find((x) => x.diary_date === c.date);

        let dots = '';
        if (hasDiary) dots += '<i class="dot dot-diary"></i>';
        if (acc) dots += '<i class="dot dot-account"></i>';

        /* 上下月补齐的格子不带节假日标记，只看当月真实日期 */
        const tag = c.other ? '' : holidayTagOf(c.date);

        const lunar = lunarOf(c.date);

        let title = c.date;
        if (tag === 'rest') title += ' · 法定假日';
        else if (tag === 'work') title += ' · 调休上班';
        if (lunar) title += ' · 农历' + lunar.text + (lunar.fest ? '（' + lunar.fest + '）' : '');
        if (hasDiary) title += ' · 有日记';
        else if (noDiary) title += ' · 还没写日记';
        if (acc) title += ' · 收入' + money(acc.income) + ' 支出' + money(acc.expense);

        /* 展开态：格子下面直接带当天内容（日记开头 + 收支金额） */
        let more = '';
        if (sheetOpen) {
            if (entry && String(entry.content || '').trim()) {
                more += '<span class="cell-text">' + esc(String(entry.content).trim()) + '</span>';
            }
            const lines = [];
            if (acc && Number(acc.income) > 0) lines.push('<span class="cell-in">+' + shortMoney(acc.income) + '</span>');
            if (acc && Number(acc.expense) > 0) lines.push('<span class="cell-ex">−' + shortMoney(acc.expense) + '</span>');
            if (lines.length) more += '<span class="cell-money">' + lines.join(' ') + '</span>';
        }

        let amount = '';
        if (acc && !sheetOpen) {
            const net = Number(acc.income || 0) - Number(acc.expense || 0);
            if (net > 0) amount = '+' + shortMoney(net);
            else if (net < 0) amount = '−' + shortMoney(Math.abs(net));
        }

        const tagHtml = tag
            ? '<span class="cell-tag ' + tag + '">' + (tag === 'rest' ? '休' : '班') + '</span>'
            : '';

        return '<div class="cell' + (c.other ? ' other' : '') + (isToday ? ' today' : '')
            + (noDiary ? ' nodairy' : '') + '"'
            + ' data-date="' + c.date + '" title="' + esc(title) + '">'
            + tagHtml
            + '<span class="cell-day">' + c.day + '</span>'
            + (lunar
                ? '<span class="cell-lunar' + (lunar.fest ? ' fest' : '') + '">'
                    + esc(lunar.fest || lunar.short) + '</span>'
                : '')
            + '<span class="cell-dots">' + dots + '</span>'
            + '<span class="cell-amt">' + esc(amount) + '</span>'
            + more
            + '</div>';
    }).join('');
}

/* ---------------------------- 日历下拉：每天的日记 + 账目 ---------------------------- */
function calSheetRows() {
    const map = new Map();
    const ensure = (d) => {
        if (!map.has(d)) map.set(d, { date: d, text: '', items: [], income: 0, expense: 0 });
        return map.get(d);
    };
    (state.calDiaries || []).forEach((it) => {
        const d = it.diary_date;
        if (!d) return;
        ensure(d).text = String(it.content || '').trim();
    });
    ((state.monthData && state.monthData.list) || []).forEach((r) => {
        const d = r.record_date || r.date;
        if (!d) return;
        const row = ensure(d);
        row.items.push(r);
        const amt = Number(r.amount || 0) || 0;
        if (r.type === 'income') row.income += amt; else row.expense += amt;
    });
    return Array.from(map.values()).sort((a, b) => (a.date < b.date ? 1 : -1));
}

/* 展开态的内容全部在日历格子里就地显示，页脚小字只负责提示状态（原来的把手条已去掉） */
function renderCalSheet() {
    const hint = $('#calSwipeHint');
    if (!hint) return;
    const open = !!state.calSheet.open;
    if (!open) {
        hint.textContent = '左右滑动切换月份 · 下拉看每天日记与账目 · 橙色=这天还没写日记';
        return;
    }
    const rows = calSheetRows();
    hint.textContent = rows.length
        ? ((state.month + 1) + ' 月 · ' + rows.length + ' 天有记录（上滑收起）· 橙色=还没写日记')
        : ((state.month + 1) + ' 月还没有记录（上滑收起）');
}

function setCalSheet(open) {
    state.calSheet.open = !!open;
    const view = $('#viewCalendar');
    if (view) view.classList.toggle('sheet-open', state.calSheet.open);
    const panel = $('.panel-area');
    if (panel) panel.hidden = !!open;   /* 展开时收起「近期日记 / 本月账目」，避免重复占屏 */
    renderCalendar();                    /* 格子跟着变成「带内容」的放大态 */
    renderCalSheet();
}

async function loadDiaryMonth() {
    try {
        const r = await getJSON('/diary/list?limit=200&year=' + state.year + '&month=' + (state.month + 1));
        state.calDiaries = r.list || [];
    } catch (e) {
        state.calDiaries = [];
    }
    if (state.calSheet.open) renderCalendar();   /* 展开态格子里要显示正文，换月后重绘 */
    renderCalSheet();
}

/* 在日历页上下拉展开、上滑收起 */
function bindCalPull() {
    const page = $('#viewCalendar');
    if (!page) return;
    let sy = 0, sx = 0, tracking = false, pulled = 0, moved = false;
    let guardClickUntil = 0;

    page.addEventListener('touchstart', (ev) => {
        if (ev.touches.length !== 1) return;
        const t = ev.touches[0];
        if (ev.target.closest('input,select,textarea,button,a,.panel-area,#calSwipeHint')) {
            tracking = false;
            return;
        }
        sx = t.clientX;
        sy = t.clientY;
        pulled = 0;
        moved = false;
        tracking = true;
    }, { passive: true });

    page.addEventListener('touchmove', (ev) => {
        if (!tracking || ev.touches.length !== 1) return;
        const t = ev.touches[0];
        const dy = t.clientY - sy;
        const dx = Math.abs(t.clientX - sx);
        if (Math.abs(dy) > 8 || dx > 8) moved = true;   /* 只要动了，就不许再当点击 */
        if (Math.abs(dy) < Math.abs(dx) * 1.3) return;
        pulled = dy;
        if (dy > 0 && !state.calSheet.open && ev.cancelable) ev.preventDefault();
    }, { passive: false });

    page.addEventListener('touchend', () => {
        if (!tracking) return;
        tracking = false;
        if (moved) guardClickUntil = Date.now() + 500;
        if (pulled > 56 && !state.calSheet.open) setCalSheet(true);
        else if (pulled < -56 && state.calSheet.open) setCalSheet(false);
        pulled = 0;
    }, { passive: true });

    /* 手指松开后浏览器会补一个 click 到落点元素：如果不吃掉，就会点开某天的详情弹窗
       （这就是「某些月份下滑之后弹出其他窗口」的原因） */
    page.addEventListener('click', (ev) => {
        if (Date.now() < guardClickUntil) {
            ev.preventDefault();
            ev.stopPropagation();
        }
    }, true);
}

/* ---------------------- 生日 / 纪念日（主页倒计时 + 我的页设置） ---------------------- */
function annivKindText(kind) {
    if (kind === 'birthday') return '生日';
    if (kind === 'anniv') return '纪念日';
    return '其他';
}

function annivRepeatText(v) {
    if (v === 'lunar') return '按农历';
    if (v === 'both') return '公历+农历';
    return '按公历';
}

function renderAnnivHome() {
    const box = $('#annivHome');
    if (!box) return;
    const list = state.annivUpcoming || [];
    if ($('#annivHint')) {
        $('#annivHint').textContent = list.length ? ('最近 ' + Math.min(list.length, 4) + ' 个') : '';
    }
    if (!list.length) {
        box.innerHTML = '<div class="empty">还没有设置生日或纪念日<br>到「我的」页添加，这里会显示倒计时</div>';
        return;
    }
    box.innerHTML = list.slice(0, 4).map((it) => {
        const n = it.daysLeft;
        const num = n === 0 ? '今' : (n === 1 ? '明' : n);
        const lunar = it.nextLunarText && it.repeat !== 'solar' ? (' · 农历' + it.nextLunarText) : '';
        return '<div class="anniv-home-item" data-id="' + it.id + '">'
            + '<div class="anniv-count' + (n <= 7 ? ' soon' : '') + '">'
            + '<b>' + num + '</b><span>天</span>'
            + '</div>'
            + '<div class="anniv-home-main">'
            + '<div class="anniv-home-name">' + esc(it.name)
            + '<i class="anniv-tag ' + esc(it.kind) + '">' + annivKindText(it.kind) + '</i></div>'
            + '<div class="anniv-home-meta">' + esc(it.nextText || '') + lunar
            + ' · ' + esc(it.remindTime || '10:00') + (it.aheadText ? ' · ' + esc(it.aheadText) : '') + '</div>'
            + '</div>'
            + '</div>';
    }).join('');
}

function renderAnnivAdmin() {
    const box = $('#annivAdmin');
    if (!box) return;
    const list = state.annivList || [];
    if (!list.length) {
        box.innerHTML = '<div class="empty">还没有添加<br>点下面「＋ 添加生日 / 纪念日」</div>';
        return;
    }
    box.innerHTML = list.map((it) => {
        const left = it.daysLeft >= 0 ? ('还有 ' + (it.daysLeft === 0 ? '今天' : it.daysLeft + ' 天')) : '日期已过';
        return '<div class="anniv-row" data-id="' + it.id + '">'
            + '<div class="anniv-row-main">'
            + '<div class="anniv-row-name">' + esc(it.name)
            + '<i class="anniv-tag ' + esc(it.kind) + '">' + annivKindText(it.kind) + '</i></div>'
            + '<div class="anniv-row-meta">' + esc(it.dateText || '')
            + ' · ' + annivRepeatText(it.repeat)
            + ' · ' + esc(it.remindTime || '10:00') + (it.aheadText ? ' ' + esc(it.aheadText) : '') + '</div>'
            + '<div class="anniv-row-next">下次 ' + esc(it.nextText || '—') + ' · ' + esc(left) + '</div>'
            + '</div>'
            + '<div class="anniv-row-actions">'
            + '<button class="btn secondary sm" data-anniv-edit="' + it.id + '">编辑</button>'
            + '<button class="btn danger sm" data-anniv-del="' + it.id + '">删除</button>'
            + '</div>'
            + '</div>';
    }).join('');
}

function setAnnivRepeat(v) {
    state.annivRepeat = (v === 'lunar' || v === 'both') ? v : 'solar';
    $$('#anRepeat .chip').forEach((b) => b.classList.toggle('on', b.dataset.v === state.annivRepeat));
}

function annivAheadValues() {
    return $$('#anAheadChips .chip.on').map((b) => Number(b.dataset.v || 0)).filter((n) => n >= 0);
}

function setAnnivAheads(values) {
    let vals = (values || []).map((n) => Number(n || 0)).filter((n) => n >= 0);
    if (!vals.length) vals = [0];
    $$('#anAheadChips .chip').forEach((b) => {
        b.classList.toggle('on', vals.indexOf(Number(b.dataset.v || 0)) >= 0);
    });
}

function closeAnnivForm() {
    state.annivEditingId = 0;
    const form = $('#annivForm');
    if (form) form.hidden = true;
}

function openAnnivForm(id) {
    const it = id ? (state.annivList || []).find((x) => x.id === Number(id)) : null;
    state.annivEditingId = it ? it.id : 0;
    if ($('#annivFormTitle')) $('#annivFormTitle').textContent = it ? '编辑生日 / 纪念日' : '添加生日 / 纪念日';
    $('#anName').value = it ? it.name : '';
    $('#anKind').value = it ? (it.kind || 'birthday') : 'birthday';
    const t = new Date();
    const today = t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
    $('#anDate').value = (it && it.date) ? it.date : today;
    $('#anTime').value = (it && it.remindTime) ? it.remindTime : '10:00';
    setAnnivAheads(it ? (it.remindAheads || [it.remindAhead || 0]) : [0]);
    $('#anNote').value = it ? (it.note || '') : '';
    setAnnivRepeat(it ? it.repeat : 'solar');
    syncAnnivDateField();
    syncAnnivTimeField();
    const form = $('#annivForm');
    form.hidden = false;
    form.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function saveAnniv() {
    const name = ($('#anName').value || '').trim();
    const date = $('#anDate').value || '';
    if (!name) { toast('请填姓名或纪念日名称', true); return; }
    if (!date) { toast('请选择公历日期', true); return; }
    const payload = {
        name: name,
        date: date,
        repeat: state.annivRepeat,
        remind_aheads: annivAheadValues(),
        remind_time: $('#anTime').value || '10:00',
        kind: $('#anKind').value || 'birthday',
        note: ($('#anNote').value || '').trim()
    };
    const btn = $('#btnAnnivSave');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
        if (state.annivEditingId) await putJSON('/anniv/' + state.annivEditingId, payload);
        else await postJSON('/anniv', payload);
        toast('已保存');
        closeAnnivForm();
        await loadAnniv();
    } catch (e) {
        toast(e.message || '保存失败', true);
    } finally {
        btn.disabled = false;
    }
}

async function deleteAnniv(id) {
    const it = (state.annivList || []).find((x) => x.id === Number(id));
    if (!it) return;
    if (!window.confirm('删掉「' + it.name + '」？\n删掉后主页和提醒里都不再出现。')) return;
    try {
        await delJSON('/anniv?id=' + it.id);
        toast('已删除');
        closeAnnivForm();
        await loadAnniv();
    } catch (e) {
        toast(e.message || '删除失败', true);
    }
}

/* ---------------------------- 本月账目面板 ---------------------------- */
function renderAccountPanel() {
    const stats = state.monthData.stats || { income: 0, expense: 0, balance: 0 };
    if (!$('#monthHint')) return;
    $('#monthHint').textContent = (state.month + 1) + ' 月 · ' + (state.monthData.list.length) + ' 笔';

    $('#statsRow').innerHTML =
        '<div class="stat-chip income"><div class="k">收入</div><div class="v">' + money(stats.income) + '</div></div>'
        + '<div class="stat-chip expense"><div class="k">支出</div><div class="v">' + money(stats.expense) + '</div></div>'
        + '<div class="stat-chip balance"><div class="k">结余</div><div class="v">' + money(stats.balance) + '</div></div>';

    const cats = (state.monthStats.categories || []).filter((c) => c.type === 'expense' && c.total > 0).slice(0, 3);
    const catBlock = $('#catBlock');
    if (!cats.length) {
        catBlock.hidden = true;
        catBlock.innerHTML = '';
    } else {
        const max = cats.reduce((m, c) => Math.max(m, c.total), 0) || 1;
        catBlock.hidden = false;
        catBlock.innerHTML = cats.map((c) => (
            '<div class="cat-line">'
            + '<span class="cat-name">' + esc(c.category) + '</span>'
            + '<span class="cat-bar"><i style="width:' + Math.max(3, (c.total / max) * 100) + '%"></i></span>'
            + '<span class="cat-amount">' + money(c.total) + '</span>'
            + '</div>'
        )).join('');
    }

    const box = $('#accountList');
    const list = state.monthData.list;
    if (!list.length) {
        box.innerHTML = '<div class="empty">本月还没有记账<br>点日历上的日期记一笔</div>';
        return;
    }
    box.innerHTML = list.map((r) => (
        '<div class="acc-row">'
        + '<span class="acc-date">' + r.record_date.slice(5) + '</span>'
        + '<span class="badge ' + r.type + '">' + r.type_text + '</span>'
        + '<span class="acc-cat">' + esc(r.category) + '</span>'
        + '<span class="acc-remark">' + esc(r.remark || '') + '</span>'
        + '<span class="acc-amount ' + r.type + '">' + (r.type === 'income' ? '+' : '−') + money(r.amount) + '</span>'
        + '</div>'
    )).join('');
}

/* ---------------------------- 账本页（1.20.0 结构） ---------------------------- */
function accScrollBox() {
    return document.querySelector('#viewAccount .page-col');
}

/* 分类按使用笔数从多到少排；笔数一样就保持服务端原顺序 */
function sortCatList(list) {
    return (list || []).map((c, i) => ({ c: c, i: i }))
        .sort((a, b) => (Number(b.c.count) || 0) - (Number(a.c.count) || 0) || (a.i - b.i))
        .map((x) => x.c);
}

/* 分类候选存在 NAS 上，改完立刻回显；拿不到就用内置默认兜底。
   缓存 30 秒：记账后笔数变了，重新打开表单就能看到新的常用排序。
   1.20.4：手动排过序（manual=true）就完全按服务端顺序来，不再按笔数重排。 */
async function loadAccCategories(force) {
    const fresh = state.catsAt && (Date.now() - state.catsAt < 30000);
    if (!force && fresh && state.cats && state.cats.expense && state.cats.expense.length) return state.cats;
    try {
        const r = await getJSON('/account/categories');
        const d = r.data || {};
        const manual = d.manual || {};
        applyCatPayload(d, manual);
        state.catsAt = Date.now();
    } catch (e) {
        state.cats = { expense: [], income: [] };
        state.catsAt = Date.now();
    }
    return state.cats;
}

function applyCatPayload(d, manual) {
    const m = manual || {};
    state.catsManual = { expense: !!m.expense, income: !!m.income };
    state.cats = {
        expense: m.expense ? (d.expense || []).slice() : sortCatList(d.expense || []),
        income: m.income ? (d.income || []).slice() : sortCatList(d.income || [])
    };
}

/* 3 所选账本的全部账目统计 */
function renderAccSum() {
    const box = $('#accSum');
    if (!box) return;
    const st = (state.accSum && state.accSum.stats) || { income: 0, expense: 0, balance: 0, count: 0 };
    const who = (state.accBook === 'all') ? '全部账本' : state.accBook;
    box.innerHTML =
        '<div class="stat-chip income"><div class="k">' + esc(who) + ' 收入</div><div class="v">' + money(st.income) + '</div></div>'
        + '<div class="stat-chip expense"><div class="k">总支出</div><div class="v">' + money(st.expense) + '</div></div>'
        + '<div class="stat-chip balance"><div class="k">结余</div><div class="v">' + money(st.balance) + '</div></div>'
        + '<div class="stat-chip count"><div class="k">笔数</div><div class="v">' + (st.count || 0) + '</div></div>';
}

/* 4 按年汇总：点年份展开 12 个月；没账的月份置灰不可点 */
function renderAccYears() {
    const box = $('#accYearList');
    if (!box) return;
    const years = (state.accSum && state.accSum.years) || [];
    if (!years.length) {
        box.innerHTML = '<div class="empty">这个账本还没有记账</div>';
        return;
    }
    const open = Number(state.accOpenYear || 0);
    const f = state.accFilter || {};
    /* 1.20.7：只列近五年，更早的年份折进「更多」。默认收起，点一下展开。 */
    const CUR_Y = new Date().getFullYear();
    const RECENT_N = 5;
    const cut = CUR_Y - (RECENT_N - 1);
    let recent = years.filter((y) => Number(y.year) >= cut);
    let rest = years.filter((y) => Number(y.year) < cut);
    if (!recent.length) { recent = years.slice(0, RECENT_N); rest = years.slice(RECENT_N); }
    const showAll = !!state.accYearAll;
    const rowHTML = (y) => {
        const isOpen = (y.year === open);
        let html = '<div class="yrow' + (isOpen ? ' open' : '') + '" data-year="' + y.year + '">'
            + '<span class="y-label">' + y.year + ' 年<i>' + (y.count || 0) + ' 笔</i></span>'
            + '<span class="y-inc">' + (y.income ? '+' + money(y.income) : '—') + '</span>'
            + '<span class="y-exp">' + (y.expense ? '−' + money(y.expense) : '—') + '</span>'
            + '<span class="y-bal ' + ((y.balance || 0) >= 0 ? 'pos' : 'neg') + '">' + money(y.balance) + '</span>'
            + '<span class="y-arrow">' + (isOpen ? '▾' : '▸') + '</span>'
            + '</div>';
        if (isOpen) {
            html += '<div class="mgrid">' + (y.months || []).map((m) => {
                const has = (m.count || 0) > 0;
                const on = (f.year === y.year && f.month === m.month);
                return '<button type="button" class="mcell' + (has ? '' : ' off') + (on ? ' on' : '') + '"'
                    + ' data-month="' + m.month + '"' + (has ? '' : ' disabled') + '>'
                    + '<b>' + m.month + ' 月</b>'
                    + '<em>' + (has ? (m.count + ' 笔') : '—') + '</em>'
                    + '<i>' + (has ? ('支 ' + money(m.expense)) : '') + '</i>'
                    + '</button>';
            }).join('') + '</div>';
        }
        return html;
    };
    box.innerHTML = recent.map(rowHTML).join('')
        + (rest.length
            ? '<div class="year-rest"' + (showAll ? '' : ' hidden') + '>' + rest.map(rowHTML).join('') + '</div>'
              + '<button type="button" class="year-more" data-year-more="1">'
              + (showAll ? '收起 ▴' : '更多 ' + rest.length + ' 年 ▾') + '</button>'
            : '');
}

function renderAccDetailMeta() {
    const meta = $('#accDetailMeta');
    const title = $('#accDetailTitle');
    if (!meta || !title) return;
    const f = state.accFilter || {};
    const loaded = (state.accDetail || []).length;
    if (f.year && f.month) {
        title.textContent = f.year + ' 年 ' + f.month + ' 月明细';
        meta.innerHTML = '<button type="button" class="mini-btn" data-acc-all="1">看全部账目</button>'
            + '<span class="acc-count">' + loaded + ' 笔</span>';
    } else {
        const total = (state.accSum && state.accSum.stats && state.accSum.stats.count) || loaded;
        title.textContent = '全部账目';
        meta.textContent = total + ' 笔';
    }
}

/* 账本页首屏：账本条 + 汇总 + 首屏明细，几个请求并发拿 */
async function loadAccountPage() {
    const qs = bookQS();
    loadBooks();          /* 账本切换条立即出，笔数随后补 */
    try {
        const r = await getJSON('/account/summary' + (qs ? ('?' + qs) : ''));
        state.accSum = r.data || { stats: { income: 0, expense: 0, balance: 0, count: 0 }, years: [] };
        renderAccSum();
        const years = (state.accSum.years || []).map((y) => y.year);
        const open = Number(state.accOpenYear || 0);
        if (!years.length) {
            state.accOpenYear = null;
        } else if (years.indexOf(open) < 0) {
            const f = state.accFilter || {};
            state.accOpenYear = (f.year && years.indexOf(f.year) >= 0) ? f.year : years[0];
        }
        renderAccYears();
        await loadAccDetail(true);
    } catch (e) {
        toast(e.message, true);
    }
}

/* 明细：按日分组，滚到底继续拿下一页 */
/* 1.20.1：分类方块用「分类首字」，比 emoji 更稳（自定义分类也有字） */
function catInitial(name) {
    const s = String(name || '').trim();
    return s ? s.slice(0, 1) : '账';
}

function accDateCN(dstr) {
    const s = String(dstr || '');
    if (s.length < 10) return s;
    return s.slice(0, 4) + '年' + Number(s.slice(5, 7)) + '月' + Number(s.slice(8, 10)) + '日';
}

function weekCN(dstr) {
    const w = weekdayOf(String(dstr || ''));
    return w ? ('星期' + w.replace('周', '')) : '';
}

/* 1.20.8：明细行的样式自带，不再指望 style.css。
   原因：飞牛 WebView 那边出现过只有日期行、行内容为空的怪象，app.js 明明是新的，
   行数也对，但行高量出来是 0 —— 说明这一行的布局规则在那边没生效。
   办法：用全新前缀 .dax-，样式由 JS 注入 <style>，每条属性都带 !important，
   布局只用 float + 绝对定位（老内核也稳），任何属性都在行内再写一遍兜底。 */
const ACC_SKIN = [
    '.dax-row{display:block!important;position:relative!important;box-sizing:border-box!important;',
    'min-height:58px!important;height:auto!important;padding:7px 0!important;margin:0!important;',
    'border-bottom:1px solid #f4f5f7!important;line-height:normal!important;font-size:16px!important;',
    'color:#14161a!important;cursor:pointer!important;overflow:visible!important;text-align:left!important}',
    '.dax-row:last-child{border-bottom:0!important}',
    '.dax-ico{display:block!important;float:left!important;width:44px!important;height:44px!important;',
    'min-width:44px!important;line-height:44px!important;text-align:center!important;border-radius:13px!important;',
    'font-size:19px!important;font-weight:600!important;margin:2px 13px 0 0!important;padding:0!important}',
    '.dax-main{display:block!important;min-height:44px!important;height:auto!important;',
    'padding:2px 104px 2px 0!important;margin:0!important;line-height:normal!important;overflow:visible!important}',
    '.dax-cat{display:block!important;font-size:16px!important;font-weight:600!important;line-height:22px!important;',
    'height:22px!important;color:#14161a!important;margin:0!important;white-space:nowrap!important;',
    'overflow:hidden!important;text-overflow:ellipsis!important}',
    '.dax-sub{display:block!important;font-size:12.5px!important;line-height:18px!important;height:18px!important;',
    'color:#9aa3ad!important;margin:3px 0 0!important;white-space:nowrap!important;',
    'overflow:hidden!important;text-overflow:ellipsis!important}',
    '.dax-amt{display:block!important;position:absolute!important;right:0!important;top:50%!important;',
    'margin-top:-12px!important;height:24px!important;line-height:24px!important;font-size:18px!important;',
    'font-weight:700!important;white-space:nowrap!important;text-align:right!important}',
    '.dax-clr{display:block!important;clear:both!important;height:0!important;line-height:0!important;',
    'overflow:hidden!important;font-size:0!important}'
].join('');

function ensureAccSkin() {
    if (document.getElementById('accSkinV8')) return;
    const st = document.createElement('style');
    st.id = 'accSkinV8';
    st.type = 'text/css';
    st.appendChild(document.createTextNode(ACC_SKIN));
    (document.head || document.documentElement).appendChild(st);
}

/* 一行一笔：左分类首字方块 · 中间分类 + 账本·时间 · 右金额 */
function accRowHTML(rec, idx) {
    const t = rec.create_time || '';
    const hm = (t.length >= 16) ? t.slice(11, 16) : '';
    const meta = [rec.book || '', hm].filter((x) => x).join(' · ');
    const inc = rec.type === 'income';
    const cat = String(rec.category || '').trim() || '未分类';
    const icoBg = inc ? '#e7f6ee' : '#fdecea';
    const icoFg = inc ? '#12a46b' : '#ef4f45';
    const amtFg = inc ? '#2f6ff5' : '#ef4f45';
    return '<div class="dax-row" data-idx="' + idx + '" data-rec="' + esc(String(rec.id || '')) + '"'
        + ' style="display:block!important;position:relative!important;min-height:58px!important;'
        + 'padding:7px 0!important;border-bottom:1px solid #f4f5f7!important;line-height:normal!important;'
        + 'font-size:16px!important;color:#14161a!important;cursor:pointer!important"'
        + ' title="点击查看或编辑这一笔">'
        + '<div class="dax-ico" style="display:block!important;float:left!important;width:44px!important;'
        + 'height:44px!important;line-height:44px!important;text-align:center!important;border-radius:13px!important;'
        + 'font-size:19px!important;font-weight:600!important;margin:2px 13px 0 0!important;'
        + 'background:' + icoBg + '!important;color:' + icoFg + '!important">' + esc(catInitial(cat)) + '</div>'
        + '<div class="dax-main" style="display:block!important;min-height:44px!important;'
        + 'padding:2px 104px 2px 0!important;line-height:normal!important">'
        + '<div class="dax-cat" style="display:block!important;font-size:16px!important;font-weight:600!important;'
        + 'line-height:22px!important;height:22px!important;color:#14161a!important;white-space:nowrap!important;'
        + 'overflow:hidden!important;text-overflow:ellipsis!important">' + esc(cat) + '</div>'
        + '<div class="dax-sub" style="display:block!important;font-size:12.5px!important;line-height:18px!important;'
        + 'height:18px!important;color:#9aa3ad!important;margin-top:3px!important;white-space:nowrap!important;'
        + 'overflow:hidden!important;text-overflow:ellipsis!important">' + esc(meta) + '</div>'
        + '</div>'
        + '<div class="dax-amt" style="display:block!important;position:absolute!important;right:0!important;'
        + 'top:50%!important;margin-top:-12px!important;line-height:24px!important;font-size:18px!important;'
        + 'font-weight:700!important;white-space:nowrap!important;color:' + amtFg + '!important">'
        + (inc ? '+' : '−') + money(rec.amount) + '</div>'
        + '<div class="dax-clr" style="display:block!important;clear:both!important;height:0!important;'
        + 'line-height:0!important;font-size:0!important"></div>'
        + '</div>';
}

/* 最坏情况的兜底：一行纯文字（分类　账本·时间　金额），只有 block 和行高，绝不会是空的 */
function accPlainRowHTML(rec, idx) {
    const t = rec.create_time || '';
    const hm = (t.length >= 16) ? t.slice(11, 16) : '';
    const inc = rec.type === 'income';
    const cat = String(rec.category || '').trim() || '未分类';
    const meta = [rec.book || '', hm].filter((x) => x).join(' · ');
    return '<div class="dax-plain" data-idx="' + idx + '" data-rec="' + esc(String(rec.id || '')) + '"'
        + ' style="display:block!important;height:58px!important;line-height:58px!important;'
        + 'border-bottom:1px solid #f4f5f7!important;font-size:15px!important;color:#14161a!important;'
        + 'white-space:nowrap!important;overflow:hidden!important;cursor:pointer!important">'
        + '<span style="font-weight:600;color:' + (inc ? '#12a46b' : '#ef4f45') + '">' + esc(cat) + '</span>'
        + '<span style="color:#9aa3ad;font-size:12.5px">　' + esc(meta) + '</span>'
        + '<span style="float:right;font-weight:700;color:' + (inc ? '#2f6ff5' : '#ef4f45') + '">'
        + (inc ? '+' : '−') + money(rec.amount) + '</span>'
        + '</div>';
}

/* 一天一组：日期头（右侧当天收/支小计）+ 当天每一笔 */
function accDayHTML(dstr, items, base, rowFn) {
    let inc = 0;
    let exp = 0;
    const start = Number(base || 0);
    const fn = rowFn || accRowHTML;
    const rows = items.map((rec, i) => {
        const amt = Number(rec.amount) || 0;
        if (rec.type === 'income') inc += amt;
        else exp += amt;
        return fn(rec, start + i);
    }).join('');
    return dayShellHTML(dstr, inc, exp, rows);
}

function dayShellHTML(dstr, inc, exp, rows) {
    const sum = '<span class="ad-day-sum">'
        + (inc > 0 ? '<i class="ds-inc">收 ' + money(inc) + '</i>' : '')
        + (exp > 0 ? '<i class="ds-exp">支 ' + money(exp) + '</i>' : '')
        + '</span>';
    return '<div class="ad-day" data-date="' + esc(String(dstr || '')) + '">'
        + '<div class="ad-day-h"><b>' + esc(accDateCN(dstr)) + '</b><i>' + weekCN(dstr) + '</i>'
        + sum + '</div>'
        + rows
        + '</div>';
}

/* 1.20.4：改成整段重绘。
   以前是「滚到一条插一条」的增量写法，跨页续传时容易只留下日期头、明细行没插进去；
   现在每次都按 state.accDetail 全量拼好再一次性写入，行数和数据条数永远对得上。 */
function renderAccDetail() {
    const box = $('#accDetail');
    if (!box) return;
    ensureAccSkin();
    const list = state.accDetail || [];
    if (!list.length) {
        const f = state.accFilter || {};
        box.innerHTML = '<div class="empty">'
            + (f.month ? '这个月还没有记账' : '这个账本还没有记账') + '</div>';
        return;
    }
    const groups = [];
    list.forEach((rec, i) => {
        const d = String(rec.record_date || '');
        const last = groups[groups.length - 1];
        if (!last || last.date !== d) groups.push({ date: d, items: [rec], base: i });
        else last.items.push(rec);
    });
    box.innerHTML = groups.map((g) => accDayHTML(g.date, g.items, g.base)).join('');

    /* 1.20.8：渲染后体检。面板隐藏时高度必然为 0，所以只在可见时判。
       量出「行高不够」或「分类名宽 0」就整段退化成纯文字行，保证一定看得见。 */
    const visible = box.offsetParent !== null;
    const measure = () => {
        const row = box.querySelector('.dax-row, .dax-plain');
        if (!row) return { h: 0, catW: 0 };
        const cat = row.querySelector('.dax-cat');
        return {
            h: Math.round(row.getBoundingClientRect().height),
            catW: cat ? Math.round(cat.getBoundingClientRect().width) : 0
        };
    };
    let m = measure();
    if (visible && list.length && (m.h < 40 || m.catW < 10)) {
        box.innerHTML = groups.map((g) => accDayHTML(g.date, g.items, g.base, accPlainRowHTML)).join('');
        m = measure();
    }

    const shown = box.querySelectorAll('.dax-row, .dax-plain, .ad-line').length;
    let warn = $('#accRenderWarn');
    const bad = list.length && (shown !== list.length || m.h < 24);
    if (visible && bad) {
        if (!warn) {
            warn = document.createElement('div');
            warn.id = 'accRenderWarn';
            warn.style.cssText = 'margin:0 0 10px;padding:8px 10px;border-radius:8px;'
                + 'background:#fff3f1;border:1px solid #ffd6cf;color:#c8352a;font-size:12.5px;line-height:1.6';
            if (box.parentNode) box.parentNode.insertBefore(warn, box);
        }
        const cs = window.getComputedStyle ? window.getComputedStyle(box.querySelector('.dax-row, .dax-plain') || box) : null;
        warn.textContent = '明细自检：数据 ' + list.length + ' 笔，画出 ' + shown
            + ' 行，首行高 ' + m.h + 'px，分类名宽 ' + m.catW + 'px，'
            + 'display=' + (cs ? cs.display : '?') + '，行内边距=' + (cs ? cs.paddingTop : '?')
            + '。请把这行字连同下方截图发给开发者。';
    } else if (warn) {
        warn.remove();
    }
}

async function loadAccDetail(reset) {
    if (reset) { state.accSeq += 1; state.accLoadBusy = false; }
    if (state.accLoadBusy) return;
    if (!reset && !state.accHasMore) return;
    const seq = state.accSeq;
    const box = $('#accDetail');
    const more = $('#accMore');
    if (reset) {
        state.accDetail = [];
        state.accCursor = null;
        state.accHasMore = true;
        if (box) box.innerHTML = '';
    }
    state.accLoadBusy = true;
    if (more) more.textContent = '加载中…';
    const f = state.accFilter || {};
    const params = [];
    if (f.year && f.month) { params.push('year=' + f.year); params.push('month=' + f.month); }
    params.push('limit=60');
    const bq = bookQS();
    if (bq) params.push(bq);
    if (!reset && state.accCursor) params.push('cursor=' + encodeURIComponent(state.accCursor));
    try {
        const r = await getJSON('/account/page?' + params.join('&'));
        if (seq !== state.accSeq) return;      /* 切了账本/月份，旧响应直接丢 */
        const d = r.data || {};
        const items = d.list || [];
        state.accDetail = state.accDetail.concat(items);
        state.accCursor = d.nextCursor || null;
        state.accHasMore = !!d.hasMore;
        if (box) renderAccDetail();
        renderAccDetailMeta();
        if (more) more.textContent = state.accHasMore ? '继续上拉加载…' : '— 到底了 —';
        state.accLoadBusy = false;
    } catch (e) {
        state.accLoadBusy = false;
        if (more) more.textContent = '加载失败，点这里重试';
        toast(e.message, true);
    }
}

/* 点某个月：明细切到那个月，并滚到明细 */
async function accFocusMonth(year, month) {
    state.accOpenYear = Number(year) || null;
    state.accFilter = { year: Number(year) || 0, month: Number(month) || 0 };
    renderAccYears();
    await loadAccDetail(true);
    const panel = $('#accDetailPanel');
    if (panel) panel.scrollIntoView({ block: 'start' });
}

async function accShowAll() {
    state.accFilter = { year: 0, month: 0 };
    renderAccYears();
    await loadAccDetail(true);
}

/* ---------------------------- 多账本（1.7.0） ---------------------------- */
function bookQS() {
    return state.accBook && state.accBook !== 'all'
        ? ('book=' + encodeURIComponent(state.accBook)) : '';
}

async function loadBooks() {
    try {
        const r = await getJSON('/book/list');
        const d = r.data || {};
        state.books = d.books || [];
        state.bookAll = d.all || { count: 0, income: 0, expense: 0 };
        if (state.accBook !== 'all' && !state.books.some((b) => b.name === state.accBook)) {
            state.accBook = 'all';
        }
        renderBookChips();
        renderBookAdmin();
    } catch (e) {
        toast(e.message, true);
    }
}

function renderBookChips() {
    const box = $('#bookChips');
    if (!box) return;
    const cur = state.accBook;
    const all = state.bookAll || { count: 0 };
    let html = '<button type="button" class="book-chip' + (cur === 'all' ? ' on' : '') + '" data-book="all">'
        + '综合 <span class="bc-count">' + (all.count || 0) + '</span></button>';
    (state.books || []).forEach((b) => {
        html += '<button type="button" class="book-chip' + (cur === b.name ? ' on' : '') + '"'
            + ' data-book="' + esc(b.name) + '">' + esc(b.name)
            + ' <span class="bc-count">' + (b.count || 0) + '</span></button>';
    });
    html += '<button type="button" class="book-chip add" id="chipAddBook">＋ 新账本</button>';
    box.innerHTML = html;
    $$('#bookChips .book-chip[data-book]').forEach((el) => {
        el.onclick = () => setAccBook(el.dataset.book);
    });
    if ($('#chipAddBook')) $('#chipAddBook').onclick = () => {
        openMineSubPage('mine-books', 'books');
        setTimeout(() => { if ($('#newBookName')) $('#newBookName').focus(); }, 250);
    };
    /* 让当前选中的那本账滚进可视区，避免它藏在横向滚动外面 */
    const on = box.querySelector('.book-chip.on');
    if (on && box.scrollWidth > box.clientWidth) {
        const left = on.offsetLeft - 2;
        if (left > box.scrollLeft) box.scrollLeft = left;
        else if (left + on.offsetWidth > box.scrollLeft + box.clientWidth) {
            box.scrollLeft = left + on.offsetWidth - box.clientWidth + 2;
        }
    }
}

async function setAccBook(name) {
    const next = name || 'all';
    if (state.accBook === next) return;
    state.accBook = next;
    state.accFilter = { year: 0, month: 0 };
    state.accOpenYear = null;
    renderBookChips();
    /* 换账本时回到顶部，并重新打开汇总（含账本条笔数） */
    const sc = accScrollBox();
    if (sc) sc.scrollTop = 0;
    await loadAccountPage();
}

/* 账本选择下拉：自动分类 + 每本账 */
function bookOptionsHTML(current) {
    let html = '<option value="">自动归类（按分类/备注的关键词）</option>';
    (state.books || []).forEach((b) => {
        html += '<option value="' + esc(b.name) + '"'
            + (b.name === current ? ' selected' : '') + '>' + esc(b.name) + '</option>';
    });
    return html;
}

function currentBookSel() {
    const el = $('#accBook');
    return el ? el.value : '';
}

/* ---------------------------- 账本搜索（1.8.0）：跨全部账本、全部年份 ---------------------------- */
function hl(text, q) {
    let t = esc(text == null ? '' : String(text));
    const tokens = String(q || '').split(/[\s,，;；、]+/).filter((x) => x);
    if (!tokens.length) return t;
    tokens.forEach((tk) => {
        const s = esc(tk).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!s) return;
        try {
            /* (?![^<]*>) 保证不往已经生成的 <mark> 标签里再塞标签 */
            t = t.replace(new RegExp('(' + s + ')(?![^<]*>)', 'gi'), '<mark>$1</mark>');
        } catch (e) { /* 词里有异常字符就跳过高亮 */ }
    });
    return t;
}

function applyAccSearchView(on) {
    /* 搜索时把账本页正文收起来，只留搜索框和结果 */
    const hideIds = ['bookChips', 'accSum', 'accYearPanel', 'accDetailPanel'];
    hideIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.hidden = !!on;
    });
    const tips = document.getElementById('accSearchTip');
    if (tips) tips.hidden = !!on;
    const panel = document.getElementById('accSearchPanel');
    if (panel) panel.hidden = !on;
    const clr = document.getElementById('btnAccSearchClear');
    if (clr) clr.hidden = !on;
}

function renderAccSearch() {
    const box = $('#accSearchList');
    const meta = $('#accSearchMeta');
    if (!box) return;
    const d = state.accSearch;
    const st = d.stats || { income: 0, expense: 0, count: 0 };
    if (meta) {
        meta.textContent = d.list.length
            ? ('全部年份 · 全部账本｜共 ' + (st.count || d.list.length) + ' 笔 · 收入 ' + money(st.income)
               + ' · 支出 ' + money(st.expense)
               + ' · 结余 ' + money((st.income || 0) - (st.expense || 0)))
            : '';
    }
    if (!d.active) { box.innerHTML = ''; return; }
    if (!d.list.length) {
        box.innerHTML = '<div class="empty">没搜到「' + esc(d.q) + '」相关的记录<br>'
            + '已经从全部账本、全部年份里找过了<br>'
            + '可以试试金额（800 / &gt;800）、分类或备注里的词、账本名、日期（2017 / 2017-08 / 08-19）、收入或支出</div>';
        return;
    }
    box.innerHTML = d.list.slice(0, 600).map((rec) => (
        '<div class="sr-row" data-rec="' + rec.id + '">'
            + '<div class="sr-line1">'
            + '<span class="sr-date">' + rec.record_date + '<i>' + weekdayOf(rec.record_date) + '</i></span>'
            + '<span class="badge ' + rec.type + '">' + rec.type_text + '</span>'
            + '<span class="dr-book">' + esc(rec.book || '生活账本') + '</span>'
            + '<span class="sr-amt ' + rec.type + '">' + (rec.type === 'income' ? '+' : '−') + money(rec.amount) + '</span>'
            + '</div>'
            + '<div class="sr-line2">'
            + '<span class="sr-cat">' + hl(rec.category, d.q) + '</span>'
            + '<span class="sr-remark">' + hl(rec.remark || '', d.q) + '</span>'
            + '<span class="sr-view">查看</span>'
            + '</div>'
            + '</div>'
    )).join('')
    + (d.list.length > 600 ? '<div class="empty">共 ' + d.list.length + ' 笔，只显示前 600 笔，缩小一下条件</div>' : '');
}

async function runAccSearch(raw) {
    const q = (raw == null ? (($('#accSearchInput') || {}).value || '') : raw).trim();
    if (!q) {
        toast('要先输入要搜的内容', true);
        return;
    }
    if (state.accSearch.busy) return;
    state.accSearch.busy = true;
    const btn = $('#btnAccSearch');
    if (btn) { btn.disabled = true; btn.textContent = '搜索中…'; }
    try {
        const r = await getJSON('/account/list?limit=3000&q=' + encodeURIComponent(q));
        const d = r.data || {};
        state.accSearch.q = q;
        state.accSearch.list = d.list || [];
        state.accSearch.stats = d.stats || { income: 0, expense: 0, count: 0 };
        state.accSearch.active = true;
        applyAccSearchView(true);
        renderAccSearch();
    } catch (e) {
        toast(e.message, true);
    } finally {
        state.accSearch.busy = false;
        if (btn) { btn.disabled = false; btn.textContent = '搜索'; }
        const inp = $('#accSearchInput');
        if (inp) inp.blur();
    }
}

function exitAccSearch() {
    state.accSearch.active = false;
    state.accSearch.q = '';
    state.accSearch.list = [];
    applyAccSearchView(false);
    const inp = $('#accSearchInput');
    if (inp) inp.value = '';
    renderAccSearch();
}

/* 单笔详情（账本页明细点进来）：默认只读，点「编辑」才可改可删 */
function openRecordEditor(rec, mode) {
    mode = (mode === 'edit') ? 'edit' : 'view';
    const editing = mode === 'edit';

    state.modal = emptyModal();
    state.modal.date = rec.record_date;
    state.modal.editId = rec.id;
    state.modal.kind = rec.type;
    state.modal.viewRec = rec;
    state.modal.mode = mode;
    navOpenModal();

    showModal((editing ? '编辑这一笔' : '这一笔') + ' · ' + rec.record_date + ' ' + weekdayOf(rec.record_date),
        rec.type_text + ' · ' + rec.category + ' · ' + money(rec.amount));

    if (!editing) {
        $('#modalBody').innerHTML =
            '<div class="rec-view">'
            + '<div class="rv-row"><span class="rv-k">日期</span><span class="rv-v">' + rec.record_date + ' ' + weekdayOf(rec.record_date) + '</span></div>'
            + '<div class="rv-row"><span class="rv-k">类型</span><span class="rv-v">' + rec.type_text + '</span></div>'
            + '<div class="rv-row"><span class="rv-k">账本</span><span class="rv-v">' + esc(rec.book || '生活账本') + '</span></div>'
            + '<div class="rv-row"><span class="rv-k">分类</span><span class="rv-v">' + esc(rec.category) + '</span></div>'
            + '<div class="rv-row"><span class="rv-k">备注</span><span class="rv-v">' + (rec.remark ? esc(rec.remark) : '<span class="muted">（无）</span>') + '</span></div>'
            + '<div class="rv-row"><span class="rv-k">金额</span><span class="rv-v ' + rec.type + '">' + (rec.type === 'income' ? '+' : '−') + money(rec.amount) + '</span></div>'
            + '</div>'
            + '<div class="sec-tip">只读状态，点右下角「编辑」才能修改或删除</div>'
            + '<div class="list-title">当日其他记录</div>'
            + '<div class="day-list" id="dayList"></div>';
        $('#modalFoot').innerHTML =
            '<span class="spacer"></span>'
            + '<button class="btn secondary" id="btnRecClose">关闭</button>'
            + '<button class="btn" id="btnRecEdit">编辑</button>';
        $('#btnRecClose').onclick = navCloseModal;
        $('#btnRecEdit').onclick = () => openRecordEditor(rec, 'edit');
        renderDayList(rec.record_date);
        return;
    }

    $('#modalBody').innerHTML =
        '<div class="seg" id="seg">'
        + '<button type="button" data-kind="income">收入</button>'
        + '<button type="button" data-kind="expense">支出</button>'
        + '</div>'
        + '<div class="form-row"><input class="inp" id="accAmount" type="number" step="0.01" min="0" inputmode="decimal" placeholder="金额"></div>'
        + '<div class="form-row">'
        + '<input class="inp" id="accCategory" list="catList" placeholder="分类">'
        + '<input class="inp" id="accRemark" placeholder="备注（可选）">'
        + '</div>'
        + '<div class="form-row">'
        + '<select class="sel" id="accBook" title="记到哪本账">' + bookOptionsHTML(rec.book) + '</select>'
        + '</div>'
        + '<div class="chips" id="chips"></div>'
        + '<datalist id="catList"></datalist>'
        + '<div class="list-title">当日其他记录</div>'
        + '<div class="day-list" id="dayList"></div>';

    $('#modalFoot').innerHTML =
        '<button class="btn danger sm" id="btnRecDel">删除这一笔</button>'
        + '<span class="spacer"></span>'
        + '<button class="btn secondary" id="btnRecClose">关闭</button>'
        + '<button class="btn" id="btnRecSave">保存</button>';

    syncAccountForm();
    loadAccCategories().then(() => { if ($('#chips')) syncAccountForm(); });
    if ($('#accAmount')) $('#accAmount').value = rec.amount;
    if ($('#accCategory')) $('#accCategory').value = rec.category;
    if ($('#accRemark')) $('#accRemark').value = rec.remark || '';

    $$('#seg button').forEach((b) => {
        b.onclick = () => { state.modal.kind = b.dataset.kind; syncAccountForm(); };
    });
    $('#btnRecClose').onclick = navCloseModal;
    $('#btnRecSave').onclick = async () => {
        const f = readAccountForm();
        if (!f.amountRaw) return toast('请填金额', true);
        const amount = Number(f.amountRaw);
        if (!isFinite(amount) || amount <= 0) return toast('金额填写有误', true);
        if (!f.category) return toast('请填分类', true);
        try {
            await putJSON('/account/' + rec.id, {
                record_date: rec.record_date,
                type: state.modal.kind,
                category: f.category,
                amount: amount,
                remark: f.remark,
                book: currentBookSel()
            });
            navCloseModal();
            toast('已更新这一笔');
            await refreshAll();
            await reloadAcc();
        } catch (e) {
            toast(e.message, true);
        }
    };
    $('#btnRecDel').onclick = async () => {
        if (!window.confirm('确定删除 ' + rec.record_date + ' 的这笔「' + rec.category + ' ' + money(rec.amount) + '」？')) return;
        try {
            await delJSON('/account/' + rec.id);
            navCloseModal();
            toast('已删除');
            await refreshAll();
            await reloadAcc();
        } catch (e) {
            toast(e.message, true);
        }
    };
    renderDayList(rec.record_date);
}

/* ---------------------------- 账本管理（我的页） ---------------------------- */
function renderBookAdmin() {
    const box = $('#bookAdmin');
    if (!box) return;
    const books = state.books || [];
    if (!books.length) {
        box.innerHTML = '<div class="empty">还没有账本数据</div>';
        return;
    }
    box.innerHTML = books.map((b, i) => (
        '<div class="book-admin-row" data-name="' + esc(b.name) + '">'
        + '<span class="ba-drag" data-drag-idx="' + i + '" title="按住上下拖动；单击可选上移/下移/置顶/置底">'
        + '<span class="tri up"></span><span class="bar"></span><span class="tri down"></span></span>'
        + '<span class="ba-name">' + esc(b.name) + '</span>'
        + '<span class="ba-kw">'
        + ((b.keywords && b.keywords.length) ? esc(b.keywords.join('、'))
            : (b.builtin ? '内置账本' : '未设关键词'))
        + '</span>'
        + '<span class="ba-cnt">' + (b.count || 0) + ' 笔</span>'
        + '<button class="mini-btn" data-book-edit="' + esc(b.name) + '">' + (b.builtin ? '查看' : '编辑') + '</button>'
        + '</div>'
    )).join('');
    $$('#bookAdmin [data-book-edit]').forEach((el) => {
        el.onclick = () => openBookEditor(el.dataset.bookEdit);
    });
    enableBookDrag();
}

/* 1.20.15：按住手柄上下拖动。触屏走 touch、鼠标走 pointer，两条通道各自独立，
   避免手指滑动被页面滚动抢走（pointercancel）后拖不动；拖动时被拖行整行跟手，
   其余账本实时让位（上移/下移），松手才落位并保存 */
function enableBookDrag() {
    const box = $('#bookAdmin');
    if (!box || box.__dragBound) return;
    box.__dragBound = true;

    const hasTouchEvt = ('ontouchstart' in window);

    /* 老内核可能没有 Element.closest，自己往上找 */
    const upFind = (el, sel) => {
        let n = el;
        while (n && n.nodeType === 1) {
            if (n.matches && n.matches(sel)) return n;
            n = n.parentElement;
        }
        return null;
    };

    let dragEl = null, from = -1, rows = [], h0 = 0;
    let downY = 0, curY = 0, lastTarget = -1, movedAny = false;
    let viaTouch = false, skipClickUntil = 0;

    const rowsNow = () => Array.from(box.querySelectorAll('.book-admin-row'));

    const ptY = (e) => {
        if (viaTouch) {
            const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
            return t ? t.clientY : curY;
        }
        return typeof e.clientY === 'number' ? e.clientY : curY;
    };

    /* 按下那一刻把每行的真实位置量一次；拖动期间只改 transform，不改布局，这份坐标一直有效 */
    const snapshot = () => {
        rows = rowsNow().map((el) => {
            const r = el.getBoundingClientRect();
            return { el: el, name: el.dataset.name, top: r.top, height: r.height, bottom: r.bottom };
        });
        h0 = rows[from] ? rows[from].height : 0;
    };

    const clearTf = () => {
        rowsNow().forEach((el) => { el.style.transform = ''; });
    };

    /* 目标位 target：被拖行应该插到"其余行"里的第 target 个位置之前 */
    const applyShifts = (target, d) => {
        const n = rows.length;
        const others = [];
        for (let i = 0; i < n; i++) if (i !== from) others.push(i);
        const q = target >= others.length ? n : others[target];
        for (let i = 0; i < n; i++) {
            if (i === from) continue;
            let dy2 = 0;
            if (q > from && i > from && i < q) dy2 = -h0;        /* 往下拖：中间这些往上让 */
            else if (q < from && i >= q && i < from) dy2 = h0;   /* 往上拖：中间这些往下让 */
            rows[i].el.style.transform = dy2 ? 'translateY(' + dy2 + 'px)' : '';
        }
        dragEl.style.transform = 'translateY(' + d + 'px)';
    };

    const onMove = (e) => {
        if (!dragEl) return;
        if (e.cancelable) e.preventDefault();
        curY = ptY(e);
        if (Math.abs(curY - downY) > 6) movedAny = true;
        if (!rows.length) snapshot();

        const n = rows.length;
        let d = curY - downY;
        const topLimit = rows[0].top - rows[from].top;
        const botLimit = rows[n - 1].bottom - rows[from].bottom;
        if (d < topLimit) d = topLimit;
        if (d > botLimit) d = botLimit;
        dragEl.style.transform = 'translateY(' + d + 'px)';   /* 先让行跟手 */

        const others = [];
        for (let i = 0; i < n; i++) if (i !== from) others.push(i);

        /* 用被拖行当前的中心点，数一数它越过了其余几行 */
        const center = rows[from].top + d + h0 / 2;
        let target = 0;
        for (let i = 0; i < n; i++) {
            if (i === from) continue;
            if (center >= rows[i].top + rows[i].height / 2) target++;
        }
        /* 贴住列表两端就锁到最前/最后，避免行高相同导致落不到头 */
        if (d <= topLimit + 2) target = 0;
        else if (d >= botLimit - 2) target = others.length;

        if (target !== lastTarget) {
            lastTarget = target;
            applyShifts(target, d);
        }
    };

    const unbindMove = () => {
        document.removeEventListener('touchmove', onMove);
        document.removeEventListener('touchend', onUp);
        document.removeEventListener('touchcancel', onCancel);
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', onCancel);
    };

    const onUp = async (e) => {
        if (!dragEl) return;
        const el = dragEl;
        const dragged = from;
        const target = lastTarget < 0 ? dragged : lastTarget;
        if (e) curY = ptY(e);
        dragEl = null;
        from = -1;
        lastTarget = -1;
        unbindMove();
        el.classList.remove('dragging');
        skipClickUntil = Date.now() + 450;

        if (!movedAny) {
            clearTf();
            el.style.transform = '';
            openBookOrderMenu(el.dataset.name);
            return;
        }

        /* 新顺序：其余行保持相对次序，把被拖行插到 target 位置 */
        const restNames = rows.filter((r, i) => i !== dragged).map((r) => r.name);
        const names = restNames.slice();
        names.splice(target, 0, el.dataset.name);

        /* 让位后的视觉位置就是最终位置，这里直接清 transform 并按新顺序挪 DOM，画面不跳 */
        clearTf();
        el.style.transform = '';
        names.forEach((nm) => {
            const row = rowsNow().find((r) => r.dataset.name === nm);
            if (row) box.appendChild(row);
        });

        const map = {};
        (state.books || []).forEach((b) => { map[b.name] = b; });
        const ordered = names.map((nm) => map[nm]).filter(Boolean);
        if (ordered.length === names.length) {
            state.books = ordered;
            renderBookChips();
        }

        try {
            await putJSON('/account/books/order', { names: names });
            toast('账本顺序已保存');
        } catch (err) {
            const msg = err.message || '顺序保存失败';
            /* 404/接口不存在 = NAS 上的服务端还是旧版本，必须重启应用才生效 */
            if (/404|不存在/.test(msg)) {
                toast('服务端版本较旧：请在飞牛应用中心停止后再启动本应用', true);
            } else {
                toast(msg, true);
            }
            await loadBooks();
        }
    };

    /* 手指被系统手势/滚动抢走时的兜底：立刻复位，不让状态卡死 */
    const onCancel = () => {
        if (!dragEl) return;
        const el = dragEl;
        dragEl = null;
        from = -1;
        lastTarget = -1;
        unbindMove();
        el.classList.remove('dragging');
        clearTf();
        el.style.transform = '';
        skipClickUntil = Date.now() + 450;
    };

    const start = (e, y, touch) => {
        if (dragEl) return;
        const h = upFind(e.target, '.ba-drag');
        if (!h) return;
        const row = upFind(h, '.book-admin-row');
        if (!row) return;
        if (e.cancelable) e.preventDefault();
        viaTouch = !!touch;
        const list = rowsNow();
        const idx = list.indexOf(row);
        if (idx < 0) return;
        dragEl = row;
        from = idx;
        lastTarget = idx;
        downY = curY = y || 0;
        movedAny = false;
        skipClickUntil = 0;
        snapshot();
        row.classList.add('dragging');

        if (touch) {
            document.addEventListener('touchmove', onMove, { passive: false });
            document.addEventListener('touchend', onUp, false);
            document.addEventListener('touchcancel', onCancel, false);
        } else {
            document.addEventListener('pointermove', onMove, false);
            document.addEventListener('pointerup', onUp, false);
            document.addEventListener('pointercancel', onCancel, false);
        }
    };

    box.addEventListener('touchstart', (e) => {
        const t = e.touches && e.touches[0];
        if (!t) return;
        start(e, t.clientY, true);
    }, { passive: false });

    box.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' && hasTouchEvt) return;   /* 触屏统一交给 touch 通道 */
        start(e, e.clientY || 0, false);
    }, { passive: false });

    /* 双保险：拖动事件被系统吞掉时，单击手柄也能用菜单调顺序 */
    box.addEventListener('click', (e) => {
        if (Date.now() < skipClickUntil) return;
        const h = upFind(e.target, '.ba-drag');
        if (!h) return;
        const row = upFind(h, '.book-admin-row');
        if (row) openBookOrderMenu(row.dataset.name);
    }, false);
}

/* 账本排序微调菜单：单击三短横时用，长列表点两下比拖更准 */
function openBookOrderMenu(name) {
    const books = state.books || [];
    const i = books.findIndex((b) => b.name === name);
    if (i < 0) return;
    const n = books.length;
    const acts = [];
    if (i > 0) acts.push({ label: '上移一格', delta: -1 });
    if (i < n - 1) acts.push({ label: '下移一格', delta: 1 });
    if (i > 1) acts.push({ label: '移到最前', delta: 'top' });
    if (i < n - 2) acts.push({ label: '移到最后', delta: 'bottom' });
    if (!acts.length) return;

    navOpenModal();
    showModal('账本排序 · ' + name, '选一个目标位置，立刻生效');
    $('#modalBody').innerHTML = '<div class="ord-menu">' + acts.map((a, k) =>
        '<button class="btn secondary" data-k="' + k + '">' + a.label + '</button>'
    ).join('') + '</div>';
    $('#modalFoot').innerHTML = '<span class="spacer"></span>'
        + '<button class="btn secondary" id="ordClose">关闭</button>';
    $('#ordClose').onclick = navCloseModal;

    $$('#modalBody [data-k]').forEach((btn) => {
        btn.onclick = async () => {
            const a = acts[Number(btn.dataset.k)];
            const list = (state.books || []).slice();
            const from = list.findIndex((b) => b.name === name);
            if (from < 0) return;
            let to = from;
            if (a.delta === 'top') to = 0;
            else if (a.delta === 'bottom') to = list.length - 1;
            else to = from + a.delta;
            try {
                await __bookMove(from, to);
                navCloseModal();
                toast('账本顺序已保存');
            } catch (e) {
                navCloseModal();
                toast(e.message || '顺序保存失败', true);
                await loadBooks();
            }
        };
    });
}

async function __bookMove(from, to) {
    const list = (state.books || []).slice();
    if (from < 0 || to < 0 || from >= list.length || to >= list.length) return;
    const item = list.splice(from, 1)[0];
    list.splice(to, 0, item);
    state.books = list;
    renderBookAdmin();
    renderBookChips();
    await putJSON('/account/books/order', { names: list.map((b) => b.name) });
}

function openBookEditor(name) {
    const book = (state.books || []).find((b) => b.name === name);
    if (!book) return;
    navOpenModal();
    showModal('账本 · ' + book.name, book.builtin
        ? '内置账本：不能改名，也不能删除'
        : '改名或调整自动归类关键词');
    $('#modalBody').innerHTML =
        '<div class="form-row"><input class="inp" id="bkName" placeholder="账本名称" value="'
        + esc(book.name) + '"' + (book.builtin ? ' readonly' : '') + '></div>'
        + '<div class="form-row"><input class="inp" id="bkKeywords" placeholder="关键词，逗号分隔" value="'
        + esc((book.keywords || []).join(',')) + '"></div>'
        + '<div class="sec-tip">记账时只要「分类」或「备注」里出现任一关键词，这笔就自动归到这本账；'
        + '在记账表单里手动选了某本账，则以手动选的为准。</div>'
        + '<div class="list-title">当前关键词</div>'
        + '<div class="book-kw-list">'
        + ((book.keywords && book.keywords.length)
            ? book.keywords.map((k) => '<span class="book-kw">' + esc(k) + '</span>').join('')
            : '<span class="muted">（没设关键词，只能手动选这本账）</span>')
        + '</div>';

    $('#modalFoot').innerHTML =
        (book.builtin ? '' : '<button class="btn danger sm" id="bkDel">删除这本</button>')
        + '<span class="spacer"></span>'
        + '<button class="btn secondary" id="bkClose">关闭</button>'
        + (book.builtin ? '' : '<button class="btn" id="bkSave">保存</button>');

    $('#bkClose').onclick = navCloseModal;
    if ($('#bkSave')) {
        $('#bkSave').onclick = async () => {
            const nm = ($('#bkName').value || '').trim();
            const kw = ($('#bkKeywords').value || '').trim();
            if (!nm) return toast('账本名称不能空', true);
            try {
                const r = await putJSON('/book', { name: book.name, new_name: nm, keywords: kw });
                navCloseModal();
                toast('已保存：' + ((r && r.name) || nm));
                if (state.accBook === book.name) state.accBook = (r && r.name) || nm;
                await loadBooks();
                await reloadAcc();
            } catch (e) {
                toast(e.message, true);
            }
        };
    }
    if ($('#bkDel')) {
        $('#bkDel').onclick = async () => {
            if (!window.confirm('删除「' + book.name + '」？名下 ' + (book.count || 0) + ' 笔会退回生活账本。')) return;
            try {
                const r = await delJSON('/book?name=' + encodeURIComponent(book.name));
                navCloseModal();
                toast((r && r.message) || '已删除');
                if (state.accBook === book.name) state.accBook = 'all';
                await loadBooks();
                await reloadAcc();
            } catch (e) {
                toast(e.message, true);
            }
        };
    }
}

/* ---------------------------- 我的页面 ---------------------------- */

function sizeText(bytes) {
    const b = Number(bytes || 0);
    if (b >= 1024 * 1024) return (b / 1024 / 1024).toFixed(2) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
    return b + ' B';
}

function renderMine() {
    const m = state.meta || {};
    $('#mvDiary').textContent = (m.diary_count || 0) + ' 篇';
    $('#mvAccount').textContent = (m.account_count || 0) + ' 笔';
    $('#mvIncome').textContent = money(m.total_income);
    $('#mvExpense').textContent = money(m.total_expense);

    $('#mineInfo').innerHTML =
        '登录账号：' + esc(m.username || state.userName || '—') + '<br>'
        + '访问地址：' + esc(location.origin + BASE) + '<br>'
        + '应用版本：' + esc(m.version || '—') + '<br>'
        + '数据文件：' + esc(sizeText(m.db_size)) + '（SQLite）<br>'
        + '最早日记：' + esc(m.first_diary_date || '—');
    if ($('#accUsername') && !$('#accUsername').value) {
        $('#accUsername').value = m.username || state.userName || '';
    }

    const isAdmin = !!m.is_admin;
    if ($('#inviteCard')) $('#inviteCard').hidden = !isAdmin;
    if (isAdmin) loadInviteCard();
    renderBookAdmin();
}

/* ---------------------------- 邀请码（admin） ---------------------------- */
function fmtTime(ts) {
    const n = Number(ts || 0);
    if (!n) return '—';
    const d = new Date(n * 1000);
    const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function copyText(text, okMsg) {
    const value = String(text || '');
    if (!value) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(() => toast(okMsg || '已复制')).catch(() => {
            window.prompt('复制下面内容：', value);
        });
    } else {
        window.prompt('复制下面内容：', value);
    }
}

async function loadInviteCard() {
    try {
        const inv = await getJSON('/admin/invite');
        const d = inv.data || {};
        if ($('#inviteCode')) $('#inviteCode').textContent = d.code || '—';
        if ($('#inviteMeta')) {
            $('#inviteMeta').textContent = d.code
                ? ('有效期至 ' + fmtTime(d.expire_ts) + '，还剩 ' + (d.remaining_days || 0)
                   + ' 天；已使用 ' + (d.used_count || 0) + ' 次')
                : '还没有生成邀请码';
        }
    } catch (e) {
        if ($('#inviteMeta')) $('#inviteMeta').textContent = '邀请码读取失败：' + e.message;
    }
}



/* ---------------------------- 数据加载 ---------------------------- */
async function loadMarks() {
    const [d, a] = await Promise.all([
        getJSON('/diary/marks'),
        getJSON('/account/marks')
    ]);
    state.diaryDates = new Set(d.dates || []);
    state.accountMap = new Map((a.marks || []).map((m) => [m.date, m]));
}

async function loadAnniv() {
    const r = await getJSON('/anniv?days=365');
    const d = r.data || {};
    state.annivList = (d.list || []).slice().sort((a, b) => {
        const da = a.daysLeft >= 0 ? a.daysLeft : 99999;
        const db = b.daysLeft >= 0 ? b.daysLeft : 99999;
        return da - db || String(a.name || '').localeCompare(String(b.name || ''), 'zh');
    });
    state.annivUpcoming = d.upcoming || [];
    renderAnnivHome();
    renderAnnivAdmin();
}

async function loadMonth() {
    const [l, s] = await Promise.all([
        getJSON('/account/list?year=' + state.year + '&month=' + (state.month + 1)),
        getJSON('/account/stats?year=' + state.year + '&month=' + (state.month + 1))
    ]);
    state.monthData = l.data;
    state.monthStats = s.data;
    renderAccountPanel();
    renderCalSheet();
}

async function loadMeta() {
    const r = await getJSON('/meta');
    state.meta = r.data || {};
    renderMine();
}

async function refreshAll() {
    try {
        const jobs = [loadMarks(), loadAnniv(), loadMonth(), loadDiaryMonth()];
        if (state.tab === 'diary' && state.sub === 'list') jobs.push(loadDiaryList(true));
        if (state.tab === 'account') jobs.push(loadAccDetail());
        if (state.tab === 'mine') jobs.push(loadMeta());
        await Promise.all(jobs);
        if (state.sub === 'home') renderCalendar();
    } catch (e) {
        toast(e.message, true);
    }
}

/* ---------------------------- 弹窗基础 ---------------------------- */
function showModal(title, sub) {
    $('#modalTitle').textContent = title;
    $('#modalSub').textContent = sub || '';
    $('#mask').hidden = false;
}

function emptyModal() {
    return {
        date: '', kind: 'expense', editId: null, records: [], recordsStats: {},
        mode: 'view', diaryContent: '', diaryUpdate: '',
        diaryExisting: false, diaryChanged: false, busy: false, accDate: ''
    };
}

function closeModal() {
    $('#mask').hidden = true;
    $('#modalBody').innerHTML = '';
    $('#modalFoot').innerHTML = '';
    state.modal = emptyModal();
}

/* ---------------------------- 当天录入：日记 + 账本同屏 ---------------------------- */
function readAccountForm() {
    return {
        amountRaw: ($('#accAmount') ? $('#accAmount').value : '').trim(),
        category: ($('#accCategory') ? $('#accCategory').value : '').trim(),
        remark: ($('#accRemark') ? $('#accRemark').value : '').trim()
    };
}

function categoryOptions(kind) {
    const box = state.cats && state.cats[kind];
    if (box && box.length) return box.map((c) => c.name);
    return (kind === 'income' ? CAT_INCOME : CAT_EXPENSE).slice();
}

/* ---------------------------- 分类管理（1.20.0） ----------------------------
   在「记一笔」表单里点「管理分类」进来：增、改名、删都在这里做；
   删除只是从候选里去掉，历史账目仍保留原来的分类名。 */
function snapshotAccDraft() {
    const f = readAccountForm();
    return {
        kind: state.modal.kind,
        amount: f.amountRaw || '',
        category: f.category || '',
        remark: f.remark || '',
        book: currentBookSel()
    };
}

function applyAccDraft(d) {
    if (!d) return;
    state.modal.kind = d.kind || 'expense';
    syncAccountForm();
    if ($('#accAmount')) $('#accAmount').value = d.amount;
    if ($('#accCategory')) $('#accCategory').value = d.category;
    if ($('#accRemark')) $('#accRemark').value = d.remark;
    if ($('#accBook')) $('#accBook').value = d.book;
}

function openCategoryManagerForForm() {
    const draft = snapshotAccDraft();
    state.catKind = (draft.kind === 'income') ? 'income' : 'expense';
    state.catBack = () => {
        if (state.modal.editId && state.modal.viewRec) {
            const rec = state.modal.viewRec;
            const mode = state.modal.mode;
            openRecordEditor(rec, mode);
        } else {
            renderDayModal(state.modal.mode === 'view' ? 'view' : 'edit');
            if ($('#accFormBox')) $('#accFormBox').hidden = false;
        }
        applyAccDraft(draft);
    };
    showModal('分类管理', '加、改名、删都在这儿；删掉的只是候选，老账目还是原来的分类名');
    $('#modalFoot').innerHTML = '<span class="spacer"></span><button class="btn" id="btnCatDone">完成</button>';
    if ($('#btnCatDone')) $('#btnCatDone').onclick = closeCategoryManager;
    loadAccCategories(true).then(renderCategoryAdmin);
}

function closeCategoryManager() {
    const back = state.catBack;
    state.catBack = null;
    state.catKind = null;
    if (back) back();
    else navCloseModal();
}

function renderCategoryAdmin() {
    const body = $('#modalBody');
    if (!body || !state.catKind) return;
    const kind = state.catKind;
    const list = (state.cats && state.cats[kind]) || [];
    body.innerHTML =
        '<div class="seg" id="catSeg">'
        + '<button type="button" data-ckind="expense" class="' + (kind === 'expense' ? 'on expense' : '') + '">支出分类</button>'
        + '<button type="button" data-ckind="income" class="' + (kind === 'income' ? 'on income' : '') + '">收入分类</button>'
        + '</div>'
        + '<div class="form-row cat-add">'
        + '<input class="inp" id="catNewName" maxlength="12" placeholder="新分类，例如 宠物 / 油费 / 学杂费">'
        + '<button class="btn" id="btnCatAdd">添加</button>'
        + '</div>'
        + '<div class="cat-mgr-list" id="catMgrList">'
        + (list.length ? list.map((c) => (
            '<div class="cat-mgr-row" data-cid="' + c.id + '">'
            + '<button type="button" class="cm-grip" data-cat-grip="1" aria-label="按住拖动排序" title="按住拖动排序"></button>'
            + '<span class="cm-name">' + esc(c.name) + '<i>' + (c.count || 0) + ' 笔</i></span>'
            + '<span class="cm-ops">'
            + '<button type="button" class="mini-btn" data-cat-rename="1">改名</button>'
            + '<button type="button" class="mini-btn danger" data-cat-del="1">删除</button>'
            + '</span>'
            + '</div>'
        )).join('') : '<div class="empty">还没有分类，上面输入一个就能用</div>')
        + '</div>'
        + '<div class="sec-foot cat-mgr-foot">'
        + '<button type="button" class="btn secondary sm" id="btnCatReset">恢复按常用排序</button>'
        + '<span class="sec-tip">按住左边的三横按钮上下拖动就能调顺序，松手自动保存；'
        + (state.catsManual && state.catsManual[kind] ? '现在是手动顺序' : '现在按记账笔数自动排') + '</span>'
        + '</div>'
        + '<div class="sec-tip">手打的新分类下次会自动出现在候选里；删除分类不影响已经记过的账目。</div>';

    $$('#catSeg button').forEach((b) => {
        b.onclick = () => { state.catKind = b.dataset.ckind; renderCategoryAdmin(); };
    });
    if ($('#btnCatAdd')) $('#btnCatAdd').onclick = addCategoryFromInput;
    if ($('#btnCatReset')) $('#btnCatReset').onclick = resetCatOrder;
    if ($('#catNewName')) {
        $('#catNewName').addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); addCategoryFromInput(); }
        });
    }
    bindCatRows();
}

function bindCatRows() {
    $$('#modalBody .cat-mgr-row').forEach((row) => {
        const cid = Number(row.dataset.cid);
        const name = (row.querySelector('.cm-name') || {}).firstChild;
        const nm = name ? name.textContent : '';
        const ren = row.querySelector('[data-cat-rename]');
        const del = row.querySelector('[data-cat-del]');
        if (ren) ren.onclick = () => startCatRename(row, cid, nm);
        if (del) del.onclick = () => removeCategory(cid, nm);
    });
    enableCatDrag();
}

/* 1.20.5：长按行首 ⋮⋮ 拖动排序（替代 ↑↓）
   只按在把手上才算拖，页面本身仍可正常滚动；松手一次写库，失败回滚。 */
function enableCatDrag() {
    const listBox = $('#catMgrList');
    if (!listBox) return;
    const rows = () => Array.prototype.slice.call(listBox.querySelectorAll('.cat-mgr-row'));
    let drag = null;
    let timer = null;

    const clearGhost = () => {
        rows().forEach((r) => {
            r.style.transform = '';
            r.classList.remove('dragging');
        });
    };

    const start = (row, ev) => {
        const all = rows();
        const idx = all.indexOf(row);
        if (idx < 0) return;
        /* 行距 = 首行高度 + 相邻两行间距 */
        const h0 = row.getBoundingClientRect().height;
        let gap = 0;
        if (all.length > 1) {
            gap = Math.max(0, all[1].getBoundingClientRect().top - all[0].getBoundingClientRect().bottom);
        }
        drag = {
            row: row,
            idx: idx,
            target: idx,
            startY: ev.clientY,
            step: h0 + gap,
            all: all,
            moved: false
        };
        row.classList.add('dragging');
        if (row.setPointerCapture) {
            try { row.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
        }
        document.body.classList.add('cat-dragging');
    };

    const onMove = (ev) => {
        if (!drag) return;
        const dy = ev.clientY - drag.startY;
        if (Math.abs(dy) > 4) drag.moved = true;
        drag.row.style.transform = 'translateY(' + dy + 'px)';
        const offset = Math.round(dy / drag.step);
        let target = drag.idx + offset;
        target = Math.max(0, Math.min(drag.all.length - 1, target));
        if (target === drag.target) return;
        drag.target = target;
        /* 其他行按目标位置让位 */
        drag.all.forEach((r, k) => {
            if (r === drag.row) return;
            let shift = 0;
            if (drag.idx < target && k > drag.idx && k <= target) shift = -drag.step;
            else if (drag.idx > target && k >= target && k < drag.idx) shift = drag.step;
            r.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
        });
    };

    const finish = (cancelled) => {
        if (!drag) return;
        const d = drag;
        drag = null;
        document.body.classList.remove('cat-dragging');
        if (cancelled || !d.moved || d.target === d.idx) {
            clearGhost();
            return;
        }
        const kind = state.catKind;
        const list = (state.cats && state.cats[kind]) || [];
        const from = list.findIndex((c) => Number(c.id) === Number(d.row.dataset.cid));
        if (from < 0) { clearGhost(); return; }
        const item = list.splice(from, 1)[0];
        list.splice(d.target, 0, item);
        state.catsManual = Object.assign({}, state.catsManual, { [kind]: true });
        renderCategoryAdmin();
        saveCatOrder(kind);
    };

    rows().forEach((row) => {
        const grip = row.querySelector('[data-cat-grip]');
        if (!grip) return;
        /* 长按 180ms 才进入拖动，短按不改变顺序 */
        grip.addEventListener('pointerdown', (ev) => {
            if (ev.button !== undefined && ev.button !== 0) return;
            ev.preventDefault();
            const rowEl = grip.closest('.cat-mgr-row');
            timer = setTimeout(() => { timer = null; start(rowEl, ev); }, 180);
            const up = () => {
                if (timer) { clearTimeout(timer); timer = null; }
                grip.removeEventListener('pointerup', up);
                grip.removeEventListener('pointercancel', up);
            };
            grip.addEventListener('pointerup', up);
            grip.addEventListener('pointercancel', up);
        });
        grip.addEventListener('pointermove', (ev) => {
            if (drag && drag.row === row) {
                ev.preventDefault();
                onMove(ev);
            }
        });
        grip.addEventListener('pointerup', () => finish(false));
        grip.addEventListener('pointercancel', () => finish(true));
    });
    /* 鼠标拖出把手也继续跟随 */
    listBox.addEventListener('pointermove', (ev) => {
        if (drag) onMove(ev);
    });
    listBox.addEventListener('pointerup', () => finish(false));
    listBox.addEventListener('pointercancel', () => finish(true));
}

/* 1.20.4 手动排序：↑ ↓ 挪一格就立刻存到 NAS，下次打开还是这个顺序 */
function moveCategory(cid, dir) {
    const kind = state.catKind;
    const list = (state.cats && state.cats[kind]) || [];
    const i = list.findIndex((c) => Number(c.id) === Number(cid));
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
    state.catsManual = Object.assign({}, state.catsManual, { [kind]: true });
    renderCategoryAdmin();
    saveCatOrder(kind);
}

async function saveCatOrder(kind) {
    const ids = (((state.cats || {})[kind]) || []).map((c) => c.id);
    try {
        const r = await putJSON('/account/categories/order', { kind: kind, ids: ids });
        const d = r.data || {};
        applyCatPayload(d, d.manual);
        state.catsAt = Date.now();
        if ($('#chips')) syncAccountForm();
        toast('顺序已保存');
    } catch (e) {
        toast(e.message, true);
        await loadAccCategories(true);
        renderCategoryAdmin();
    }
}

async function resetCatOrder() {
    const kind = state.catKind;
    try {
        const r = await postJSON('/account/categories/reset', { kind: kind });
        const d = r.data || {};
        applyCatPayload(d, d.manual);
        state.catsAt = Date.now();
        renderCategoryAdmin();
        if ($('#chips')) syncAccountForm();
        toast('已改回按常用排序');
    } catch (e) {
        toast(e.message, true);
    }
}

function startCatRename(row, cid, name) {
    row.classList.add('editing');
    row.innerHTML = '<input class="inp sm" id="catRenameInput" maxlength="12" value="' + esc(name) + '">'
        + '<span class="cm-ops">'
        + '<button type="button" class="mini-btn" data-cat-save="1">保存</button>'
        + '<button type="button" class="mini-btn" data-cat-cancel="1">取消</button>'
        + '</span>';
    const inp = $('#catRenameInput');
    if (inp) {
        inp.focus();
        inp.select();
        inp.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); saveCatRename(cid, inp.value); }
            if (ev.key === 'Escape') { ev.preventDefault(); renderCategoryAdmin(); }
        });
    }
    const save = row.querySelector('[data-cat-save]');
    if (save) save.onclick = () => saveCatRename(cid, inp ? inp.value : '');
    const cancel = row.querySelector('[data-cat-cancel]');
    if (cancel) cancel.onclick = () => renderCategoryAdmin();
}

async function addCategoryFromInput() {
    const inp = $('#catNewName');
    const name = (inp ? inp.value : '').trim();
    if (!name) { toast('先输入分类名', true); return; }
    try {
        await postJSON('/account/categories', { kind: state.catKind, name: name });
        if (inp) inp.value = '';
        await loadAccCategories(true);
        renderCategoryAdmin();
        toast('已添加「' + name + '」');
    } catch (e) {
        toast(e.message, true);
    }
}

async function saveCatRename(cid, raw) {
    const name = String(raw || '').trim();
    if (!name) { toast('分类名不能空着', true); return; }
    try {
        await putJSON('/account/categories/' + cid, { name: name });
        await loadAccCategories(true);
        renderCategoryAdmin();
        toast('已改名为「' + name + '」，老账目一起跟着改');
        await reloadAccSoft();
    } catch (e) {
        toast(e.message, true);
    }
}

async function removeCategory(cid, name) {
    if (!window.confirm('从候选里删掉「' + name + '」？\n已经记过的账目还是这个名字，不会被删。')) return;
    try {
        await delJSON('/account/categories/' + cid);
        await loadAccCategories(true);
        renderCategoryAdmin();
        toast('已从候选里删掉「' + name + '」');
    } catch (e) {
        toast(e.message, true);
    }
}

/* 改名会影响统计，账本页在后台悄悄刷一遍（不打断当前操作） */
async function reloadAccSoft() {
    if (state.tab !== 'account') return;
    await loadAccountPage();
}

function syncAccountForm() {
    const kind = state.modal.kind;
    $$('#seg button').forEach((b) => {
        b.className = (b.dataset.kind === kind) ? ('on ' + kind) : '';
    });

    const cats = categoryOptions(kind);
    const box = $('#chips');
    if (box) {
        const cur = ($('#accCategory') && $('#accCategory').value) ? $('#accCategory').value.trim() : '';
        const expand = !!state.modal.catExpand;
        const LIMIT = 9;
        let show = (expand || cats.length <= LIMIT) ? cats.slice() : cats.slice(0, LIMIT);
        // 已经填了但不在常用里的分类，得留在明面上，别让选中项凭空消失
        if (!expand && cur && show.indexOf(cur) < 0) show.push(cur);
        let html = show.map((c) => (
            '<button type="button" class="chip' + (c === cur ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>'
        )).join('');
        if (cats.length > LIMIT) {
            html += '<button type="button" class="chip chip-more" data-cat-more="1">'
                + (expand ? '收起 ▴' : '更多 ' + (cats.length - LIMIT) + ' ▾') + '</button>';
        }
        html += '<button type="button" class="chip chip-mgr" data-cat-mgr="1">⚙ 管理分类</button>';
        box.innerHTML = html;
    }
    if ($('#catList')) {
        $('#catList').innerHTML = cats.map((c) => '<option value="' + esc(c) + '"></option>').join('');
    }
    if ($('#formTitle')) {
        $('#formTitle').textContent = state.modal.editId ? '修改这一笔' : '记一笔';
    }
    if ($('#btnAccReset')) {
        $('#btnAccReset').hidden = !state.modal.editId;
    }
}

function resetAccountForm() {
    state.modal.editId = null;
    if ($('#accAmount')) $('#accAmount').value = '';
    if ($('#accCategory')) $('#accCategory').value = '';
    if ($('#accRemark')) $('#accRemark').value = '';
    if ($('#accBook')) $('#accBook').value = '';
    syncAccountForm();
}

async function renderDayList(date) {
    try {
        const r = await getJSON('/account/list?date=' + date);
        const d = r.data || {};
        state.modal.records = d.list || [];
        state.modal.recordsStats = d.stats || {};
        renderDayListFromCache();
    } catch (e) {
        toast(e.message, true);
    }
}

/* 用已取到的当天记录重绘：只读态不显示改/删，只给「详情」；编辑态才可改可删 */
function renderDayListFromCache() {
    const box = $('#dayList');
    if (!box) return;
    const list = state.modal.records || [];
    const st = state.modal.recordsStats || {};
    const editing = state.modal.mode === 'edit';

    if ($('#accMeta')) {
        $('#accMeta').textContent = list.length
            ? ('当天 ' + list.length + ' 笔 · 收 ' + money(st.income) + ' · 支 ' + money(st.expense))
            : '当天还没有记录';
    }
    if (!list.length) {
        box.innerHTML = '<div class="empty" style="padding:10px 0">当天还没有记录</div>';
        return;
    }
    box.innerHTML = list.map((rec) => (
        '<div class="acc-row">'
        + '<span class="badge ' + rec.type + '">' + rec.type_text + '</span>'
        + '<span class="acc-cat">' + esc(rec.category) + '</span>'
        + (rec.book ? '<span class="acc-book">' + esc(rec.book) + '</span>' : '')
        + '<span class="acc-remark">' + esc(rec.remark || '') + '</span>'
        + '<span class="acc-amount ' + rec.type + '">' + (rec.type === 'income' ? '+' : '−') + money(rec.amount) + '</span>'
        + (editing
            ? '<button class="mini-btn" data-edit="' + rec.id + '">改</button>'
              + '<button class="icon-btn" data-delacc="' + rec.id + '" title="删除">✕</button>'
            : '<button class="mini-btn" data-detail="' + rec.id + '">详情</button>')
        + '</div>'
    )).join('');
}

/* ----------------- 打开某一天：默认只读，点「编辑」才可改并保存 ----------------- */
async function openDay(date, focus, forceEdit) {
    state.modal = emptyModal();
    state.modal.date = date;
    /* 正在看某本账时，新记的默认记到这本；看综合视图则默认自动归类 */
    state.modal.book = (state.accBook && state.accBook !== 'all') ? state.accBook : '';
    navOpenModal();

    let diary = { content: '', update_time: '' };
    let records = [];
    let stats = {};
    try {
        const [dr, ar] = await Promise.all([
            getJSON('/diary/' + date),
            getJSON('/account/list?date=' + date)
        ]);
        diary = (dr && dr.data) || diary;
        const d = (ar && ar.data) || {};
        records = d.list || [];
        stats = d.stats || {};
    } catch (e) {
        toast(e.message, true);
    }
    state.modal.diaryContent = diary.content || '';
    state.modal.diaryUpdate = diary.update_time || '';
    state.modal.records = records;
    state.modal.recordsStats = stats;

    const blank = !state.modal.diaryContent.trim() && !records.length;
    const mode = (blank || forceEdit || focus === 'edit') ? 'edit' : 'view';
    await loadAccCategories();
    renderDayModal(mode, focus);
}

/* 渲染当天弹窗：view=只读查看，edit=可编辑 */
function renderDayModal(mode, focus) {
    const date = state.modal.date;
    const editing = mode === 'edit';
    const hasDiary = (state.modal.diaryContent || '').trim().length > 0;
    const recs = state.modal.records || [];
    state.modal.mode = mode;

    showModal((editing ? '编辑' : '查看') + ' · ' + date + ' ' + weekdayOf(date)
        + ' · 农历' + lunarShortOf(date) + (lunarFestOf(date) ? '（' + lunarFestOf(date) + '）' : ''),
        editing
            ? '日记和账本同屏：改哪个存哪个，都改就都存。'
            : (hasDiary || recs.length ? '当前为只读，点右下角「编辑」才能修改' : '这天还没有内容'));

    $('#modalBody').innerHTML =
        '<div class="day-panel">'
        + '<section class="sec">'
        + '<div class="sec-head"><span class="sec-title">📖 日记</span>'
        + '<span class="sec-meta" id="diaryMeta"></span></div>'
        + '<textarea class="field' + (editing ? '' : ' ro') + '" id="diaryText"'
        + (editing ? '' : ' readonly') + ' placeholder="这天发生了什么？留空不会删除已有日记，删除请点「删除日记」。"></textarea>'
        + '<div class="sec-foot">'
        + '<button class="btn danger sm" id="btnDiaryDel" hidden>删除日记</button>'
        + '<span class="sec-tip" id="diaryTip"></span>'
        + '</div>'
        + '</section>'
        + '<section class="sec">'
        + '<div class="sec-head"><span class="sec-title">💰 账本</span>'
        + '<span class="sec-meta" id="accMeta"></span></div>'
        + '<div class="day-list" id="dayList"></div>'
        + '<div class="acc-form" id="accFormBox"' + (editing ? '' : ' hidden') + '>'
        + '<div class="list-title" id="formTitle">记一笔</div>'
        + '<div class="seg" id="seg">'
        + '<button type="button" data-kind="income">收入</button>'
        + '<button type="button" data-kind="expense">支出</button>'
        + '</div>'
        + '<div class="form-row">'
        + '<input class="inp" id="accAmount" type="number" step="0.01" min="0" inputmode="decimal" placeholder="金额，如 35.5">'
        + '</div>'
        + '<div class="form-row">'
        + '<input class="inp" id="accCategory" list="catList" placeholder="分类，如 餐饮 / 工资">'
        + '<input class="inp" id="accRemark" placeholder="备注（可选）">'
        + '</div>'
        + '<div class="form-row">'
        + '<select class="sel" id="accBook" title="记到哪本账">' + bookOptionsHTML(state.modal.book || '') + '</select>'
        + '</div>'
        + '<div class="form-row">'
        + '<input class="inp" id="accDate" type="date" title="记账日期：默认当天，可改成补记的日子">'
        + '</div>'
        + '<div class="chips" id="chips"></div>'
        + '<datalist id="catList"></datalist>'
        + '<div class="sec-foot">'
        + '<button class="btn secondary sm" id="btnAccReset" hidden>取消修改</button>'
        + '<span class="sec-tip">日期默认当天、可改；点「再记一笔」只存这一笔账、弹层不关，接着记下一笔</span>'
        + '</div>'
        + '</div>'
        + '</section>'
        + '</div>';

    $('#modalFoot').innerHTML = editing
        ? '<span class="spacer"></span>'
          + '<button class="btn secondary" id="btnDayClose">关闭</button>'
          + '<button class="btn" id="btnAccMore">再记一笔</button>'
          + '<button class="btn save-btn" id="btnDaySave">保存</button>'
        : '<span class="spacer"></span>'
          + '<button class="btn secondary" id="btnDayClose">关闭</button>'
          + '<button class="btn" id="btnDayEdit">编辑</button>';

    if ($('#diaryText')) $('#diaryText').value = state.modal.diaryContent || '';
    if ($('#diaryMeta')) {
        $('#diaryMeta').textContent = hasDiary
            ? ('已有日记' + (state.modal.diaryUpdate ? ' · ' + state.modal.diaryUpdate : ''))
            : '还没有日记';
    }
    if ($('#btnDiaryDel')) $('#btnDiaryDel').hidden = !(editing && hasDiary);
    if ($('#diaryTip')) {
        $('#diaryTip').textContent = editing ? '只写日记就只存日记；什么都不写不会删除已有内容' : '只读状态，不可修改';
    }

    syncAccountForm();
    if ($('#accDate')) $('#accDate').value = state.modal.accDate || date;

    $('#btnDayClose').onclick = navCloseModal;
    if ($('#btnDayEdit')) {
        $('#btnDayEdit').onclick = () => renderDayModal('edit', focus);
    }
    if ($('#btnDaySave')) $('#btnDaySave').onclick = () => saveDay(false);
    if ($('#btnAccMore')) $('#btnAccMore').onclick = () => saveDay(true);
    if ($('#btnDiaryDel')) $('#btnDiaryDel').onclick = deleteDiaryOnly;
    if ($('#btnAccReset')) $('#btnAccReset').onclick = resetAccountForm;

    $$('#seg button').forEach((b) => {
        b.onclick = () => {
            state.modal.kind = b.dataset.kind;
            syncAccountForm();
        };
    });

    if ($('#diaryText') && editing) {
        $('#diaryText').addEventListener('input', () => { state.modal.diaryChanged = true; });
    }

    renderDayListFromCache();

    if (editing) {
        setTimeout(() => {
            if (focus === 'account' && $('#accAmount')) $('#accAmount').focus();
            else if ($('#diaryText')) $('#diaryText').focus();
        }, 60);
    }
}

/* ----------------- 唯一的保存入口：写什么存什么 -----------------
   keepOpen=true 时是「再记一笔」：只存这一笔账，弹层不关，
   金额/备注清空、日期和类型/分类/账本留着，方便同一天连着记。 */
async function saveDay(keepOpen) {
    if (state.modal.busy) return;
    const date = state.modal.date;
    const text = ($('#diaryText') ? $('#diaryText').value : '');
    const f = readAccountForm();
    const recDate = ($('#accDate') && $('#accDate').value) ? $('#accDate').value : date;
    const hasDiary = text.trim().length > 0;
    const hasAcc = !!f.amountRaw;

    if (keepOpen && !hasAcc) {
        toast('先填这一笔的金额和分类，再点「再记一笔」', true);
        return;
    }
    if (!hasDiary && !hasAcc) {
        toast('日记和账本都还没写，没有可保存的内容', true);
        return;
    }
    if (hasAcc) {
        const amount = Number(f.amountRaw);
        if (!isFinite(amount) || amount <= 0) {
            toast('账本金额填写有误，请检查后再保存', true);
            return;
        }
        if (!f.category) {
            toast('账本请填分类，例如餐饮、工资', true);
            return;
        }
    }

    state.modal.busy = true;
    const parts = [];
    try {
        if (hasDiary && !keepOpen) {
            await postJSON('/diary', { diary_date: date, content: text });
            parts.push('日记已保存');
        }
        if (hasAcc) {
            const payload = {
                record_date: recDate,
                type: state.modal.kind,
                category: f.category,
                amount: Number(f.amountRaw),
                remark: f.remark,
                book: currentBookSel()
            };
            if (state.modal.editId) {
                await putJSON('/account/' + state.modal.editId, payload);
                parts.push('账目已更新');
            } else {
                const res = await postJSON('/account', payload);
                parts.push('记账已保存' + (res && res.book ? '（' + res.book + '）' : '') + (recDate === date ? '' : '到 ' + recDate));
            }
        }

        if (keepOpen && !state.modal.editId) {
            state.modal.accDate = recDate;
            if ($('#accAmount')) $('#accAmount').value = '';
            if ($('#accRemark')) $('#accRemark').value = '';
            if ($('#accDate')) $('#accDate').value = recDate;
            await renderDayList(date);
            await refreshAll();
            toast(parts.join('，') + '，接着记下一笔');
            if ($('#accAmount')) $('#accAmount').focus();
            // 这一类笔数变了：重排常用分类，保持「常用的在前」
            loadAccCategories(true).then(() => { if ($('#chips')) syncAccountForm(); }).catch(() => {});
            return;
        }

        navCloseModal();
        toast(parts.join('，'));
        await refreshAll();
    } catch (e) {
        toast(e.message, true);
    } finally {
        state.modal.busy = false;
    }
}

/* ----------------- 删除当天日记 ----------------- */
async function deleteDiaryOnly() {
    if (!window.confirm('确定删除 ' + state.modal.date + ' 这一天的日记？删除后不可恢复。')) return;
    try {
        await delJSON('/diary/' + state.modal.date);
        state.modal.diaryContent = '';
        state.modal.diaryUpdate = '';
        state.modal.diaryExisting = false;
        state.modal.diaryChanged = false;
        toast('日记已删除');
        if ($('#diaryText')) $('#diaryText').value = '';
        if ($('#diaryMeta')) $('#diaryMeta').textContent = '已删除，可重新写';
        if ($('#btnDiaryDel')) $('#btnDiaryDel').hidden = true;
        await refreshAll();
    } catch (e) {
        toast(e.message, true);
    }
}

/* ----------------- 保存一笔账（新增 / 修改） ----------------- */
async function submitAccount() {
    if (state.modal.busy) return false;
    const f = readAccountForm();
    if (!f.amountRaw) {
        toast('请先填金额', true);
        return false;
    }
    const amount = Number(f.amountRaw);
    if (!isFinite(amount) || amount <= 0) {
        toast('金额填写有误', true);
        return false;
    }
    if (!f.category) {
        toast('请填分类，例如餐饮、工资', true);
        return false;
    }

    const payload = {
        record_date: state.modal.date,
        type: state.modal.kind,
        category: f.category,
        amount: amount,
        remark: f.remark,
        book: currentBookSel()
    };

    state.modal.busy = true;
    try {
        if (state.modal.editId) {
            await putJSON('/account/' + state.modal.editId, payload);
            toast('已更新这一笔');
        } else {
            const res = await postJSON('/account', payload);
            toast('已记账 1 笔' + (res && res.book ? '（' + res.book + '）' : ''));
        }
        resetAccountForm();
        await renderDayList(state.modal.date);
        await refreshAll();
        return true;
    } catch (e) {
        toast(e.message, true);
        return false;
    } finally {
        state.modal.busy = false;
    }
}

/* ----------------- 修改 / 删除某笔账 ----------------- */
function startEditRecord(id) {
    const rec = (state.modal.records || []).find((r) => r.id === id);
    if (!rec) return;
    state.modal.kind = rec.type;
    state.modal.editId = rec.id;
    syncAccountForm();
    loadAccCategories().then(() => { if ($('#chips')) syncAccountForm(); });
    if ($('#accAmount')) $('#accAmount').value = rec.amount;
    if ($('#accCategory')) $('#accCategory').value = rec.category;
    if ($('#accRemark')) $('#accRemark').value = rec.remark || '';
    if ($('#accBook')) $('#accBook').value = rec.book || '';
    if ($('#accAmount')) $('#accAmount').focus();
}

async function deleteRecord(id) {
    if (!window.confirm('确定删除这笔记录？')) return;
    try {
        await delJSON('/account/' + id);
        if (state.modal.editId === id) resetAccountForm();
        toast('已删除');
        await renderDayList(state.modal.date);
        await refreshAll();
    } catch (e) {
        toast(e.message, true);
    }
}
/* ---------------------------- 视图切换 ---------------------------- */
const VIEWS = {
    diary: 'viewDiary',
    calendar: 'viewCalendar',
    account: 'viewAccount',
    mine: 'viewMine',
    mineAccount: 'viewMineAccount',
    mineAnniv: 'viewMineAnniv',
    mineBooks: 'viewMineBooks',
    mineHoliday: 'viewMineHoliday'
};

function showView(name) {
    Object.keys(VIEWS).forEach((k) => {
        const el = $('#' + VIEWS[k]);
        if (el) el.hidden = (k !== name);
    });
}

function setTab(tab, silent) {
    const prev = state.tab;
    state.tab = tab;
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));

    if (tab === 'diary') {
        showDiaryList();
    } else if (tab === 'account') {
        showView('account');
        /* 主页「本月账目」点进来时带着年月；普通切 Tab 就是全部账目 */
        const focus = state.accPending || null;
        state.accPending = null;
        if (focus) {
            state.accOpenYear = focus.year;
            state.accFilter = { year: focus.year, month: focus.month };
        } else {
            state.accFilter = { year: 0, month: 0 };
            state.accOpenYear = null;
        }
        state.accSeq += 1;      /* 丢掉上一轮在飞的明细请求 */
        state.accLoadBusy = false;
        const sc = accScrollBox();
        if (sc) sc.scrollTop = 0;
        loadAccountPage().then(() => {
            if (focus) {
                const panel = $('#accDetailPanel');
                if (panel) panel.scrollIntoView({ block: 'start' });
            }
        });
        if (state.accSearch.active) { applyAccSearchView(true); renderAccSearch(); }
    } else {
        showMineHome();
    }
    /* 一级页之间互切不再叠加历史，保证「返回」永远是回主页 */
    if (!silent && prev !== tab) navOpenPage(tab);
}

/* 主界面 = 日历页：不点亮任何底部 Tab，点日期即可录入 */
function goHome() {
    state.sub = 'home';
    state.tab = 'home';
    $$('.tab').forEach((b) => b.classList.remove('active'));
    showView('calendar');
    renderCalendar();
    renderAnnivHome();
    renderAccountPanel();
    renderCalSheet();
}

/* 日记列表页：由底部「日记」Tab 或日历页左上「返回列表」进入 */
function showDiaryList() {
    state.tab = 'diary';
    state.sub = 'list';
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'diary'));
    showView('diary');
    if (state.diarySearch.active) {
        /* 搜索中切回来：保持搜索结果，别被打回普通列表 */
        applyDiarySearchView(true);
        renderDiarySearch();
        return;
    }
    if (!state.diary.list.length) loadDiaryList(true);
    else renderDiaryList();
}

/* 把原来挤在「我的」首页的三个管理卡片搬到各自的二级页 */
function initMineSubPages() {
    const moves = [
        ['accountCard', 'mineAccountBody'],
        ['inviteCard', 'mineAccountBody'],
        ['annivCard', 'mineAnnivBody'],
        ['bookCard', 'mineBooksBody'],
        ['holidayCard', 'mineHolidayBody']
    ];
    moves.forEach(([cardId, bodyId]) => {
        const card = $('#' + cardId);
        const body = $('#' + bodyId);
        if (card && body) body.appendChild(card);
    });
}

/* 进「我的」的二级页：主页卡片、账本页「新账本」都走这一条 */
function openMineSubPage(kind, name) {
    const cur = navKind();
    if (cur.indexOf('mine-') === 0) navReplace(kind);
    else navPush(kind);
    showMineSub(name);
}

function showMineSub(name) {
    const map = { account: 'mineAccount', anniv: 'mineAnniv', books: 'mineBooks', holiday: 'mineHoliday' };
    const view = map[name];
    if (!view) return;
    state.tab = 'mine';
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'mine'));
    showView(view);
    if (name === 'account') loadMeta();
    if (name === 'anniv') loadAnniv();
    if (name === 'books') loadBooks();
    if (name === 'holiday') { renderHolidayStatus(); loadHolidaySync(false); }
}

function showMineHome() {
    state.tab = 'mine';
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'mine'));
    showView('mine');
    loadMeta();
    loadBooks();
    loadAnniv();
}

/* ------------------ 手机返回键导航（1.6.6 → 1.11.0 重做） ------------------
   层级：base（本文档最底层）← home（主页守卫）← 日记/账本/我的 ← 详情弹窗

   为什么重做：WebView 里「退出应用」只能由容器在历史已经到底时触发；
   页面里 history.go(-N) 永远只在本文档自己的历史里打转，跨不出去。
   所以旧版「连按两下 → go(-N)」只会提示「正在退出…」然后什么都不发生。

   现在：主页只保留一层守卫。
   - 按返回落到 base：提示「再按一次返回键即可退出软件」
   - 2.5 秒内再按：历史已到底，容器自己结束 WebView（这才是真退出）
   - 超过 2.5 秒没按：自动补回一层守卫，避免久放之后按一下就直接退出
*/
let navCurKind = 'base';

let navSeq = 0;
let navStack = [];
let navCurIdx = 0;
let navInited = false;

/* 两次返回之间的间隔上限 2.5 秒 */
const NAV_EXIT_GAP = 2500;
let navRearmTimer = 0;

function navKind() {
    const s = history.state;
    return (s && s.dbk) ? s.dbk : 'base';
}

/* 在最底层之上补一层「主页守卫」：主页按第一下只提示，不会直接退出 */
function navArmHome() {
    if (navRearmTimer) { clearTimeout(navRearmTimer); navRearmTimer = 0; }
    if (navKind() !== 'base') return;
    navPushRaw('home');
}

function navPushRaw(kind) {
    navCurKind = kind;
    navSeq += 1;
    const gid = navSeq;
    navStack = navStack.slice(0, navCurIdx + 1).concat([{ gid: gid, kind: kind }]);
    navCurIdx = navStack.length - 1;
    try { history.pushState({ dbk: kind, gid: gid }, '', '#' + kind); } catch (e) { /* 容器禁用 history 时降级为原地切换 */ }
}

function navPush(kind) {
    if (navRearmTimer) { clearTimeout(navRearmTimer); navRearmTimer = 0; }
    if (kind !== 'home') navArmHome();   /* 从最底层直接进一级页时，先补守卫 */
    navPushRaw(kind);
}

function navReplace(kind) {
    if (navCurIdx <= 0) { navPush(kind); return; }   /* 在最底层时不能 replace，否则会把 base 顶掉 */
    if (navRearmTimer) { clearTimeout(navRearmTimer); navRearmTimer = 0; }
    navCurKind = kind;
    navSeq += 1;
    const gid = navSeq;
    navStack = navStack.slice(0, navCurIdx).concat([{ gid: gid, kind: kind }]);
    navCurIdx = navStack.length - 1;
    try { history.replaceState({ dbk: kind, gid: gid }, '', '#' + kind); } catch (e) { /* ignore */ }
}

/* 进一级页：已在某个一级页时用 replace，避免层层叠加 */
function navOpenPage(kind) {
    const cur = navKind();
    if (cur === 'diary' || cur === 'account' || cur === 'mine' || cur.indexOf('mine-') === 0) { navReplace(kind); return; }
    navPush(kind);
}

/* 打开详情弹窗时记一层历史（弹窗内部切换视图不再重复记） */
function navOpenModal() {
    if ($('#mask').hidden) navPush('modal');
}

/* 主动“返回上一级” */
function navBack() {
    const k = navKind();
    if (k === 'base' || k === 'home') { toast('已在主页，再按一次返回键即可退出'); return; }
    try { history.back(); } catch (e) { navApply('base'); }
}

/* 关弹窗统一走历史回退，使「点关闭」和「按返回」走同一条路径 */
function navCloseModal() {
    if (navKind() === 'modal') {
        try { history.back(); return; } catch (e) { /* 降级：直接关 */ }
    }
    if (!$('#mask').hidden) closeModal();
}

function navApply(kind) {
    if (kind === 'modal') return;
    if (!$('#mask').hidden) closeModal();
    if (kind === 'diary') {
        showDiaryList();
    } else if (kind === 'account') {
        if (state.tab !== 'account') setTab('account', true);
    } else if (kind === 'mine') {
        showMineHome();
    } else if (kind.indexOf('mine-') === 0) {
        showMineSub(kind.slice(5));
    } else {
        goHome();
    }
}

/* 启动时铺底：base（本层）+ 一层主页守卫。必须尽早执行，
   否则刚打开就按返回会因为没有历史而被容器直接退出（1.10.0 的真机现象）。 */
function navInit() {
    if (navInited) return;
    navInited = true;
    navSeq = 0;
    navStack = [{ gid: 0, kind: 'base' }];
    navCurIdx = 0;
    navCurKind = 'base';
    try { history.replaceState({ dbk: 'base', gid: 0 }, '', '#home'); } catch (e) { /* ignore */ }
    navArmHome();
}

window.addEventListener('popstate', (ev) => {
    const st = ev.state || {};
    const kind = st.dbk || 'base';

    /* 对齐我们自己的层清单：这次落在第几层，就把上面几层丢掉 */
    if (typeof st.gid === 'number') {
        for (let i = 0; i < navStack.length; i++) {
            if (navStack[i].gid === st.gid) { navCurIdx = i; navStack = navStack.slice(0, i + 1); break; }
        }
    } else if (navCurIdx > 0) {
        navCurIdx -= 1;
        navStack = navStack.slice(0, navCurIdx + 1);
    }

    navCurKind = kind;
    navApply(kind);

    if (kind !== 'base') return;

    /* 落到最底层：这一下只提示。历史已经到底，下一次返回键交给容器 →
       容器结束 WebView ＝ 真正退出应用。 */
    toast('再按一次返回键即可退出软件');
    if (navRearmTimer) { clearTimeout(navRearmTimer); }
    navRearmTimer = setTimeout(function () {
        navRearmTimer = 0;
        /* 超过 2.5 秒没再按：补回守卫，避免久放之后按一下就直接退出 */
        if (navKind() === 'base') navPushRaw('home');
    }, NAV_EXIT_GAP);
});

/* ----------------- 账本页对外入口（1.20.0） ----------------- */
/* 记完/删完/导入完回来：汇总、账本条笔数、当前明细一起刷新 */
async function reloadAcc() {
    if (state.tab !== 'account') return;
    await loadAccountPage();
    await loadBooks();
}

/* 主页「本月账目」卡：直接落到对应月份的账目统计 */
function openAccountAtMonth(year, month) {
    state.accPending = { year: Number(year) || state.year, month: Number(month) || (state.month + 1) };
    setTab('account');
}

async function shiftMonth(delta) {
    state.month += delta;
    if (state.month < 0) { state.month = 11; state.year -= 1; }
    if (state.month > 11) { state.month = 0; state.year += 1; }
    state.calDiaries = [];          /* 先清空，免得换月瞬间在格子里显示上个月的正文 */
    renderCalendar();
    if (state.tab === 'diary' && state.sub === 'list') renderDiaryFilters();
    try { await Promise.all([loadMonth(), loadDiaryMonth()]); } catch (e) { toast(e.message, true); }
}

/* 左右滑动：左滑 onLeft，右滑 onRight（触摸 + 鼠标拖拽都支持）
   opts.block：命中这些容器内的按下不参与判定（横滑列表、明细、按月合计等），
   避免在这些地方左右滑的时候顺手把年份切掉 */
function bindSwipe(el, onLeft, onRight, opts) {
    if (!el) return;
    const blockSel = (opts && opts.block) || '';
    let sx = 0, sy = 0, tracking = false, mx = null;

    el.addEventListener('touchstart', (ev) => {
        if (ev.touches.length !== 1) return;
        if (blockSel && ev.target.closest(blockSel)) { tracking = false; return; }
        sx = ev.touches[0].clientX;
        sy = ev.touches[0].clientY;
        tracking = true;
    }, { passive: true });

    el.addEventListener('touchmove', (ev) => {
        if (!tracking || ev.touches.length !== 1) return;
        const dy = Math.abs(ev.touches[0].clientY - sy);
        const dx = Math.abs(ev.touches[0].clientX - sx);
        if (dx > 12 && dx > dy * 1.4) {
            /* 横向为主时阻止页面上下滚动误触 */
            if (ev.cancelable) ev.preventDefault();
        }
    }, { passive: false });

    el.addEventListener('touchend', (ev) => {
        if (!tracking) return;
        tracking = false;
        const t = ev.changedTouches[0];
        const dx = t.clientX - sx;
        const dy = t.clientY - sy;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        if (dx < 0) onLeft(); else onRight();
    }, { passive: true });

    el.addEventListener('mousedown', (ev) => {
        if (ev.target.closest('input,select,textarea,button,a')) return;
        mx = ev.clientX;
    });
    el.addEventListener('mouseup', (ev) => {
        if (mx === null) return;
        const dx = ev.clientX - mx;
        mx = null;
        if (Math.abs(dx) < 90) return;
        if (dx < 0) onLeft(); else onRight();
    });
}

/* ---------------------------- 事件绑定 ---------------------------- */
/* ===================== 日记导入 / 导出 ===================== */
const PDF_PT_W = 595.28;
const PDF_PT_H = 841.89;
const PDF_DPI = 132;

function base64ToBytes(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
}

function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

function wrapLine(ctx, text, maxWidth) {
    const out = [];
    let cur = '';
    Array.from(String(text || '')).forEach((ch) => {
        const test = cur + ch;
        if (ctx.measureText(test).width > maxWidth && cur) {
            out.push(cur);
            cur = ch;
        } else {
            cur = test;
        }
    });
    out.push(cur);
    return out;
}

/* 把日记排成 A4 页面，每页渲染成 JPEG，再拼成 PDF（图片版，中文字体用系统字体，绝不会乱码） */
async function buildDiaryPdf(entries, subText, onProgress) {
    const scale = PDF_DPI / 72;
    const W = Math.round(PDF_PT_W * scale);
    const H = Math.round(PDF_PT_H * scale);
    const M = Math.round(58 * scale);
    const FS = Math.round(11.2 * scale);
    const LH = Math.round(17.2 * scale);
    const TFS = Math.round(13.5 * scale);
    const maxW = W - M * 2;
    const FONT = '"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif';
    const images = [];
    const meta = '日记账本 · ' + subText;
    let cv = null, ctx = null, y = 0, pageNo = 0;

    const finishPage = () => {
        ctx.font = '500 ' + Math.round(9 * scale) + 'px ' + FONT;
        ctx.fillStyle = '#9aa3af';
        ctx.fillText('第 ' + pageNo + ' 页 · ' + meta, M, H - M + Math.round(4 * scale));
        images.push({
            bytes: base64ToBytes(cv.toDataURL('image/jpeg', 0.85).split(',')[1]),
            w: W, h: H
        });
        cv = null;
        ctx = null;
    };

    const newPage = () => {
        if (cv) finishPage();
        cv = document.createElement('canvas');
        cv.width = W;
        cv.height = H;
        ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
        ctx.textBaseline = 'top';
        pageNo += 1;
        y = M;
        if (onProgress) onProgress(images.length + 1, '');
    };

    const drawWrapped = (text, font, color, lineH) => {
        ctx.font = font;
        ctx.fillStyle = color;
        String(text || '').split('\n').forEach((para) => {
            wrapLine(ctx, para, maxW).forEach((ln) => {
                if (y + lineH > H - M - Math.round(12 * scale)) {
                    newPage();
                    ctx.font = font;
                    ctx.fillStyle = color;
                }
                ctx.fillText(ln, M, y);
                y += lineH;
            });
        });
    };

    newPage();
    ctx.font = '700 ' + Math.round(18 * scale) + 'px ' + FONT;
    ctx.fillStyle = '#111827';
    ctx.fillText('我的日记', M, y);
    y += Math.round(26 * scale);
    ctx.font = '500 ' + Math.round(9.5 * scale) + 'px ' + FONT;
    ctx.fillStyle = '#6b7280';
    ctx.fillText(meta, M, y);
    y += Math.round(11 * scale);
    ctx.strokeStyle = '#e5e7eb';
    ctx.beginPath();
    ctx.moveTo(M, y);
    ctx.lineTo(W - M, y);
    ctx.stroke();
    y += Math.round(18 * scale);

    for (let i = 0; i < entries.length; i++) {
        const it = entries[i];
        if (y + Math.round(52 * scale) > H - M) newPage();
        ctx.font = '700 ' + TFS + 'px ' + FONT;
        ctx.fillStyle = '#111827';
        ctx.fillText(it.diary_date + '  ' + weekdayOf(it.diary_date), M, y);
        y += Math.round(21 * scale);
        drawWrapped(it.content, '500 ' + FS + 'px ' + FONT, '#374151', LH);
        y += Math.round(12 * scale);
        if (y < H - M - Math.round(18 * scale)) {
            ctx.strokeStyle = '#f1f3f5';
            ctx.beginPath();
            ctx.moveTo(M, y);
            ctx.lineTo(W - M, y);
            ctx.stroke();
            y += Math.round(14 * scale);
        }
    }
    if (cv) finishPage();
    if (!images.length) throw new Error('没有内容可导出');
    return assemblePdf(images, PDF_PT_W, PDF_PT_H);
}

/* 极简 PDF 组装：每页一张整页 JPEG（DCTDecode），不需要嵌入字体 */
function assemblePdf(pages, ptW, ptH) {
    const enc = (s) => new Uint8Array(new TextEncoder().encode(s));
    const out = [];
    const offsets = {};
    let pos = 0;
    const writeBytes = (u8) => { out.push(u8); pos += u8.length; };
    const writeText = (s) => writeBytes(enc(s));

    writeText('%PDF-1.4\n');
    const total = 2 + pages.length * 3;

    const beginObj = (n) => { offsets[n] = pos; writeText(n + ' 0 obj\n'); };
    const endObj = () => writeText('endobj\n');

    beginObj(1);
    writeText('<< /Type /Catalog /Pages 2 0 R >>\n');
    endObj();

    beginObj(2);
    writeText('<< /Type /Pages /Count ' + pages.length + ' /Kids ['
        + pages.map((_, i) => (3 + 3 * i) + ' 0 R').join(' ') + '] >>\n');
    endObj();

    pages.forEach((pg, i) => {
        const pn = 3 + 3 * i, cn = 4 + 3 * i, im = 5 + 3 * i;
        beginObj(pn);
        writeText('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + ptW + ' ' + ptH
            + '] /Resources << /XObject << /Im0 ' + im + ' 0 R >> >> /Contents ' + cn + ' 0 R >>\n');
        endObj();

        const content = 'q\n' + ptW + ' 0 0 ' + ptH + ' 0 0 cm\n/Im0 Do\nQ\n';
        beginObj(cn);
        writeText('<< /Length ' + content.length + ' >>\nstream\n');
        writeText(content);
        writeText('endstream\n');
        endObj();

        beginObj(im);
        writeText('<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h
            + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '
            + pg.bytes.length + ' >>\nstream\n');
        writeBytes(pg.bytes);
        writeText('\nendstream\n');
        endObj();
    });

    const xrefPos = pos;
    let xref = 'xref\n0 ' + (total + 1) + '\n0000000000 65535 f \n';
    for (let n = 1; n <= total; n++) {
        xref += String(offsets[n] || 0).padStart(10, '0') + ' 00000 n \n';
    }
    writeText(xref);
    writeText('trailer\n<< /Size ' + (total + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n');

    return new Blob(out, { type: 'application/pdf' });
}

/* 导出弹窗 */
function openExportModal() {
    state.modal = emptyModal();
    navOpenModal();
    const years = (state.diaryYears || []).slice().sort((a, b) => a - b);
    const firstDay = years.length ? years[0] + '-01-01' : state.today;
    showModal('导出日记', 'TXT 能再次导入；PDF 按 A4 排版，适合存档和打印');
    $('#modalBody').innerHTML =
        '<div class="seg" id="expSeg">'
        + '<button type="button" data-fmt="txt" class="on">TXT</button>'
        + '<button type="button" data-fmt="pdf">PDF</button>'
        + '</div>'
        + '<div class="exp-field"><span class="exp-label">日期范围</span>'
        + '<select class="sel" id="expRange">'
        + '<option value="all">全部日期</option>'
        + '<option value="custom">自定义开始和结束日期</option>'
        + '</select></div>'
        + '<div class="exp-custom" id="expCustom" hidden>'
        + '<input class="inp" type="date" id="expStart" title="开始日期">'
        + '<span class="exp-tilde">至</span>'
        + '<input class="inp" type="date" id="expEnd" title="结束日期">'
        + '</div>'
        + '<div class="exp-field"><span class="exp-label">排序</span>'
        + '<select class="sel" id="expOrder">'
        + '<option value="desc">新日记在前（默认）</option>'
        + '<option value="asc">旧日记在前</option>'
        + '</select></div>'
        + '<div class="sec-tip" id="expTip">TXT：UTF-8 纯文本，日期 + 星期 + 正文，能重新导入。</div>'
        + '<div class="exp-prog" id="expProg"></div>';
    $('#modalFoot').innerHTML =
        '<span class="spacer"></span>'
        + '<button class="btn secondary" id="btnExpClose">关闭</button>'
        + '<button class="btn" id="btnExpGo">导出</button>';

    state.modal.exportFmt = 'txt';
    state.modal.exportRange = 'all';
    state.modal.exportOrder = 'desc';

    $$('#expSeg button').forEach((b) => {
        b.onclick = () => {
            state.modal.exportFmt = b.dataset.fmt;
            $$('#expSeg button').forEach((x) => { x.className = (x === b) ? 'on' : ''; });
            $('#expTip').textContent = b.dataset.fmt === 'pdf'
                ? 'PDF：A4 图文版，字迹清晰，适合存档/打印（图片版，文字不可复制）。'
                : 'TXT：UTF-8 纯文本，日期 + 星期 + 正文，能重新导入。';
        };
    });

    $('#expRange').onchange = () => {
        state.modal.exportRange = $('#expRange').value;
        const custom = state.modal.exportRange === 'custom';
        $('#expCustom').hidden = !custom;
        if (custom) {
            if (!$('#expStart').value) $('#expStart').value = firstDay;
            if (!$('#expEnd').value) $('#expEnd').value = state.today;
        }
    };
    $('#expOrder').onchange = () => { state.modal.exportOrder = $('#expOrder').value; };
    $('#btnExpClose').onclick = navCloseModal;
    $('#btnExpGo').onclick = runExport;
}

function exportQuery() {
    let qs = '&order=' + (state.modal.exportOrder || 'desc');
    if (state.modal.exportRange === 'custom') {
        const start = ($('#expStart').value || '').trim();
        const end = ($('#expEnd').value || '').trim();
        if (!start || !end) throw new Error('请把开始日期和结束日期都选上');
        if (start > end) throw new Error('开始日期不能晚于结束日期');
        qs += '&start=' + start + '&end=' + end;
    }
    return qs;
}

function exportRangeText() {
    if (state.modal.exportRange !== 'custom') return '全部日期';
    return ($('#expStart').value || '') + ' ~ ' + ($('#expEnd').value || '');
}

async function runExport() {
    const fmt = state.modal.exportFmt || 'txt';
    let qs;
    try {
        qs = exportQuery();
    } catch (e) {
        toast(e.message, true);
        return;
    }
    const rangeText = exportRangeText();
    const orderText = (state.modal.exportOrder === 'asc') ? '旧日记在前' : '新日记在前';

    if (fmt === 'txt') {
        const btn0 = $('#btnExpGo');
        const prog0 = $('#expProg');
        if (btn0) btn0.disabled = true;
        try {
            if (prog0) prog0.textContent = '正在生成 TXT…';
            const blob = await apiBlob('/export/diary?format=txt' + qs);
            const stamp = state.today || new Date().toISOString().slice(0, 10);
            downloadBlob(blob, '日记账本-' + stamp + '.txt');
            toast('TXT 已开始下载（' + rangeText + '·' + orderText + '）');
        } catch (e) {
            toast(e.message, true);
        } finally {
            if (btn0) btn0.disabled = false;
            if (prog0) prog0.textContent = '';
        }
        return;
    }

    const prog = $('#expProg');
    const btn = $('#btnExpGo');
    if (btn) btn.disabled = true;
    try {
        if (prog) prog.textContent = '正在读取日记…';
        const r = await getJSON('/export/diary?format=json' + qs);
        const list = r.list || [];
        if (!list.length) {
            toast('这个范围没有日记', true);
            if (prog) prog.textContent = '';
            return;
        }
        const sub = '共 ' + list.length + ' 篇 · ' + rangeText + ' · ' + orderText + ' · 导出于 ' + state.today;
        if (prog) prog.textContent = '正在排版 ' + list.length + ' 篇…';
        await new Promise((res) => setTimeout(res, 40));
        const blob = await buildDiaryPdf(list, sub, (cur) => {
            if (prog) prog.textContent = '正在生成第 ' + cur + ' 页…';
        });
        const stamp = state.today || new Date().toISOString().slice(0, 10);
        downloadBlob(blob, '日记账本-' + (state.modal.exportRange === 'custom'
            ? ($('#expStart').value + '_' + $('#expEnd').value) : '全部') + '-' + stamp + '.pdf');
        if (prog) prog.textContent = '已生成 PDF（' + list.length + ' 篇，' + Math.round(blob.size / 1024) + ' KB）';
        toast('PDF 已开始下载');
    } catch (e) {
        toast(e.message, true);
        if (prog) prog.textContent = '';
    } finally {
        if (btn) btn.disabled = false;
    }
}

/* 导入弹窗 */
function openImportModal() {
    navOpenModal();
    state.modal = emptyModal();
    showModal('导入日记', '读取 TXT 文件，按「一行日期 + 正文」拆分成多篇');
    $('#modalBody').innerHTML =
        '<div class="tips">每篇日记以一行日期开头，下面到下一个日期之前都算这天内容。支持这些写法：<br>'
        + '2026-11-29　　2026/11/29　　2026.11.29　　2026年11月29日　　2026-11-29 星期日<br>'
        + '顶部有导出说明（「日记账本 · 日记导出」）会自动忽略。</div>'
        + '<div class="form-row"><input class="inp file-inp" id="impFile" type="file" accept=".txt,text/plain"></div>'
        + '<div class="form-row"><select class="sel" id="impMode">'
        + '<option value="skip">跳过库里已有的日期（推荐）</option>'
        + '<option value="overwrite">覆盖同一天的日记</option></select></div>'
        + '<div class="imp-result" id="impResult"></div>';
    $('#modalFoot').innerHTML =
        '<span class="spacer"></span>'
        + '<button class="btn secondary" id="btnImpClose">关闭</button>'
        + '<button class="btn" id="btnImpGo">开始导入</button>';
    $('#btnImpClose').onclick = navCloseModal;
    $('#btnImpGo').onclick = runImport;
}

function decodeTextBuf(buf) {
    let text = new TextDecoder('utf-8').decode(buf);
    const bad = (text.match(/\uFFFD/g) || []).length;
    if (bad > 3) {
        try {
            const gbk = new TextDecoder('gb18030').decode(buf);
            if ((gbk.match(/\uFFFD/g) || []).length < bad) text = gbk;
        } catch (e) { /* 浏览器不支持 GB18030 */ }
    }
    return text;
}

async function runImport() {
    const file = ($('#impFile') && $('#impFile').files && $('#impFile').files[0]) || null;
    const res = $('#impResult');
    if (!file) {
        toast('请先选择一个 TXT 文件', true);
        return;
    }
    const mode = ($('#impMode') ? $('#impMode').value : 'skip') || 'skip';
    const btn = $('#btnImpGo');
    if (btn) { btn.disabled = true; btn.textContent = '导入中…'; }
    if (res) res.textContent = '正在读取文件…';
    try {
        const buf = await new Promise((ok, fail) => {
            const fr = new FileReader();
            fr.onload = () => ok(new Uint8Array(fr.result));
            fr.onerror = () => fail(new Error('读取文件失败'));
            fr.readAsArrayBuffer(file);
        });
        const text = decodeTextBuf(buf);
        const r = await postJSON('/diary/import', { text: text, mode: mode });
        const msg = '识别 ' + (r.total || 0) + ' 天：新增 ' + (r.created || 0)
            + ' 篇，覆盖 ' + (r.updated || 0) + ' 篇，跳过 ' + (r.skipped || 0)
            + ' 篇' + (r.empty ? '，空内容 ' + r.empty + ' 天' : '');
        if (res) res.textContent = msg + (r.bad_count ? '；另有 ' + r.bad_count + ' 行无法识别（已忽略）' : '');
        toast(msg);
        await refreshAll();
        if (state.tab === 'diary') await loadDiaryList(true);
    } catch (e) {
        toast(e.message, true);
        if (res) res.textContent = e.message || '导入失败';
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '开始导入'; }
    }
}

/* ===================== 账本导入（CSV / Excel / 截图转出的表格） ===================== */
function bytesToBase64(bytes) {
    let out = '';
    const step = 8192;
    for (let i = 0; i < bytes.length; i += step) {
        out += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(out);
}

function openAccImportModal() {
    navOpenModal();
    state.modal = emptyModal();
    state.modal.accRecords = [];
    state.modal.accStats = null;
    showModal('导入账本', '选 CSV / Excel 文件，先看预览再确认导入');
    $('#modalBody').innerHTML =
        '<div class="tips">认可的列名：<b>日期</b>、收支类型（收入/支出）、分类（或一级分类+二级分类）、<b>金额</b>、备注、商家。'
        + '列名顺序随意，金额带 ￥、千分位、正负号都能认，转账那种不计收支的行自动跳过。<br>'
        + '随手记 APP 里导不出文件时，把流水截图给我，我转成 CSV/XLSX 再从这里导入。</div>'
        + '<div class="form-row"><label class="lb">导入到账本</label>'
        + '<select class="sel" id="accImpBook" style="width:100%">' + bookOptionsHTML('') + '</select></div>'
        + '<div class="sec-tip" id="accImpBookTip">选「自动归类」时，按每笔的分类和备注关键词分账；'
        + '选了具体账本，整份文件都进这一本。</div>'
        + '<div class="form-row"><input class="inp file-inp" id="accFile" type="file" accept=".csv,.txt,.xlsx,.xlsm"></div>'
        + '<div class="form-row chk-row"><label class="chk"><input type="checkbox" id="accDedupe" checked> 跳过库里已存在的重复记录（日期+类型+分类+金额+备注都相同）</label></div>'
        + '<div class="imp-result" id="accResult">选好文件会自动解析，先核对上面的笔数再点「确认导入」。</div>';
    $('#modalFoot').innerHTML =
        '<span class="spacer"></span>'
        + '<button class="btn secondary" id="btnAccImpClose">关闭</button>'
        + '<button class="btn" id="btnAccImpGo" disabled>确认导入</button>';
    $('#btnAccImpClose').onclick = navCloseModal;
    $('#btnAccImpGo').onclick = runAccImport;
    if ($('#accFile')) $('#accFile').onchange = () => parseAccFile();
    /* 换目标账本：已解析过的，重新解析一遍让每笔的 book 跟着改 */
    if ($('#accImpBook')) {
        $('#accImpBook').onchange = () => {
            if ((state.modal.accRecords || []).length) parseAccFile();
        };
    }
}

async function parseAccFile() {
    const file = ($('#accFile') && $('#accFile').files && $('#accFile').files[0]) || null;
    const res = $('#accResult');
    const btn = $('#btnAccImpGo');
    if (!file) return;
    if (btn) { btn.disabled = true; btn.textContent = '确认导入'; }
    if (res) res.textContent = '正在解析《' + file.name + '》…';
    try {
        const buf = await new Promise((ok, fail) => {
            const fr = new FileReader();
            fr.onload = () => ok(new Uint8Array(fr.result));
            fr.onerror = () => fail(new Error('读取文件失败'));
            fr.readAsArrayBuffer(file);
        });
        const r = await postJSON('/account/parse', {
            name: file.name,
            content: bytesToBase64(buf),
            book: ($('#accImpBook') && $('#accImpBook').value) || ''
        });
        state.modal.accRecords = r.records || [];
        state.modal.accStats = r.stats || {};
        renderAccPreview(r, file.name);
    } catch (e) {
        state.modal.accRecords = [];
        if (btn) { btn.disabled = true; btn.textContent = '确认导入'; }
        if (res) res.textContent = e.message || '解析失败';
        toast(e.message || '解析失败', true);
    }
}

function renderAccPreview(r, fileName) {
    const st = r.stats || {};
    const recs = r.records || [];
    const res = $('#accResult');
    const btn = $('#btnAccImpGo');
    const info = [];
    const selBook = ($('#accImpBook') && $('#accImpBook').value) || '';
    info.push('导入到 <b>' + (selBook ? esc(selBook) : '自动归类') + '</b>');
    info.push('《' + fileName + '》识别到 <b>' + (st.total || 0) + '</b> 笔：'
        + '收入 ' + (st.income || 0) + ' 笔 ¥' + money(st.income_sum)
        + '，支出 ' + (st.expense || 0) + ' 笔 ¥' + money(st.expense_sum));
    if (st.transfer_skipped) info.push('转账、不计收支的行已跳过 ' + st.transfer_skipped + ' 条');
    if (st.bad_date) info.push('日期认不出 ' + st.bad_date + ' 行');
    if (st.bad_amount) info.push('金额认不出 ' + st.bad_amount + ' 行');
    if (st.zero_amount) info.push('金额为 0 的 ' + st.zero_amount + ' 行已忽略');
    if (r.mapping_text) info.push('列对应：' + esc(r.mapping_text));
    const rows = recs.slice(0, 6).map((x) => (
        '<div class="acc-prev-row"><span class="badge ' + x.type + '">' + x.type_text + '</span>'
        + '<span class="acc-cat">' + esc(x.category) + '</span>'
        + '<span class="acc-remark">' + esc(x.remark || '') + '</span>'
        + '<span class="acc-amount ' + x.type + '">' + (x.type === 'income' ? '+' : '−') + money(x.amount) + '</span>'
        + '<span class="acc-d">' + x.record_date.slice(5) + '</span></div>'
    )).join('');
    const skipList = (r.skipped || []).slice(0, 3)
        .map((s) => '<li>第 ' + s.line + ' 行：' + esc(s.reason) + '</li>').join('');
    if (res) {
        res.innerHTML = '<div>' + info.join('；') + '</div>'
            + (rows ? '<div class="list-title">前 ' + Math.min(6, recs.length) + ' 笔预览</div><div class="acc-prev">' + rows + '</div>' : '')
            + (skipList ? '<div class="list-title">没读进去的行</div><ul class="imp-skip">' + skipList + '</ul>' : '');
    }
    if (btn) {
        btn.disabled = !recs.length;
        btn.textContent = recs.length ? ('确认导入 ' + recs.length + ' 笔') : '没有可导入的记录';
    }
}

async function runAccImport() {
    const recs = state.modal.accRecords || [];
    const res = $('#accResult');
    const btn = $('#btnAccImpGo');
    if (!recs.length) return toast('先选文件解析', true);
    const dedupe = $('#accDedupe') ? $('#accDedupe').checked : true;
    if (btn) { btn.disabled = true; btn.textContent = '导入中…'; }
    try {
        const r = await postJSON('/account/import', { records: recs, dedupe: dedupe });
        const msg = '导入完成：新增 ' + (r.added || 0) + ' 笔'
            + (r.duplicate ? '，跳过重复 ' + r.duplicate + ' 笔' : '')
            + (r.invalid ? '，无效 ' + r.invalid + ' 笔' : '');
        toast(msg);
        if (res) res.textContent = msg;
        state.modal.accRecords = [];
        await refreshAll();
        if (state.tab === 'account') {
            await reloadAcc();
            await loadAccDetail();
        }
    } catch (e) {
        toast(e.message || '导入失败', true);
        if (res) res.textContent = e.message || '导入失败';
    } finally {
        if (btn) { btn.disabled = !recs.length; btn.textContent = recs.length ? ('确认导入 ' + recs.length + ' 笔') : '确认导入'; }
    }
}

function bindEvents() {
    const openMineSub = (kind, name) => openMineSubPage(kind, name);
    if ($('#entryMineAccount')) $('#entryMineAccount').onclick = () => openMineSub('mine-account', 'account');
    if ($('#entryMineAnniv')) $('#entryMineAnniv').onclick = () => openMineSub('mine-anniv', 'anniv');
    if ($('#entryMineBooks')) $('#entryMineBooks').onclick = () => openMineSub('mine-books', 'books');
    if ($('#entryMineHoliday')) $('#entryMineHoliday').onclick = () => openMineSub('mine-holiday', 'holiday');
    if ($('#btnMineAccountBack')) $('#btnMineAccountBack').onclick = () => navBack();
    if ($('#btnMineAnnivBack')) $('#btnMineAnnivBack').onclick = () => navBack();
    if ($('#btnMineBooksBack')) $('#btnMineBooksBack').onclick = () => navBack();
    if ($('#btnMineHolidayBack')) $('#btnMineHolidayBack').onclick = () => navBack();
    if ($('#gateLogin')) $('#gateLogin').onclick = doLogin;
    if ($('#gateRegister')) $('#gateRegister').onclick = () => setGateMode(gateMode === 'register' ? 'login' : 'register');
    if ($('#gateUsername')) {
        $('#gateUsername').addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') {
                ev.preventDefault();
                if ($('#gatePassword')) $('#gatePassword').focus();
            }
        });
    }
    if ($('#gatePassword')) {
        $('#gatePassword').addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') {
                ev.preventDefault();
                doLogin();
            }
        });
    }

    if ($('#btnDiaryImport')) $('#btnDiaryImport').onclick = openImportModal;
    if ($('#btnDiaryExport')) $('#btnDiaryExport').onclick = openExportModal;
    if ($('#btnAccImport')) $('#btnAccImport').onclick = openAccImportModal;

    $$('.tab').forEach((b) => {
        b.onclick = () => setTab(b.dataset.tab);
    });

    // 日记列表：按年份 / 月份筛选
    if ($('#diyYear')) {
        $('#diyYear').onchange = () => {
            state.diaryFilter.year = Number($('#diyYear').value) || 0;
            if (!state.diaryFilter.year) state.diaryFilter.month = 0;
            renderDiaryFilters();
            loadDiaryList(true);
        };
    }
    if ($('#diyMonth')) {
        $('#diyMonth').onchange = () => {
            state.diaryFilter.month = Number($('#diyMonth').value) || 0;
            loadDiaryList(true);
        };
    }

    // 日历：左右滑动切月 / 直接选日期
    bindSwipe($('.calendar-area'), () => shiftMonth(1), () => shiftMonth(-1));
    if ($('#btnPickDate')) {
        $('#btnPickDate').onclick = () => {
            const inp = $('#datePicker');
            if (!inp) return;
            if (inp.showPicker) {
                try { inp.showPicker(); return; } catch (e) { /* 部分环境不支持 */ }
            }
            inp.click();
        };
    }
    if ($('#datePicker')) {
        $('#datePicker').onchange = async (ev) => {
            const v = ev.target.value;
            if (!v) return;
            const p = v.split('-');
            state.year = Number(p[0]);
            state.month = Number(p[1]) - 1;
            renderCalendar();
            try { await loadMonth(); } catch (e) { toast(e.message, true); }
            openDay(v, 'diary', true);
            ev.target.value = '';
        };
    }

    // 日记列表：进入日历视图 / 写今天
    $('#btnOpenCalendar').onclick = navBack;
    $('#btnBackDiary').onclick = () => setTab('diary');
    $('#btnWriteToday').onclick = () => openDay(state.today, 'diary', true);

    $('#diaryList').addEventListener('click', (ev) => {
        const card = ev.target.closest('.diary-card');
        if (!card) return;
        openDay(card.dataset.date, 'diary');
    });
    $('#btnMoreDiary').onclick = () => loadDiaryList(false);

    // 月份切换（按钮 + 左右滑动）
    $('#btnPrev').onclick = () => shiftMonth(-1);
    $('#btnNext').onclick = () => shiftMonth(1);
    $('#btnToday').onclick = async () => {
        const now = new Date();
        state.year = now.getFullYear();
        state.month = now.getMonth();
        renderCalendar();
        try { await Promise.all([loadMonth(), loadDiaryMonth()]); } catch (e) { toast(e.message, true); }
    };

    // 日历页：下拉展开每天日记+账目，上滑收起；点页脚那行提示也能切换（桌面没有触摸手势）
    const calHintEl = $('#calSwipeHint');
    if (calHintEl) {
        calHintEl.style.cursor = 'pointer';
        calHintEl.addEventListener('click', () => setCalSheet(!state.calSheet.open));
    }
    bindCalPull();

    // 点日历上的日期：日记和账本一起录入
    $('#calGrid').addEventListener('click', (ev) => {
        const cell = ev.target.closest('.cell');
        if (!cell) return;
        openDay(cell.dataset.date, 'diary');
    });

    // 主页生日/纪念日：点整张卡（或条目、或「管理」）都进「我的 → 生日 / 纪念日」二级页
    const openAnnivManage = () => openMineSub('mine-anniv', 'anniv');
    if ($('#btnAnnivManage')) $('#btnAnnivManage').onclick = (ev) => { ev.stopPropagation(); openAnnivManage(); };
    if ($('#panelAnniv')) $('#panelAnniv').onclick = openAnnivManage;
    // 主页本月账目：点整张卡进「账本」页，并直接落到这个月的账目统计
    if ($('#panelMonth')) $('#panelMonth').onclick = (ev) => {
        if (ev.target.closest('button, a, input, select')) return;
        openAccountAtMonth(state.year, state.month + 1);
    };
    if ($('#btnAnnivAdd')) $('#btnAnnivAdd').onclick = () => openAnnivForm(0);
    if ($('#btnAnnivCancel')) $('#btnAnnivCancel').onclick = closeAnnivForm;
    if ($('#btnAnnivSave')) $('#btnAnnivSave').onclick = saveAnniv;
    if ($('#anRepeat')) $('#anRepeat').addEventListener('click', (ev) => {
        const b = ev.target.closest('.chip');
        if (b) setAnnivRepeat(b.dataset.v);
    });
    if ($('#anAheadChips')) $('#anAheadChips').addEventListener('click', (ev) => {
        const b = ev.target.closest('.chip');
        if (!b) return;
        const v = Number(b.dataset.v || 0);
        const vals = annivAheadValues();
        const i = vals.indexOf(v);
        if (i >= 0) {
            if (vals.length === 1) { toast('至少保留一个提醒档位', true); return; }
            vals.splice(i, 1);
        } else {
            vals.push(v);
        }
        setAnnivAheads(vals);
    });
    if ($('#annivAdmin')) $('#annivAdmin').addEventListener('click', (ev) => {
        const edit = ev.target.closest('[data-anniv-edit]');
        if (edit) { openAnnivForm(edit.dataset.annivEdit); return; }
        const del = ev.target.closest('[data-anniv-del]');
        if (del) deleteAnniv(del.dataset.annivDel);
    });
    initAnnivPickers();

    // 账本页：按年汇总（点年展开 / 点月看明细）+ 明细滚动加载
    if ($('#accYearList')) {
        $('#accYearList').addEventListener('click', (ev) => {
            if (ev.target.closest('[data-year-more]')) {
                state.accYearAll = !state.accYearAll;
                renderAccYears();
                return;
            }
            const cell = ev.target.closest('.mcell');
            if (cell) {
                if (cell.classList.contains('off')) return;
                const m = Number(cell.dataset.month);
                const y = Number(state.accOpenYear);
                if (!m || !y) return;
                accFocusMonth(y, m);
                return;
            }
            const row = ev.target.closest('.yrow');
            if (!row) return;
            const y = Number(row.dataset.year);
            if (!y) return;
            /* 点在「更多」里的年份：顺手把折叠区固定展开，别让月份格子藏在 hidden 里 */
            if (row.closest('.year-rest')) state.accYearAll = true;
            state.accOpenYear = (state.accOpenYear === y) ? null : y;
            renderAccYears();
        });
    }
    if ($('#accDetailPanel')) {
        $('#accDetailPanel').addEventListener('click', (ev) => {
            if (ev.target.closest('[data-acc-all]')) { accShowAll(); return; }
            /* 点某一笔的编辑交给 #accDetail 处理，这里不再重复响应 */
        });
    }
    if ($('#accMore')) {
        $('#accMore').onclick = () => {
            if (state.accHasMore) loadAccDetail(false);
        };
    }
    /* 滚到底自动续页：离底 320px 就开始拿，滚动看起来是连续的 */
    const accSc = accScrollBox();
    if (accSc) {
        accSc.addEventListener('scroll', () => {
            if (state.tab !== 'account') return;
            if (state.accSearch.active) return;
            if (!state.accHasMore || state.accLoadBusy) return;
            if (accSc.scrollTop + accSc.clientHeight >= accSc.scrollHeight - 320) {
                loadAccDetail(false);
            }
        }, { passive: true });
    }
    /* 1.20.7：明细行的点击改成 document 级委托，且 id 用字符串比对
       （库里的 id 若返回字符串，原来的 Number() 严格比较会匹配不到，点了没反应） */
    if (!window.__accRowClickBound) {
        window.__accRowClickBound = true;
        document.addEventListener('click', (ev) => {
            const t = ev.target;
            if (!t || !t.closest) return;
            const row = t.closest('.dax-row, .dax-plain, .ad-line, .ad-row[data-rec]');
            if (!row || !row.closest('#accDetailPanel')) return;
            /* 优先用列表下标取记录：库里的 id 是字符串/数字都能对上，比 id 比对稳 */
            const idx = row.dataset.idx;
            let rec = null;
            if (idx !== undefined && idx !== '') rec = (state.accDetail || [])[Number(idx)] || null;
            if (!rec) {
                const rid = String(row.dataset.rec || '');
                rec = (state.accDetail || []).find((x) => String(x.id) === rid) || null;
            }
            if (rec) {
                openRecordEditor(rec, 'edit');
            } else {
                toast('这一笔没取到，下拉刷新再看', true);
            }
        });
    }
    if ($('#accSearchInput')) {
        $('#accSearchInput').addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); runAccSearch(); }
            if (ev.key === 'Escape') exitAccSearch();
        });
    }
    if ($('#btnAccSearch')) $('#btnAccSearch').onclick = () => runAccSearch();
    if ($('#btnAccSearchClear')) $('#btnAccSearchClear').onclick = () => exitAccSearch();
    if ($('#diarySearchInput')) {
        $('#diarySearchInput').addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); runDiarySearch(); }
            if (ev.key === 'Escape') exitDiarySearch();
        });
    }
    if ($('#btnDiarySearch')) $('#btnDiarySearch').onclick = () => runDiarySearch();
    if ($('#btnDiarySearchClear')) $('#btnDiarySearchClear').onclick = () => exitDiarySearch();
    if ($('#diarySearchList')) {
        $('#diarySearchList').addEventListener('click', (ev) => {
            const row = ev.target.closest('.ds-row');
            if (row && row.dataset.date) openDay(row.dataset.date, 'diary');
        });
    }
    if ($('#accSearchList')) {
        $('#accSearchList').addEventListener('click', (ev) => {
            const row = ev.target.closest('.sr-row');
            if (!row) return;
            const rec = (state.accSearch.list || []).find((x) => x.id === Number(row.dataset.rec));
            if (rec) openRecordEditor(rec);
        });
    }
    $('#btnAddRecord').onclick = () => openDay(state.today, 'account', true);

    // 弹窗关闭
    $('#modalClose').onclick = navCloseModal;
    $('#mask').addEventListener('mousedown', (ev) => {
        if (ev.target === $('#mask')) navCloseModal();
    });

    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && !$('#mask').hidden) {
            navCloseModal();
            return;
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && !$('#mask').hidden) {
            if ($('#btnDaySave')) saveDay();
            else if ($('#btnRecSave')) $('#btnRecSave').click();
        }
    });

    $('#modalBody').addEventListener('click', (ev) => {
        if (ev.target.closest('[data-cat-mgr]')) { openCategoryManagerForForm(); return; }
        if (ev.target.closest('[data-cat-more]')) {
            state.modal.catExpand = !state.modal.catExpand;
            syncAccountForm();
            return;
        }
        const chip = ev.target.closest('.chip');
        if (chip && chip.dataset.cat && $('#accCategory')) {
            $('#accCategory').value = chip.dataset.cat;
            syncAccountForm();   // 让点中的分类高亮，顺手重排 chips
            return;
        }
        const edit = ev.target.closest('[data-edit]');
        if (edit) {
            startEditRecord(Number(edit.dataset.edit));
            return;
        }
        const detail = ev.target.closest('[data-detail]');
        if (detail) {
            const rec = (state.modal.records || []).find((x) => x.id === Number(detail.dataset.detail));
            if (rec) openRecordEditor(rec, 'view');
            return;
        }
        const delBtn = ev.target.closest('[data-delacc]');
        if (delBtn) {
            deleteRecord(Number(delBtn.dataset.delacc));
        }
    });

    // 我的
    $('#btnExport').onclick = async () => {
        const btn = $('#btnExport');
        const old = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.textContent = '正在备份…'; }
        try {
            const blob = await apiBlob('/export/db');
            const stamp = state.today || new Date().toISOString().slice(0, 10);
            downloadBlob(blob, 'diarybook-' + stamp + '.db');
            toast('数据库备份已开始下载');
        } catch (e) {
            toast(e.message, true);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = old || '导出数据库'; }
        }
    };
    $('#btnReload').onclick = async () => {
        await refreshAll();
        await loadBooks();
        toast('已刷新');
    };

    const btnHoliday = $('#btnHolidaySync');
    if (btnHoliday) {
        btnHoliday.onclick = async () => {
            btnHoliday.disabled = true;
            btnHoliday.textContent = '同步中…';
            const ok = await loadHolidaySync(true);
            btnHoliday.disabled = false;
            btnHoliday.textContent = '立即同步';
            const years = Object.keys(HOLIDAY_REMOTE || {}).sort();
            toast(ok ? ('节假日已更新：' + (years.join(' / ') || '无数据'))
                : '同步失败，已沿用上次数据', !ok);
        };
    }

    $('#btnAddBook').onclick = async () => {
        const nm = ($('#newBookName') ? $('#newBookName').value : '').trim();
        const kw = ($('#newBookKeywords') ? $('#newBookKeywords').value : '').trim();
        if (!nm) return toast('请先填账本名称', true);
        try {
            const r = await postJSON('/book', { name: nm, keywords: kw });
            $('#newBookName').value = '';
            $('#newBookKeywords').value = '';
            toast('已新建账本：' + ((r && r.name) || nm));
            await loadBooks();
        } catch (e) {
            toast(e.message, true);
        }
    };

    $('#btnSaveCred').onclick = async () => {
        const cur = ($('#curPassword') ? $('#curPassword').value : '').trim();
        const np = ($('#newPassword') ? $('#newPassword').value : '').trim();
        const np2 = ($('#newPassword2') ? $('#newPassword2').value : '').trim();
        const nu = ($('#accUsername') ? $('#accUsername').value : '').trim();
        if (!cur) return toast('请先填写当前密码', true);
        if (!np && !nu) return toast('新账号和新密码都空着，没有要保存的改动', true);
        if (np && !np2) return toast('请再输一遍新密码确认', true);
        if (np && np2 !== np) return toast('两次输入的新密码不一致', true);
        if (!np && np2) return toast('要改密码请把两遍新密码都填上', true);
        const btn = $('#btnSaveCred');
        if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
        try {
            const r = await postJSON('/auth/password', {
                current_password: cur,
                password: np,
                username: nu
            });
            if (r && r.username) state.userName = r.username;
            $('#curPassword').value = '';
            $('#newPassword').value = '';
            if ($('#newPassword2')) $('#newPassword2').value = '';
            saveRemember(null);
            saveToken('');
            appStarted = false;
            if ($('#gateUsername')) $('#gateUsername').value = state.userName || '';
            showGate('账号密码已保存，请用新账号密码重新登录');
            toast(np ? '账号密码已更新，请重新登录' : '账号已更新，请重新登录');
        } catch (e) {
            toast(e.message, true);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '保存账号密码'; }
        }
    };

    $('#btnLogout').onclick = async () => {
        if (!window.confirm('退出登录？下次打开需要重新输入账号和密码。')) return;
        try { await postJSON('/auth/logout', {}); } catch (e) { /* 令牌可能已失效 */ }
        saveToken('');
        showGate('已退出登录');
    };

    // 邀请码（admin）
    if ($('#btnCopyInvite')) {
        $('#btnCopyInvite').onclick = () => copyText($('#inviteCode').textContent, '邀请码已复制');
    }
    if ($('#btnRotateInvite')) {
        $('#btnRotateInvite').onclick = async () => {
            if (!window.confirm('立即更换邀请码？旧邀请码会马上失效。')) return;
            const btn = $('#btnRotateInvite');
            btn.disabled = true;
            btn.textContent = '更换中…';
            try {
                const r = await postJSON('/admin/invite/rotate', {});
                const d = r.data || {};
                $('#inviteCode').textContent = d.code || '—';
                $('#inviteMeta').textContent = '有效期至 ' + fmtTime(d.expire_ts)
                    + '，还剩 ' + (d.remaining_days || 0) + ' 天；已使用 0 次';
                toast('邀请码已更换，旧码已失效');
            } catch (e) {
                toast(e.message, true);
            } finally {
                btn.disabled = false;
                btn.textContent = '立即更换邀请码';
            }
        };
    }
}
/* ---------------------------- 登录门禁 ---------------------------- */
function showGate(msg) {
    const gate = $('#gate');
    if (!gate) return;
    gate.hidden = false;
    setGateMode('login');
    $('#gateErr').textContent = msg || '';
    $('#gatePassword').value = '';
    const rem = loadRemember();
    if ($('#gateRemember')) $('#gateRemember').checked = !!rem;
    if ($('#gateUsername') && !$('#gateUsername').value) {
        $('#gateUsername').value = state.userName || (rem ? rem.username : '') || '';
    }
    // 密码不再落盘，也不再自动回填；只保留账号。
    setTimeout(() => {
        const el = $('#gatePassword');
        if (el) el.focus();
    }, 60);
}

function hideGate() {
    const gate = $('#gate');
    if (gate) gate.hidden = true;
    $('#gateErr').textContent = '';
}

let gateMode = 'login';
const GATE_USERNAME_RE = /^[A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff\u00b7.\-]{2,20}$/;

function setGateMode(mode) {
    gateMode = mode === 'register' ? 'register' : 'login';
    const reg = gateMode === 'register';
    const sub = document.querySelector('.gate-sub');
    if (sub) sub.textContent = reg ? '注册新账号（数据各自独立，互不可见）' : '请输入账号与密码';
    const nick = $('#gateNick');
    if (nick) nick.hidden = !reg;
    const invite = $('#gateInvite');
    if (invite) invite.hidden = !reg;
    if ($('#gateRemember')) $('#gateRemember').parentElement.hidden = reg;
    if ($('#gateRegister')) {
        $('#gateRegister').textContent = reg ? '已经有账号？回去登录' : '还没有账号？注册一个（各自的数据互相看不到）';
    }
    if ($('#gateErr')) $('#gateErr').textContent = '';
    gateBusy(false);
}

function gateBusy(busy) {
    const btn = $('#gateLogin');
    if (!btn) return;
    btn.disabled = !!busy;
    if (gateMode === 'register') {
        btn.textContent = busy ? '注册中…' : '注册并登录';
    } else {
        btn.textContent = busy ? '登录中…' : '登录';
    }
}

async function doLogin() {
    const pw = ($('#gatePassword') ? $('#gatePassword').value : '').trim();
    const un = ($('#gateUsername') ? $('#gateUsername').value : '').trim();
    const nick = ($('#gateNick') ? $('#gateNick').value : '').trim();
    const invite = ($('#gateInvite') ? $('#gateInvite').value : '').trim().toUpperCase();
    const reg = gateMode === 'register';
    if (!un) {
        $('#gateErr').textContent = reg ? '请填账号（2-20 位，可用中文、字母、数字、_ . -）' : '请输入账号（首次登录默认 admin）';
        return;
    }
    if (reg && !GATE_USERNAME_RE.test(un)) {
        $('#gateErr').textContent = '账号需 2-20 位，可用中文、字母、数字、下划线、点或短横线';
        return;
    }
    if (!pw) {
        $('#gateErr').textContent = '请输入密码';
        return;
    }
    if (reg && !invite) {
        $('#gateErr').textContent = '请填邀请码（向这台 NAS 的管理员索取）';
        return;
    }
    gateBusy(true);
    try {
        const url = reg ? '/auth/register' : '/auth/login';
        const res = await fetch(API + url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reg
                ? { username: un, password: pw, name: nick, invite_code: invite }
                : { username: un, password: pw })
        });
        let data = null;
        try { data = await res.json(); } catch (e) { data = null; }

        if (res.ok && data && data.ok && data.token) {
            saveToken(data.token);
            state.userName = data.username || un;
            saveRemember((!reg && $('#gateRemember') && $('#gateRemember').checked)
                ? { username: state.userName } : null);
            hideGate();
            gateBusy(false);
            await startApp();
            toast(reg ? ('账号 ' + state.userName + ' 已创建，数据独立存放') : ('已登录（' + state.userName + '）'));
        } else {
            $('#gateErr').textContent = (data && data.error) ? data.error : ((reg ? '注册失败' : '登录失败') + '（HTTP ' + res.status + '）');
            gateBusy(false);
            $('#gatePassword').value = '';
        }
    } catch (e) {
        $('#gateErr').textContent = '连不上后端服务，请确认应用已启动';
        gateBusy(false);
    }
}

/* ---------------------------- 启动 ---------------------------- */
let appStarted = false;

async function startApp() {
    if (!appStarted) {
        const now = new Date();
        state.year = now.getFullYear();
        state.month = now.getMonth();
        state.today = keyOf(now.getFullYear(), now.getMonth(), now.getDate());
        appStarted = true;
    }
    renderDiaryFilters();
    loadAccCategories().then(() => renderCategoryAdmin());
    // 默认落在日历主界面（上下分栏），底部 Tab 不点亮
    goHome();
    navInit();
    await refreshAll();
    ensureHolidayData();
}

async function init() {
    bindEvents();
    try {
        const res = await fetch(API + '/auth/status', { headers: withAuth() });
        const st = await res.json();
        if (st && st.authed) {
            state.userName = st.username || '';
            hideGate();
            await startApp();
        } else {
            saveToken('');
            state.userName = st && st.username ? st.username : '';
            showGate('');
        }
    } catch (e) {
        showGate('连不上后端服务，请确认应用已启动');
    }
}

/* 返回键守卫必须最先铺好：避免刚打开应用就按返回、历史还没铺就被容器直接退出 */
initMineSubPages();
navInit();
init();

/* 1.20.7：把前端版本写到「我的」页，方便一眼确认这次升级的 css/js 是否真的加载了
   （飞牛 WebView 曾长期复用旧缓存，页面显示旧版本号就说明还是老资源） */
(function stampFeVersion() {
    const el = $('#feVer');
    if (!el) return;
    el.textContent = '1.20.8';
    el.title = document.currentScript ? String(document.currentScript.src || '') : '';
})();
