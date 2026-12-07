// 农历换算（1900-2100），从网页端 1.13.0 同源移植，纯本地计算、不联网。
// 对外只暴露 lunarOf(dateStr) / lunarShortOf / lunarFestOf / solarToLunar。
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
    0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050-2059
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

/* 公历节日（固定日期）+ 母亲节/父亲节（按第几个周日算） */
const SOLAR_FESTS = {
    '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '03-12': '植树节',
    '05-01': '劳动节', '05-04': '青年节', '06-01': '儿童节', '07-01': '建党节',
    '08-01': '建军节', '09-10': '教师节', '10-01': '国庆节', '12-25': '圣诞节',
};

function nthSunday(y, m, n) {
    const first = new Date(y, m - 1, 1).getDay();
    const day = 1 + ((7 - first) % 7) + (n - 1) * 7;
    return day;
}

/* 这一天要显示的节日名：农历节日优先，其次公历节日；都没有返回空串 */
function festivalOf(dateStr) {
    const l = lunarOf(dateStr);
    if (l && l.fest) {
        return l.fest;
    }
    const p = String(dateStr || '').split('-');
    if (p.length !== 3) {
        return '';
    }
    const y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    const fixed = SOLAR_FESTS[p[1] + '-' + p[2]] || '';
    if (fixed) {
        return fixed;
    }
    if (m === 5 && d === nthSunday(y, 5, 2)) {
        return '母亲节';
    }
    if (m === 6 && d === nthSunday(y, 6, 3)) {
        return '父亲节';
    }
    if (m === 11 && d === nthSunday(y, 11, 4)) {
        return '感恩节';
    }
    return '';
}

module.exports = {
  solarToLunar: solarToLunar,
  lunarOf: lunarOf,
  lunarShortOf: lunarShortOf,
  lunarFestOf: lunarFestOf,
  festivalOf: festivalOf
};
