// הרצה: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/hebrew.js');
require('../js/units.js');
const SD = require('../js/scheduler.js');

test('gematria', () => {
  assert.equal(SD.gematria(1), 'א׳');
  assert.equal(SD.gematria(15), 'ט״ו');
  assert.equal(SD.gematria(16), 'ט״ז');
  assert.equal(SD.gematria(30), 'ל׳');
  assert.equal(SD.gematria(787), 'תשפ״ז');
});

test('hebrew dates', () => {
  assert.equal(SD.formatHeb('2026-12-21'), 'י״א טבת תשפ״ז');
  assert.equal(SD.formatHeb('2027-03-15'), 'ו׳ אדר ב׳ תשפ״ז');
  assert.equal(SD.fromHeb(5787, 'Nisan', 15), '2027-04-22');
  assert.equal(SD.fromHeb(5787, 'Tishri', 1), '2026-09-12');
  // חשון תשפ"ז: אם הוא חסר, ל' נצמד לכ"ט
  const last = SD.fromHeb(5787, 'Heshvan', 30);
  assert.equal(SD.hebDate(last).month, 'Heshvan');
  assert.equal(SD.monthDays('2026-12-21').length >= 29, true);
  assert.equal(SD.isLeapYear(5787), true);
  assert.equal(SD.monthsOfYear(5787).length, 13);
});

test('yom tov', () => {
  assert.equal(SD.isYomTov('2027-04-22', false), true); // ט"ו ניסן
  assert.equal(SD.isYomTov('2027-04-23', false), false);
  assert.equal(SD.isYomTov('2027-04-23', true), true); // ט"ז ניסן בחו"ל
  assert.equal(SD.isYomTov('2026-09-13', false), true); // ב' ראש השנה
});

const talmudToc = [{ text: 'ברכות', index: 0, level: 0 }];
['ב', 'ג', 'ד'].forEach((d, i) => {
  talmudToc.push({ text: 'דף ' + d + '.', index: 1 + i * 10, level: 1 });
  talmudToc.push({ text: 'דף ' + d + ':', index: 6 + i * 10, level: 1 });
});

test('unit options: talmud', () => {
  const meta = { type: 'text', toc: talmudToc, lineCount: 31, categoryPath: '/תלמוד בבלי' };
  const keys = SD.unitOptions(meta).map((o) => o.label);
  assert.deepEqual(keys, ['דפים', 'עמודים', 'קטעים']);
  const dafs = SD.buildUnits(meta, 'daf:1');
  assert.deepEqual(dafs.map((u) => u.label), ['דף ב', 'דף ג', 'דף ד']);
  assert.equal(SD.buildUnits(meta, 'amud:1').length, 6);
});

test('unit options and lines: tanakh', () => {
  const toc = [
    { text: 'בראשית', index: 0, level: 0 },
    { text: 'פרק א', index: 1, level: 1 },
    { text: 'פרק ב', index: 5, level: 1 },
  ];
  const meta = { type: 'text', toc, lineCount: 8, categoryPath: '/תנך/תורה' };
  assert.deepEqual(SD.unitOptions(meta).map((o) => o.label), ['פרקים', 'פסוקים']);
  const lines = SD.buildUnits(meta, 'lines');
  assert.deepEqual(lines.map((u) => u.index), [2, 3, 4, 6, 7]);
  assert.equal(lines[0].label, 'פרק א, פסוק א׳');
  assert.equal(lines[3].label, 'פרק ב, פסוק א׳');
  assert.equal(SD.describeRanges(lines, [[0, 2]]), 'פרק א, פסוק א׳ – פסוק ג׳');
  assert.equal(SD.describeRanges(lines, [[2, 3]]), 'פרק א, פסוק ג׳ – פרק ב, פסוק א׳');
  assert.equal(SD.describeRanges(lines, [[0, 2]], true), 'פרק א, פסוק א׳ – ג׳');
  assert.equal(SD.describeRanges(lines, [[2, 3]], true), 'פרק א, פסוק ג׳ – פרק ב, פסוק א׳');
  const dafs = [{ label: 'דף ה:' }, { label: 'דף ו.' }];
  assert.equal(SD.describeRanges(dafs, [[0, 1]], true), 'דף ה: – ו.');
  assert.equal(SD.describeRanges(dafs, [[0, 1]]), 'דף ה: – דף ו.');
});

