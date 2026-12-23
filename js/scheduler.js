// חלוקת הלימוד לימים. פונקציות טהורות על אובייקט התוכנית, בלי גישה ל-host.
//
// plan = {
//   id, startDate, endDate,            // ISO
//   allDays, weekdays: bool[7],        // weekdays חל רק כש-allDays כבוי
//   skipYomTov, offDates: ISO[],       // ימים בודדים שבוטלו בלוח
//   sparse: 'spread' | 'early',        // כשיש פחות יחידות מימים
//   byLength,                          // חלוקה לפי book.unitWeights ולא לפי מספר
//   books: [{ key, total, ... }],
//   days: { ISO: { bookKey: { r: [[from, to]], done } } },
//   ackMissed: ISO[],                  // ימים שהמשתמש סירב לחלק מחדש בגללם
// }
(function (root) {
  const SD = root.SD || (root.SD = {});

  function isStudyDay(plan, iso, diaspora) {
    if (iso < plan.startDate || iso > plan.endDate) return false;
    if (!plan.allDays && !plan.weekdays[SD.weekday(iso)]) return false;
    if (plan.skipYomTov && SD.isYomTov(iso, diaspora)) return false;
    if ((plan.offDates || []).includes(iso)) return false;
    return true;
  }

  function studyDays(plan, fromIso, diaspora) {
    const out = [];
    let cur = fromIso > plan.startDate ? fromIso : plan.startDate;
    while (cur <= plan.endDate) {
      if (isStudyDay(plan, cur, diaspora)) out.push(cur);
      cur = SD.addDays(cur, 1);
    }
    return out;
  }

  /**
   * מחלק positions (מערך ממוין) על days. מחזיר Map של יום -> מערך positions.
   * weights (מקביל ל-positions) מחלק לפי אורך במקום לפי מספר.
   */
  function distribute(positions, days, sparse, weights) {
    const result = new Map();
    const n = positions.length;
    const d = days.length;
    if (!n || !d) return result;
    if (n < d && sparse === 'early') {
      positions.forEach((p, i) => result.set(days[i], [p]));
      return result;
    }
    if (weights) {
      const total = weights.reduce((a, b) => a + b, 0);
      let acc = 0;
      let k = 0;
      for (let i = 0; i < d; i++) {
        const start = k;
        const target = ((i + 1) * total) / d;
        // יחידה נכנסת ליום שבו נמצא האמצע שלה, כך שיחידה ארוכה לא נדחסת.
        while (k < n && (i === d - 1 || acc + weights[k] / 2 <= target)) acc += weights[k++];
        if (k > start) result.set(days[i], positions.slice(start, k));
      }
      return result;
    }
    for (let i = 0; i < d; i++) {
      const from = Math.floor((i * n) / d);
      const to = Math.floor(((i + 1) * n) / d);
      if (to > from) result.set(days[i], positions.slice(from, to));
    }
    return result;
  }

  function entry(plan, iso, bookKey) {
    return plan.days[iso] && plan.days[iso][bookKey];
  }

  function setEntry(plan, iso, bookKey, value) {
    if (!plan.days[iso]) plan.days[iso] = {};
    if (value) plan.days[iso][bookKey] = value;
    else delete plan.days[iso][bookKey];
    if (!Object.keys(plan.days[iso]).length) delete plan.days[iso];
  }

  /**
   * מחלק מחדש את מה שלא נלמד, מ-fromIso ועד תאריך הסיום. ימים שסומנו כנלמדו
   * נשארים כמו שהם. מחזיר את הספרים שלא נמצא להם אף יום (תאריך הסיום עבר).
   */
  function rebalance(plan, fromIso, diaspora) {
    const days = studyDays(plan, fromIso, diaspora);
    const stuck = [];
    plan.books.forEach((book) => {
      const done = new Set();
      Object.keys(plan.days).forEach((iso) => {
        const e = entry(plan, iso, book.key);
        if (!e) return;
        if (e.done) {
          e.r.forEach(([a, b]) => {
            for (let p = a; p <= b; p++) done.add(p);
          });
        } else {
          setEntry(plan, iso, book.key, null);
        }
      });
      const remaining = [];
      for (let p = 0; p < book.total; p++) if (!done.has(p)) remaining.push(p);
      const freeDays = days.filter((iso) => !entry(plan, iso, book.key));
      if (remaining.length && !freeDays.length) stuck.push(book);
      const weights = plan.byLength && SD.bookWeights ? SD.bookWeights(book) : null;
      distribute(remaining, freeDays, plan.sparse, weights && remaining.map((p) => weights[p] || 1)).forEach((positions, iso) => {
        setEntry(plan, iso, book.key, { r: SD.toRanges(positions), done: false });
      });
    });
    return stuck;
  }

  /** לכל ספר: כמה יחידות נותרו וכמה ימי לימוד פנויים. */
  function capacity(plan, fromIso, diaspora) {
    const days = studyDays(plan, fromIso, diaspora);
    return plan.books.map((book) => {
      let doneCount = 0;
      Object.keys(plan.days).forEach((iso) => {
        const e = entry(plan, iso, book.key);
        if (e && e.done) doneCount += SD.countRanges(e.r);
      });
      const freeDays = days.filter((iso) => {
        const e = entry(plan, iso, book.key);
        return !e || !e.done;
      });
      return { book, units: book.total - doneCount, days: freeDays.length, lastDay: freeDays[freeDays.length - 1] };
    });
  }

  /** ימי לימוד שעברו (לפני before ולפני today) ויש בהם לימוד שלא סומן. */
  function missedDays(plan, before, today) {
    const limit = before < today ? before : today;
    const acked = new Set(plan.ackMissed || []);
    return Object.keys(plan.days)
      .filter((iso) => iso < limit && !acked.has(iso))
      .filter((iso) => Object.values(plan.days[iso]).some((e) => !e.done))
      .sort();
  }

  function progress(plan) {
    let done = 0;
    let total = 0;
    plan.books.forEach((b) => (total += b.total));
    Object.values(plan.days).forEach((day) =>
      Object.values(day).forEach((e) => {
        if (e.done) done += SD.countRanges(e.r);
      }),
    );
    return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
  }

  /** היום האחרון שיש בו לימוד, לתאריך סיום בפועל. */
  function lastAssignedDay(plan) {
    const days = Object.keys(plan.days).sort();
    return days[days.length - 1] || null;
  }

  Object.assign(SD, {
    isStudyDay,
    studyDays,
    distribute,
    rebalance,
    capacity,
    missedDays,
    progress,
    lastAssignedDay,
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = SD;
})(typeof window !== 'undefined' ? window : globalThis);
