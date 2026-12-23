// תאריכים: מחרוזות ISO (YYYY-MM-DD) בחשבון UTC, ותאריך עברי דרך Intl.
(function (root) {
  const SD = root.SD || (root.SD = {});

  const DAY_MS = 86400000;

  function parseIso(iso) {
    return new Date(iso + 'T00:00:00Z');
  }

  function toIso(date) {
    return date.toISOString().slice(0, 10);
  }

  function addDays(iso, n) {
    return toIso(new Date(parseIso(iso).getTime() + n * DAY_MS));
  }

  function diffDays(a, b) {
    return Math.round((parseIso(b) - parseIso(a)) / DAY_MS);
  }

  /** 0 = ראשון ... 6 = שבת */
  function weekday(iso) {
    return parseIso(iso).getUTCDay();
  }

  function todayIso() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function gregShort(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return d + '.' + m + '.' + y;
  }

  // ── מספרים עבריים ──
  const ONES = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'];
  const TENS = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'];
  const HUNDREDS = ['', 'ק', 'ר', 'ש', 'ת'];

  function gematria(num, withMarks = true) {
    let n = Math.floor(num);
    if (n <= 0) return String(num);
    let out = '';
    while (n >= 400) {
      out += 'ת';
      n -= 400;
    }
    if (n >= 100) {
      out += HUNDREDS[Math.floor(n / 100)];
      n %= 100;
    }
    if (n === 15) out += 'טו';
    else if (n === 16) out += 'טז';
    else out += TENS[Math.floor(n / 10)] + ONES[n % 10];
    if (!withMarks) return out;
    if (out.length === 1) return out + '׳';
    return out.slice(0, -1) + '״' + out.slice(-1);
  }

  // ── חודשים ──
  const MONTHS = {
    Tishri: 'תשרי',
    Heshvan: 'חשון',
    Kislev: 'כסלו',
    Tevet: 'טבת',
    Shevat: 'שבט',
    'Adar I': 'אדר א׳',
    'Adar II': 'אדר ב׳',
    Adar: 'אדר',
    Nisan: 'ניסן',
    Iyar: 'אייר',
    Sivan: 'סיון',
    Tamuz: 'תמוז',
    Av: 'אב',
    Elul: 'אלול',
  };

  function isLeapYear(year) {
    return (7 * year + 1) % 19 < 7;
  }

  function monthsOfYear(year) {
    const adar = isLeapYear(year) ? ['Adar I', 'Adar II'] : ['Adar'];
    return ['Tishri', 'Heshvan', 'Kislev', 'Tevet', 'Shevat', ...adar, 'Nisan', 'Iyar', 'Sivan', 'Tamuz', 'Av', 'Elul'];
  }

  let formatter = null;
  const cache = new Map();

  /** { day, month (מפתח לועזי של Intl), year } */
  function hebDate(iso) {
    let hit = cache.get(iso);
    if (hit) return hit;
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-u-ca-hebrew', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
    const parts = formatter.formatToParts(parseIso(iso));
    const get = (type) => (parts.find((p) => p.type === type) || {}).value;
    let month = get('month');
    // יש מנועים שכותבים Tishrei / Cheshvan / Tammuz.
    if (month === 'Tishrei') month = 'Tishri';
    if (month === 'Cheshvan' || month === 'Marcheshvan') month = 'Heshvan';
    if (month === 'Tammuz') month = 'Tamuz';
    if (month === 'Iyyar') month = 'Iyar';
    hit = { day: Number(get('day')), month, year: Number(get('year')) };
    cache.set(iso, hit);
    return hit;
  }

  function monthName(month) {
    return MONTHS[month] || month;
  }

  function yearName(year) {
    return gematria(year % 1000);
  }

  function formatHeb(iso, withYear = true) {
    const h = hebDate(iso);
    const base = gematria(h.day) + ' ' + monthName(h.month);
    return withYear ? base + ' ' + yearName(h.year) : base;
  }

  const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  const WEEKDAYS_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

  /** ימים טובים שאסורים במלאכה; diaspora מוסיף יום טוב שני. */
  function isYomTov(iso, diaspora) {
    const { day, month } = hebDate(iso);
    const days = {
      Tishri: [1, 2, 10, 15, 22],
      Nisan: [15, 21],
      Sivan: [6],
    }[month];
    if (!days) return false;
    if (days.includes(day)) return true;
    if (!diaspora) return false;
    return days.filter((d) => d !== 1 && d !== 2 && d !== 10).some((d) => d + 1 === day);
  }

  /** הימים (ISO) של החודש העברי שבו נמצא iso. */
  function monthDays(iso) {
    const h = hebDate(iso);
    const first = addDays(iso, 1 - h.day);
    const out = [];
    let cur = first;
    while (hebDate(cur).month === h.month && hebDate(cur).year === h.year) {
      out.push(cur);
      cur = addDays(cur, 1);
    }
    return out;
  }

  /** המרת תאריך עברי ל-ISO. יום שאינו בחודש (ל׳ בחודש חסר) נצמד ליום האחרון. */
  function fromHeb(year, month, day) {
    let cur = String(year - 3761) + '-08-01';
    for (let i = 0; i < 450; i++) {
      const h = hebDate(cur);
      if (h.year === year && h.month === month) {
        const days = monthDays(cur);
        return days[Math.min(day, days.length) - 1];
      }
      cur = addDays(cur, 1);
    }
    return null;
  }

  Object.assign(SD, {
    parseIso,
    toIso,
    addDays,
    diffDays,
    weekday,
    todayIso,
    gregShort,
    gematria,
    isLeapYear,
    monthsOfYear,
    hebDate,
    monthName,
    yearName,
    formatHeb,
    WEEKDAYS,
    WEEKDAYS_SHORT,
    isYomTov,
    monthDays,
    fromHeb,
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = SD;
})(typeof window !== 'undefined' ? window : globalThis);