test('pdf', () => {
  assert.equal(SD.unitOptions({ type: 'pdf', pageCount: 0 }).length, 0);
  assert.equal(SD.buildUnits({ type: 'pdf', pageCount: 3 }, 'pages').length, 3);
});

function makePlan(over) {
  return Object.assign(
    {
      startDate: '2027-01-03', // ראשון
      endDate: '2027-01-09', // שבת
      allDays: true,
      weekdays: [true, true, true, true, true, true, false],
      skipYomTov: true,
      offDates: [],
      sparse: 'spread',
      books: [{ key: 'b1', total: 14 }],
      days: {},
      ackMissed: [],
    },
    over,
  );
}

test('distribution: even and weekdays', () => {
  const plan = makePlan();
  SD.rebalance(plan, plan.startDate, false);
  assert.equal(Object.keys(plan.days).length, 7);
  assert.deepEqual(plan.days['2027-01-03'].b1.r, [[0, 1]]);

  const noShabbat = makePlan({ allDays: false });
  SD.rebalance(noShabbat, noShabbat.startDate, false);
  assert.equal(noShabbat.days['2027-01-09'], undefined);
  assert.equal(SD.progress(noShabbat).total, 14);
});

test('fewer units than days', () => {
  const spread = makePlan({ books: [{ key: 'b1', total: 3 }] });
  SD.rebalance(spread, spread.startDate, false);
  assert.equal(Object.keys(spread.days).length, 3);
  assert.equal(SD.lastAssignedDay(spread) > '2027-01-06', true);

  const early = makePlan({ books: [{ key: 'b1', total: 3 }], sparse: 'early' });
  SD.rebalance(early, early.startDate, false);
  assert.deepEqual(Object.keys(early.days).sort(), ['2027-01-03', '2027-01-04', '2027-01-05']);
  assert.equal(SD.capacity(early, early.startDate, false)[0].units, 3);
});

test('missed day and rebalance keep done days', () => {
  const plan = makePlan();
  SD.rebalance(plan, plan.startDate, false);
  plan.days['2027-01-04'].b1.done = true; // יום ראשון לא סומן
  assert.deepEqual(SD.missedDays(plan, '2027-01-04', '2027-01-05'), ['2027-01-03']);
  SD.rebalance(plan, '2027-01-05', false);
  assert.equal(plan.days['2027-01-03'], undefined);
  assert.deepEqual(plan.days['2027-01-04'].b1.r, [[2, 3]]);
  const covered = [];
  Object.values(plan.days).forEach((d) => d.b1.r.forEach(([a, b]) => {
    for (let p = a; p <= b; p++) covered.push(p);
  }));
  assert.deepEqual(covered.sort((a, b) => a - b), [...Array(14).keys()]);
  // 12 יחידות על 5 ימים; היום הראשון מקבל את מה שנדלג
  assert.deepEqual(plan.days['2027-01-05'].b1.r, [[0, 1]]);
  assert.deepEqual(plan.days['2027-01-06'].b1.r, [[4, 5]]);
});

test('end date passed', () => {
  const plan = makePlan();
  const stuck = SD.rebalance(plan, '2027-02-01', false);
  assert.equal(stuck.length, 1);
});

