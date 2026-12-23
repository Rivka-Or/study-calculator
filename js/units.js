// יחידות לימוד: גזירת אפשרויות החלוקה ממבנה הספר (תוכן עניינים, מספר שורות, עמודי PDF).
(function (root) {
  const SD = root.SD || (root.SD = {});

  const PLURALS = {
    פרק: 'פרקים',
    סימן: 'סימנים',
    פרשה: 'פרשיות',
    פרשת: 'פרשיות',
    מסכת: 'מסכתות',
    שער: 'שערים',
    מאמר: 'מאמרים',
    כלל: 'כללים',
    אות: 'אותיות',
    משנה: 'משניות',
    הלכה: 'הלכות',
    הלכות: 'נושאי הלכות',
    סעיף: 'סעיפים',
    מזמור: 'מזמורים',
    דף: 'דפים',
    עמוד: 'עמודים',
    ספר: 'ספרים',
    חלק: 'חלקים',
    שאלה: 'שאלות',
    סימנים: 'סימנים',
  };

  const AMUD_RE = /^דף\s+\S+\s*[.:]$/;

  function firstWord(text) {
    return String(text || '').trim().split(/\s+/)[0] || '';
  }

  function mostCommon(values) {
    const counts = new Map();
    values.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
    let best = '';
    let max = 0;
    counts.forEach((c, v) => {
      if (c > max) {
        max = c;
        best = v;
      }
    });
    return { value: best, share: values.length ? max / values.length : 0 };
  }

  function levelsOf(toc) {
    const byLevel = new Map();
    (toc || []).forEach((e) => {
      if (!byLevel.has(e.level)) byLevel.set(e.level, []);
      byLevel.get(e.level).push(e);
    });
    return [...byLevel.keys()]
      .sort((a, b) => a - b)
      .map((level) => ({
        level,
        entries: byLevel.get(level).slice().sort((a, b) => a.index - b.index),
      }))
      .filter((l) => l.entries.length >= 2);
  }

  function lineNames(categoryPath) {
    const path = String(categoryPath || '');
    if (/תנ"?ך|תנך|תורה|נביאים|כתובים/.test(path)) return ['פסוקים', 'פסוק'];
    if (/משנה/.test(path) && !/תלמוד|גמרא|בבלי|ירושלמי/.test(path)) return ['משניות', 'משנה'];
    if (/הלכה|שולחן ערוך|משנה ברורה|ערוך השלחן|ערוך השולחן/.test(path)) return ['סעיפים', 'סעיף'];
    return ['קטעים', 'קטע'];
  }

  /**
   * אפשרויות חלוקה לספר. meta = { type, toc, lineCount, pageCount, categoryPath }.
   * מחזיר [{ key, label, singular }].
   */
  function unitOptions(meta) {
    if (meta.type === 'pdf') {
      return meta.pageCount > 0 ? [{ key: 'pages', label: 'עמודים', singular: 'עמוד' }] : [];
    }
    const options = [];
    levelsOf(meta.toc).forEach(({ level, entries }) => {
      const amudShare = entries.filter((e) => AMUD_RE.test(e.text.trim())).length / entries.length;
      if (amudShare > 0.6) {
        options.push({ key: 'daf:' + level, label: 'דפים', singular: 'דף' });
        options.push({ key: 'amud:' + level, label: 'עמודים', singular: 'עמוד' });
        return;
      }
      const common = mostCommon(entries.map((e) => firstWord(e.text)));
      const label =
        common.share > 0.5 && PLURALS[common.value]
          ? PLURALS[common.value]
          : common.share > 0.5
            ? 'חלקים (' + common.value + ')'
            : 'כותרות';
      options.push({ key: 'level:' + level, label, singular: common.share > 0.5 ? common.value : 'חלק' });
    });
    if (meta.lineCount > 0) {
      const [label, singular] = lineNames(meta.categoryPath);
      options.push({ key: 'lines', label, singular });
    }
    // שני מבנים באותו שם (למשל "כותרות" פעמיים) מקבלים מספר רמה.
    const seen = new Map();
    options.forEach((o) => seen.set(o.label, (seen.get(o.label) || 0) + 1));
    options.forEach((o) => {
      if (seen.get(o.label) > 1 && o.key.startsWith('level:')) o.label += ' (רמה ' + o.key.slice(6) + ')';
    });
    return options;
  }

  function dafBase(text) {
    return text.trim().replace(/\s*[.:]$/, '');
  }

  // "שער רביעי - שער הבטחון" -> "שער רביעי", כדי שתוויות הפרקים יישארו קצרות.
  function shortHeading(text) {
    const t = String(text || '').trim();
    const i = t.indexOf(' - ');
    return i > 0 ? t.slice(0, i) : t;
  }

  /** כשאותה תווית חוזרת (פרק א בכל שער), מוסיפים לה את הכותרת שמעליה. */
  function withParents(toc, entries) {
    const labels = entries.map((e) => e.text.trim());
    if (new Set(labels).size === labels.length) return entries.map((e, i) => ({ index: e.index, label: labels[i] }));
    const sorted = toc.slice().sort((a, b) => a.index - b.index);
    const roots = sorted.filter((e) => e.level === sorted[0].level);
    return entries.map((e, i) => {
      let parent = null;
      for (const x of sorted) {
        if (x.index > e.index) break;
        if (x.level < e.level && x.index <= e.index && !(roots.length === 1 && x === roots[0])) parent = x;
      }
      return { index: e.index, label: parent ? shortHeading(parent.text) + ', ' + labels[i] : labels[i] };
    });
  }

  /** רשימת היחידות בסדר הספר: [{ index, label }]. index הוא מקום הניווט בספר. */
  function buildUnits(meta, key) {
    if (key === 'pages') {
      const out = [];
      for (let p = 1; p <= meta.pageCount; p++) out.push({ index: p, label: 'עמוד ' + p });
      return out;
    }
    const [kind, levelStr] = key.split(':');
    if (kind === 'level' || kind === 'amud' || kind === 'daf') {
      const level = Number(levelStr);
      const entries = (meta.toc || [])
        .filter((e) => e.level === level)
        .sort((a, b) => a.index - b.index);
      if (kind === 'level') return withParents(meta.toc || [], entries);
      if (kind !== 'daf') return entries.map((e) => ({ index: e.index, label: e.text.trim() }));
      const out = [];
      entries.forEach((e) => {
        const base = dafBase(e.text);
        if (out.length && out[out.length - 1].label === base) return;
        out.push({ index: e.index, label: base });
      });
      return out;
    }
    if (kind === 'lines') {
      const toc = (meta.toc || []).slice().sort((a, b) => a.index - b.index);
      const headingLines = new Set(toc.map((e) => e.index));
      const [, singular] = lineNames(meta.categoryPath);
      const out = [];
      let t = -1;
      let heading = '';
      let ordinal = 0;
      for (let i = 0; i < meta.lineCount; i++) {
        let moved = false;
        while (t + 1 < toc.length && toc[t + 1].index <= i) {
          t++;
          moved = true;
        }
        if (moved) {
          heading = toc[t].text.trim();
          ordinal = 0;
        }
        if (headingLines.has(i)) continue;
        ordinal++;
        out.push({
          index: i,
          label: (heading ? heading + ', ' : '') + singular + ' ' + SD.gematria(ordinal),
        });
      }
      return out;
    }
    return [];
  }

  /**
   * החלקים שאפשר לבחור ללמוד מתוכם: הכותרות שמעל היחידה (שערים מעל פרקים),
   * ואם אין כאלה, היחידות עצמן. [{ start, end, label, depth }], end=null עד סוף הספר.
   */
  function sectionsOf(meta, key) {
    if (!meta || meta.type === 'pdf') {
      const units = meta && meta.type === 'pdf' ? buildUnits(meta, key) : [];
      return units.length > 1 ? units.map((u, i) => ({ start: u.index, end: units[i + 1] ? units[i + 1].index : null, label: u.label, depth: 0 })) : [];
    }
    const toc = (meta.toc || []).slice().sort((a, b) => a.index - b.index);
    const [kind, levelStr] = key.split(':');
    const unitLevel = kind === 'lines' ? Infinity : Number(levelStr);
    const roots = toc.filter((e) => e.level === Math.min(...toc.map((x) => x.level)));
    const higher = toc.filter((e) => e.level < unitLevel && !(roots.length === 1 && e === roots[0]));
    let out;
    if (higher.length > 1) {
      const minLevel = Math.min(...higher.map((e) => e.level));
      out = higher.map((e) => {
        const next = toc.find((x) => x.index > e.index && x.level <= e.level);
        return { start: e.index, end: next ? next.index : null, label: e.text.trim(), depth: e.level - minLevel };
      });
    } else {
      const units = buildUnits(meta, key);
      out = units.map((u, i) => ({ start: u.index, end: units[i + 1] ? units[i + 1].index : null, label: u.label, depth: 0 }));
    }
    return out.length > 1 ? out : [];
  }

  /** החלקים העליונים שמעל היחידה (שערים מעל פרקים), לבחירה איזה מהם לכלול. */
  function partsOf(meta, key) {
    if (!meta || meta.type === 'pdf') return [];
    const top = sectionsOf(meta, key).filter((x) => x.depth === 0);
    const units = buildUnits(meta, key);
    const isUnit = new Set(units.map((u) => u.index));
    return top.length > 1 && top.some((x) => !isUnit.has(x.start)) ? top : [];
  }

  /** האם שורה בספר בתוך החלק שנבחר: spans = החלקים הנכללים, from/to = התחלה וסוף. */
  function inRange(r, idx) {
    if (!r) return true;
    if (r.from != null && idx < r.from) return false;
    if (r.to != null && idx >= r.to) return false;
    const spans = r.spans || (r.start != null ? [[r.start, r.end]] : null);
    return !spans || spans.some(([s, e]) => idx >= s && (e == null || idx < e));
  }

  /** יחידות הספר, כשיחידה ארוכה מפוצלת לכמה ימים בשורות book.breaks. */
  function fullUnits(book) {
    const units = buildUnits(book.meta, book.unitKey);
    const breaks = book.breaks;
    if (!breaks || !breaks.length || book.meta.type === 'pdf') return units;
    const headings = new Set((book.meta.toc || []).map((e) => e.index));
    const [plural, singular] = lineNames(book.meta.categoryPath);
    const out = [];
    let b = 0;
    units.forEach((u, i) => {
      const end = units[i + 1] ? units[i + 1].index : book.meta.lineCount;
      const cuts = [];
      for (; b < breaks.length && breaks[b] < end; b++) if (breaks[b] > u.index) cuts.push(breaks[b]);
      if (!cuts.length) return out.push(u);
      const starts = [u.index, ...cuts];
      let inner = false;
      for (let l = u.index + 1; l < end; l++) if (headings.has(l)) inner = true;
      let ordinal = 0;
      starts.forEach((start, k) => {
        const stop = k + 1 < starts.length ? starts[k + 1] : end;
        let first = 0;
        for (let l = start; l < stop; l++) {
          if (headings.has(l)) continue;
          ordinal++;
          if (!first) first = ordinal;
        }
        const part = inner
          ? 'חלק ' + (k + 1) + ' מתוך ' + starts.length
          : first === ordinal
            ? singular + ' ' + SD.gematria(first)
            : plural + ' ' + SD.gematria(first) + '–' + SD.gematria(ordinal);
        out.push({ index: start, label: u.label + ' (' + part + ')' });
      });
    });
    return out;
  }

  /**
   * שורות הפיצול: יחידה שארוכה פי 1.5 ויותר מהלימוד היומי (target, בתווים)
   * מתחלקת לחלקים שווים בערך, בגבולות שורות.
   */
  function computeBreaks(book, lineChars, target) {
    if (!lineChars || !(target > 0) || book.meta.type === 'pdf') return null;
    const units = buildUnits(book.meta, book.unitKey);
    const headings = new Set((book.meta.toc || []).map((e) => e.index));
    const breaks = [];
    units.forEach((u, i) => {
      if (!inRange(book.range, u.index)) return;
      const end = units[i + 1] ? units[i + 1].index : book.meta.lineCount;
      let w = 0;
      let textLines = 0;
      for (let l = u.index; l < end; l++) {
        w += lineChars[l] || 0;
        if (!headings.has(l)) textLines++;
      }
      if (w < target * 1.5) return;
      const pieces = Math.min(Math.round(w / target), textLines);
      let acc = 0;
      let k = 1;
      for (let l = u.index; l < end && k < pieces; l++) {
        if (l > u.index && acc >= (k * w) / pieces) {
          breaks.push(l);
          k++;
        }
        acc += lineChars[l] || 0;
      }
    });
    return breaks.length ? breaks : null;
  }

  /** היחידות של ספר בתוכנית, רק מתוך החלק שנבחר (book.range). */
  function bookUnits(book) {
    const units = fullUnits(book);
    return book.range ? units.filter((u) => inRange(book.range, u.index)) : units;
  }

  /** הטווח בספר של כל יחידה בתוכנית: [{ start, end }], end בלעדי. */
  function bookSpans(book) {
    const all = fullUnits(book);
    const last = book.meta.type === 'pdf' ? book.meta.pageCount + 1 : book.meta.lineCount;
    return all
      .map((u, i) => ({ start: u.index, end: all[i + 1] ? all[i + 1].index : last }))
      .filter((x) => inRange(book.range, x.start));
  }

  /**
   * משקל לכל יחידה ברשימה המלאה של buildUnits: מספר התווים בשורות שלה, ובלי
   * lineChars מספר השורות. ב-PDF כל עמוד שווה.
   */
  function measureUnits(meta, key, lineChars, breaks) {
    const units = fullUnits({ meta, unitKey: key, breaks });
    if (meta.type === 'pdf') return units.map(() => 1);
    const bookEnd = meta.lineCount || (units.length ? units[units.length - 1].index + 1 : 0);
    return units.map((u, i) => {
      const end = Math.max(units[i + 1] ? units[i + 1].index : bookEnd, u.index + 1);
      if (!lineChars) return end - u.index;
      let sum = 0;
      for (let l = u.index; l < end; l++) sum += lineChars[l] || 0;
      return Math.max(1, sum);
    });
  }

  /** המשקלים של היחידות שבחלק שנבחר, באותו סדר כמו bookUnits. */
  function bookWeights(book) {
    if (!book.unitWeights) return null;
    const out = [];
    fullUnits(book).forEach((u, i) => {
      if (inRange(book.range, u.index)) out.push(book.unitWeights[i] || 1);
    });
    return out;
  }

  function toRanges(positions) {
    const sorted = [...positions].sort((a, b) => a - b);
    const ranges = [];
    sorted.forEach((p) => {
      const last = ranges[ranges.length - 1];
      if (last && p === last[1] + 1) last[1] = p;
      else ranges.push([p, p]);
    });
    return ranges;
  }

  function rangeText(units, a, b, short) {
    const first = units[a] ? units[a].label : '';
    if (a === b) return first;
    const last = units[b] ? units[b].label : '';
    const i = first.lastIndexOf(', ');
    let tail = i > 0 && last.startsWith(first.slice(0, i + 2)) ? last.slice(i + 2) : last;
    if (short) {
      // "דף ה: – דף ו." נעשה "דף ה: – ו.": המילה שחוזרת בתחילת הסוף מושמטת.
      const word = first.slice(i > 0 ? i + 2 : 0).split(' ')[0];
      if (word && tail.startsWith(word + ' ')) tail = tail.slice(word.length + 1);
    }
    return first + ' – ' + tail;
  }

  /** תיאור קריא של קבוצת טווחים: "פרק א – פרק ג; פרק ז". short: "פרק א – ג". */
  function describeRanges(units, ranges, short) {
    return (ranges || []).map(([a, b]) => rangeText(units, a, b, short)).join('; ');
  }

  function countRanges(ranges) {
    return (ranges || []).reduce((sum, [a, b]) => sum + (b - a + 1), 0);
  }

  const PAGES_COUNT = /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g;

  function maxPagesCount(text) {
    let max = 0;
    for (const m of text.matchAll(PAGES_COUNT)) max = Math.max(max, Number(m[1] || m[2]));
    return max;
  }

  async function inflate(bytes) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const chunks = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
    } catch (e) {
      // שורת הסיום שלפני endstream נספרת כ"זבל" אחרי הנתונים הדחוסים; מה שנקרא עד אז תקין.
    }
    return chunks.map((c) => new TextDecoder('latin1').decode(c)).join('');
  }

  /** מספר העמודים בקובץ PDF. רשימת העמודים נמצאת לעתים בתוך חבילת אובייקטים דחוסה (/ObjStm). */
  async function pdfPageCount(bytes) {
    const text = new TextDecoder('latin1').decode(bytes);
    const direct = maxPagesCount(text);
    if (direct) return direct;
    let packed = '';
    if (typeof DecompressionStream !== 'undefined') {
      for (const m of text.matchAll(/<<((?:(?!>>\s*stream)[^])*?\/Type\s*\/ObjStm\b[^]*?)>>\s*stream\r?\n/g)) {
        if (!/\/FlateDecode\b/.test(m[1])) continue;
        const start = m.index + m[0].length;
        const end = text.indexOf('endstream', start);
        if (end > start) packed += await inflate(bytes.subarray(start, end));
      }
    }
    return maxPagesCount(packed) || ((text + packed).match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
  }

  /** עוגן הדגשה (text-range-v1) שמכסה את כל הטקסט השמור של שורה; null לשורה ריקה. */
  function wholeLineRange(sourceText) {
    if (!sourceText || !sourceText.trim()) return null;
    const segments = Array.from(new Intl.Segmenter('he', { granularity: 'grapheme' }).segment(sourceText), (s) => s.segment);
    const exactText = segments.slice(0, 10000).join(''); // אוצריא מגבילה עוגן ל-10,000 תווים
    const none = { raw: '', normalized: '', maxGraphemes: 0, actualGraphemes: 0, truncatedAtBoundary: false };
    return {
      type: 'text-range-v1',
      schemaVersion: 1,
      layer: 'source',
      start: { grapheme: 0, codePoint: 0, utf16: 0 },
      end: { grapheme: Math.min(segments.length, 10000), codePoint: Array.from(exactText).length, utf16: exactText.length },
      exactText,
      beforeText: none,
      afterText: none,
      occurrenceIndexInSection: 0,
      occurrenceCountInSection: 1,
    };
  }

  /** השורות של שיעור בספר טקסט: [[start, end]], end בלעדי. */
  function portionLines(book, ranges) {
    const spans = bookSpans(book);
    return (ranges || [])
      .filter(([a, b]) => spans[a] && spans[b])
      .map(([a, b]) => [spans[a].start, spans[b].end]);
  }

  Object.assign(SD, { wholeLineRange, portionLines, pdfPageCount, unitOptions, buildUnits, sectionsOf, partsOf, inRange, shortHeading, fullUnits, computeBreaks, bookSpans, bookUnits, measureUnits, bookWeights, toRanges, describeRanges, countRanges });

  if (typeof module !== 'undefined' && module.exports) module.exports = SD;
})(typeof window !== 'undefined' ? window : globalThis);