test('choosing one gate of a book with chapters under gates', () => {
  const toc = [
    { text: 'חובות הלבבות', index: 0, level: 0 },
    { text: 'הקדמת המחבר', index: 2, level: 1 },
    { text: 'שער ראשון - שער היחוד', index: 10, level: 1 },
    { text: 'פרק א', index: 11, level: 2 },
    { text: 'פרק ב', index: 15, level: 2 },
    { text: 'שער רביעי - שער הבטחון', index: 20, level: 1 },
    { text: 'פרק א', index: 21, level: 2 },
    { text: 'פרק ב', index: 25, level: 2 },
    { text: 'פרק ג', index: 28, level: 2 },
  ];
  const meta = { type: 'text', toc, lineCount: 40, categoryPath: '/מחשבה ומוסר' };
  const units = SD.buildUnits(meta, 'level:2');
  assert.equal(units[2].label, 'שער רביעי, פרק א');
  const sections = SD.sectionsOf(meta, 'level:2');
  assert.deepEqual(sections.map((x) => x.label), ['הקדמת המחבר', 'שער ראשון - שער היחוד', 'שער רביעי - שער הבטחון']);
  const gate = sections[2];
  const book = { meta, unitKey: 'level:2', range: { start: gate.start, end: gate.end, label: gate.label } };
  assert.deepEqual(SD.bookUnits(book).map((u) => u.label), ['שער רביעי, פרק א', 'שער רביעי, פרק ב', 'שער רביעי, פרק ג']);
  const first = sections[1];
  const both = { meta, unitKey: 'level:2', range: { start: first.start, end: sections[2].end } };
  assert.equal(SD.bookUnits(both).length, 5);
});

test('a book without higher headings offers its own units as range points', () => {
  const toc = [
    { text: 'שולחן ערוך', index: 0, level: 0 },
    { text: 'סימן א', index: 1, level: 1 },
    { text: 'סימן ב', index: 5, level: 1 },
    { text: 'סימן ג', index: 9, level: 1 },
  ];
  const meta = { type: 'text', toc, lineCount: 12, categoryPath: '/הלכה' };
  const sections = SD.sectionsOf(meta, 'level:1');
  assert.deepEqual(sections.map((x) => x.label), ['סימן א', 'סימן ב', 'סימן ג']);
  const book = { meta, unitKey: 'level:1', range: { start: sections[1].start, end: sections[2].end } };
  assert.deepEqual(SD.bookUnits(book).map((u) => u.label), ['סימן ב', 'סימן ג']);
});

test('dividing by length gives a long chapter its own day', () => {
  const days = ['2027-01-03', '2027-01-04', '2027-01-05'];
  // פרק ארוך אחד (10) ושלושה קצרים (2 כל אחד): סך הכול 16, כ-5 ליום.
  const res = SD.distribute([0, 1, 2, 3], days, 'spread', [10, 2, 2, 2]);
  assert.deepEqual(res.get('2027-01-03'), [0]);
  const rest = [...(res.get('2027-01-04') || []), ...(res.get('2027-01-05') || [])];
  assert.deepEqual(rest, [1, 2, 3]);
  const even = SD.distribute([0, 1, 2, 3, 4, 5], days, 'spread', [1, 1, 1, 1, 1, 1]);
  assert.deepEqual([...even.values()], [[0, 1], [2, 3], [4, 5]]);
});

test('unit weights come from line lengths and follow the chosen range', () => {
  const toc = [
    { text: 'ספר', index: 0, level: 0 },
    { text: 'פרק א', index: 1, level: 1 },
    { text: 'פרק ב', index: 4, level: 1 },
    { text: 'פרק ג', index: 6, level: 1 },
  ];
  const meta = { type: 'text', toc, lineCount: 8, categoryPath: '' };
  const lineChars = [5, 3, 100, 100, 3, 10, 3, 20];
  const weights = SD.measureUnits(meta, 'level:1', lineChars);
  assert.deepEqual(weights, [203, 13, 23]);
  assert.deepEqual(SD.measureUnits(meta, 'level:1', null), [3, 2, 2]);
  const book = { meta, unitKey: 'level:1', unitWeights: weights, range: { start: 4, end: null } };
  assert.deepEqual(SD.bookWeights(book), [13, 23]);
});

test('rebalance by length uses the stored weights', () => {
  const plan = {
    id: 'p', startDate: '2027-01-03', endDate: '2027-01-05', allDays: true, weekdays: [], skipYomTov: false,
    offDates: [], sparse: 'spread', byLength: true, days: {}, ackMissed: [],
    books: [{ key: 'b', total: 4, unitWeights: [10, 2, 2, 2], meta: { type: 'text', toc: [
      { text: 'פרק א', index: 0, level: 1 }, { text: 'פרק ב', index: 1, level: 1 },
      { text: 'פרק ג', index: 2, level: 1 }, { text: 'פרק ד', index: 3, level: 1 }] }, unitKey: 'level:1' }],
  };
  SD.rebalance(plan, '2027-01-03', false);
  assert.deepEqual(plan.days['2027-01-03'].b.r, [[0, 0]]);
});

test('parts to include, with a start and an end inside them', () => {
  const toc = [
    { text: 'ספר', index: 0, level: 0 },
    { text: 'שער ראשון', index: 1, level: 1 },
    { text: 'פרק א', index: 2, level: 2 },
    { text: 'פרק ב', index: 4, level: 2 },
    { text: 'שער שני', index: 6, level: 1 },
    { text: 'פרק א', index: 7, level: 2 },
    { text: 'שער שלישי', index: 9, level: 1 },
    { text: 'פרק א', index: 10, level: 2 },
    { text: 'פרק ב', index: 12, level: 2 },
  ];
  const meta = { type: 'text', toc, lineCount: 15 };
  assert.deepEqual(SD.partsOf(meta, 'level:2').map((x) => x.label), ['שער ראשון', 'שער שני', 'שער שלישי']);
  assert.deepEqual(SD.partsOf(meta, 'level:1'), []);
  const skipSecond = { meta, unitKey: 'level:2', range: { spans: [[1, 6], [9, null]] } };
  assert.deepEqual(SD.bookUnits(skipSecond).map((u) => u.index), [2, 4, 10, 12]);
  const cut = { meta, unitKey: 'level:2', range: { spans: [[1, 6], [9, null]], from: 4, to: 12 } };
  assert.deepEqual(SD.bookUnits(cut).map((u) => u.index), [4, 10]);
});

test('mishna: chapters to pick when dividing by mishnayot, only from-to when dividing by chapters', () => {
  const toc = [
    { text: 'משנה חלה', index: 0, level: 0 },
    { text: 'פרק א', index: 1, level: 1 },
    { text: 'פרק ב', index: 11, level: 1 },
    { text: 'פרק ג', index: 20, level: 1 },
    { text: 'פרק ד', index: 31, level: 1 },
  ];
  const meta = { type: 'text', toc, lineCount: 43, title: 'משנה חלה', categoryPath: '/משנה/סדר זרעים' };
  assert.deepEqual(SD.unitOptions(meta).map((o) => o.key), ['level:1', 'lines']);
  assert.deepEqual(SD.partsOf(meta, 'lines').map((x) => x.label), ['פרק א', 'פרק ב', 'פרק ג', 'פרק ד']);
  assert.deepEqual(SD.partsOf(meta, 'level:1'), []);
  assert.equal(SD.buildUnits(meta, 'lines').length, 38);
});

test('by length: a chapter longer than a day of study is split by its mishnayot', () => {
  const toc = [
    { text: 'משנה חלה', index: 0, level: 0 },
    { text: 'פרק א', index: 1, level: 1 },
    { text: 'פרק ב', index: 8, level: 1 },
  ];
  const meta = { type: 'text', toc, lineCount: 11, title: 'משנה חלה', categoryPath: '/משנה/סדר זרעים' };
  // פרק א: 6 משניות של 100 תווים; פרק ב: 2 משניות של 100.
  const lineChars = [5, 5, 100, 100, 100, 100, 100, 100, 5, 100, 100];
  const book = { meta, unitKey: 'level:1', range: null };
  book.breaks = SD.computeBreaks(book, lineChars, 200);
  assert.deepEqual(book.breaks, [4, 6]);
  assert.deepEqual(SD.bookUnits(book).map((u) => u.label), [
    'פרק א (משניות א׳–ב׳)',
    'פרק א (משניות ג׳–ד׳)',
    'פרק א (משניות ה׳–ו׳)',
    'פרק ב',
  ]);
  assert.deepEqual(SD.measureUnits(meta, 'level:1', lineChars, book.breaks), [205, 200, 200, 205]);
  assert.deepEqual(SD.bookSpans(book), [
    { start: 1, end: 4 },
    { start: 4, end: 6 },
    { start: 6, end: 8 },
    { start: 8, end: 11 },
  ]);
  const days = ['d1', 'd2', 'd3', 'd4'];
  const plan = SD.distribute([0, 1, 2, 3], days, 'spread', [205, 200, 200, 205]);
  assert.equal(plan.size, 4);
});

test('pdf page count inside a compressed object stream', async () => {
  const zlib = require('node:zlib');
  const objects = '2 0 3 40 << /Type /Pages /Kids [3 0 R] /Count 125 >> << /Type /Page /Parent 2 0 R >>';
  const packed = zlib.deflateSync(Buffer.from(objects, 'latin1'));
  const pdf = Buffer.concat([
    Buffer.from('%PDF-1.5\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n4 0 obj\n<< /Type /ObjStm /N 2 /First 8 /Filter /FlateDecode /Length ' + packed.length + ' >>\nstream\r\n', 'latin1'),
    packed,
    Buffer.from('\r\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);
  assert.equal(await SD.pdfPageCount(new Uint8Array(pdf)), 125);
  assert.equal(await SD.pdfPageCount(new Uint8Array(Buffer.from('<< /Type /Pages /Count 7 >>', 'latin1'))), 7);
});

test('whole line highlight range', () => {
  const text = 'בְּרֵאשִׁ֖ית <b>בָּרָא</b> 👨‍👩‍👧';
  const r = SD.wholeLineRange(text);
  assert.equal(r.exactText, text);
  assert.equal(r.end.utf16, text.length);
  assert.equal(r.end.codePoint, Array.from(text).length);
  assert.ok(r.end.grapheme < r.end.codePoint);
  assert.equal(SD.wholeLineRange('   '), null);
  assert.equal(SD.wholeLineRange(undefined), null);
  assert.equal(SD.wholeLineRange('א'.repeat(12000)).end.grapheme, 10000);
});

test('portion lines follow unit spans', () => {
  const book = { unitKey: 'level:1', meta: { type: 'text', lineCount: 30, toc: [
    { text: 'פרק א', index: 0, level: 1 }, { text: 'פרק ב', index: 10, level: 1 }, { text: 'פרק ג', index: 20, level: 1 },
  ] } };
  assert.deepEqual(SD.portionLines(book, [[1, 1]]), [[10, 20]]);
  assert.deepEqual(SD.portionLines(book, [[0, 2]]), [[0, 30]]);
  assert.deepEqual(SD.portionLines(book, [[5, 5]]), []);
  assert.deepEqual(SD.portionLines({ ...book, range: { start: 10, end: null } }, [[0, 0]]), [[10, 20]]);
});

test('accent colors stay readable in light and dark themes', () => {
  require('../js/accent.js');
  assert.equal(SD.accentColors(null, '#ffffff', false), null);
  assert.equal(SD.accentColors('red', '#ffffff', false), null);
  for (const [, hex] of SD.ACCENTS) {
    for (const [surface, dark] of [['#fffbfe', false], ['#1c1b1f', true]]) {
      const v = SD.accentColors(hex, surface, dark);
      assert.match(v['--color-primary'], /^#[0-9a-f]{6}$/);
      assert.ok(SD.contrast(v['--color-primary'], v['--color-on-primary']) >= 3, hex + ' on-primary ' + dark);
      assert.ok(SD.contrast(v['--color-secondary-container'], v['--color-on-secondary-container']) >= 4.5, hex + ' container ' + dark);
      assert.ok(SD.contrast(v['--color-primary'], surface) >= 3, hex + ' primary on surface ' + dark);
    }
  }
});
