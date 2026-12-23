// ממשק התוסף: סרגל תוכניות, לוח חודשי, וחיבור ל-host (ספרייה, קורא, התראות, לוח).
(function () {
  const SD = window.SD;
  const STORAGE_KEY = 'state';
  const PLUGIN_KEY = 'study-divider';

  let state = defaultState();
  let permissions = [];
  let selected = null; // id של תוכנית, או 'all'
  let viewIso = SD.todayIso();
  let mode = 'list'; // 'list' | 'edit'
  let tab = 'plans'; // 'plans' | 'plan' (תיאור תוכנית בתוך לשונית התוכניות) | 'settings'
  let scrollToToday = false;
  let editor = null;
  let catalog = null; // null = עוד לא נטען, false = לא זמין
  let catalogLoading = null;
  const unitsCache = new Map();

  const $ = (sel, rootEl = document) => rootEl.querySelector(sel);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const icon = (id) => '<svg class="icon" aria-hidden="true"><use href="#' + id + '" /></svg>';
  const today = () => SD.todayIso();

  function defaultState() {
    return {
      schemaVersion: 1,
      plans: [],
      settings: {
        reminder: { enabled: false, time: '20:00' },
        publishCalendar: false,
        diaspora: false,
      },
    };
  }

  // ── host ──────────────────────────────────────────────────────────

  async function callRaw(method, payload) {
    try {
      let res = await Otzaria.call(method, payload);
      for (let i = 0; i < 3 && res && res.error && res.error.code === 'error.rate_limited'; i++) {
        await sleep(60 * (i + 1));
        res = await Otzaria.call(method, payload);
      }
      return res || { success: false, error: { code: 'error.unknown' } };
    } catch (e) {
      return { success: false, error: { code: 'error.exception', message: String(e) } };
    }
  }

  async function call(method, payload) {
    const res = await callRaw(method, payload);
    if (!res.success) {
      console.warn('[study-divider]', method, res.error);
      return undefined;
    }
    return res.data;
  }

  const has = (perm) => permissions.includes(perm);
  const showError = (message) => call('ui.showError', { message });
  const showSuccess = (message) => call('ui.showSuccess', { message });

  async function load() {
    const saved = await call('storage.get', { key: STORAGE_KEY });
    if (saved && saved.schemaVersion === 1) {
      state = Object.assign(defaultState(), saved);
      state.settings = Object.assign(defaultState().settings, saved.settings || {});
    }
    if (state.plans.length) {
      selected = state.plans[0].id;
    }
  }

  // בלי השהיה: טאב שהוסתר מושהה מיד, וטיימר שלו לא היה רץ עד החזרה אליו.
  async function save() {
    await call('storage.set', { key: STORAGE_KEY, value: state });
    syncReminders();
    syncCalendar();
  }

  // ── עזרים לתוכנית ─────────────────────────────────────────────────

  const diaspora = () => !!state.settings.diaspora;
  const planById = (id) => state.plans.find((p) => p.id === id);
  const shownPlans = () => (selected === 'all' ? state.plans : state.plans.filter((p) => p.id === selected));

  function unitsOf(plan, book) {
    const k = plan.id + ':' + book.key;
    if (!unitsCache.has(k)) unitsCache.set(k, SD.bookUnits(book));
    return unitsCache.get(k);
  }

  function bookTitle(book) {
    return book.range ? book.title + ' (' + book.range.label + ')' : book.title;
  }

  function planTitle(plan) {
    return plan.books.map(bookTitle).join(' + ');
  }

  function describe(plan, book, entry, short) {
    return SD.describeRanges(unitsOf(plan, book), entry.r, short);
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // ── ספרייה ────────────────────────────────────────────────────────

  function flattenTree(node, out) {
    (node.books || []).forEach((b) => {
      if (b.type === 'external') return;
      out.push({
        bookUid: b.bookUid,
        id: b.id,
        bookId: b.bookId,
        title: b.title || b.bookId,
        type: b.type || 'text',
        source: b.source,
        categoryPath: node.path || '',
      });
    });
    (node.categories || []).forEach((c) => flattenTree(c, out));
    return out;
  }

  function loadCatalog() {
    if (catalogLoading) return catalogLoading;
    catalogLoading = (async () => {
      const tree = await call('library.getTree', { includeBooks: true });
      catalog = tree ? flattenTree(tree, []) : false;
      return catalog;
    })();
    return catalogLoading;
  }

  const normalize = (s) =>
    String(s || '')
      .replace(/["'״׳,.\-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  async function searchBooks(query) {
    const q = normalize(query);
    if (q.length < 2) return [];
    await loadCatalog();
    if (catalog) {
      const words = q.split(' ');
      return catalog
        .filter((b) => {
          const t = normalize(b.title);
          return words.every((w) => t.includes(w));
        })
        .sort((a, b) => {
          const sa = normalize(a.title).startsWith(q) ? 0 : 1;
          const sb = normalize(b.title).startsWith(q) ? 0 : 1;
          return sa - sb || a.title.length - b.title.length;
        })
        .slice(0, 40);
    }
    const found = (await call('library.findBooks', { query, limit: 40 })) || [];
    return found.map((b) => ({
      bookUid: b.bookUid,
      id: b.id,
      bookId: b.bookId,
      title: b.title || b.bookId,
      type: b.type || 'text',
      source: b.source,
      categoryPath: b.categoryPath || '',
    }));
  }

  async function countPdfPages(book) {
    const file = await call('library.openBookFile', { bookUid: book.bookUid });
    if (!file || !file.url) return 0;
    try {
      const buf = await (await fetch(file.url)).arrayBuffer();
      return await SD.pdfPageCount(new Uint8Array(buf));
    } catch (e) {
      console.warn('[study-divider] pdf page count', e);
      return 0;
    }
  }

  async function loadMeta(book) {
    if (book.type === 'pdf') {
      return { type: 'pdf', pageCount: await countPdfPages(book), categoryPath: book.categoryPath };
    }
    const id = { bookUid: book.bookUid };
    const [toc, details] = [await call('library.getBookToc', id), await call('library.getBookDetails', id)];
    return {
      type: 'text',
      toc: (toc || []).map((e) => ({ text: String(e.text || ''), index: e.index, level: e.level })),
      lineCount: (details && details.lineCount) || 0,
      categoryPath: (details && (details.categoryPath || details.libraryPath)) || book.categoryPath,
    };
  }

  // ── פתיחת ספר ────────────────────────────────────────────────────

  // ספר שכבר פתוח בטאב: עוברים אליו וגוללים, במקום לפתוח טאב כפול.
  async function focusOpenTab(book, sectionIndex) {
    const state = await call('reader.getCurrentState');
    const tabs = (state && state.openTabs) || [];
    const sameBook = (t) =>
      book.bookUid && t.bookUid
        ? t.bookUid === book.bookUid
        : t.type === book.type && t.bookId === (book.bookId || book.title);
    const index = tabs.findIndex((t) => !t.toolId && sameBook(t));
    if (index < 0) return false;
    if (!(await call('reader.activateTab', { index }))) return false;
    // קורא PDF שלא הוצג עד עכשיו עדיין לא מוכן לגלילה מיד אחרי המעבר.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (await call('reader.scrollToSection', { sectionIndex })) return true;
      await sleep(150);
    }
    return false;
  }

  async function openPortion(plan, book, entry) {
    if (!has('reader.open')) return showError('פתיחת ספרים לא אושרה לתוסף בהגדרות התוספים');
    const unit = unitsOf(plan, book)[entry.r[0][0]];
    if (!unit) return;
    // לפני המעבר לספר: טאב התוסף מושהה כשהוא מוסתר, וב-Windows ה-JS שלו קופא.
    await highlightPortion(plan, book, entry);
    if (!(await focusOpenTab(book, unit.index))) {
      let ok = await call('reader.openBook', { bookUid: book.bookUid, index: unit.index });
      if (!ok) ok = await call('reader.openBook', { bookId: book.bookId || book.title, type: book.type, index: unit.index });
      if (!ok) return showError('הספר "' + book.title + '" לא נמצא בספרייה');
    }
  }

  // ── הדגשת השיעור בספר ────────────────────────────────────────────

  let highlightRun = 0;
  let highlighted = null; // השיעור שמודגש כרגע

  async function clearPortionHighlight() {
    highlightRun++;
    highlighted = null;
    if (has('reader.highlight')) await call('reader.clearAllHighlights', {});
  }

  async function highlightPortion(plan, book, entry) {
    if (book.type === 'pdf' || !has('reader.highlight')) return;
    await clearPortionHighlight();
    const run = highlightRun;
    highlighted = entry;
    const bookId = book.bookId || book.title;
    const css = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim();
    const style = { backgroundColor: /^#[0-9a-f]{6}$/i.test(css) ? css : '#6750a4', opacity: 0.18 };
    const lines = [];
    for (const [start, end] of SD.portionLines(book, entry.r)) for (let i = start; i < end; i++) lines.push(i);
    let next = 0;
    const worker = async () => {
      while (next < lines.length && run === highlightRun) {
        const sectionIndex = lines[next++];
        const map = await call('reader.getSectionTextMap', { bookId, bookUid: book.bookUid, sectionIndex, layer: 'source' });
        const range = SD.wholeLineRange(map && map.sourceText);
        if (!range || run !== highlightRun) continue;
        await call('reader.setHighlight', { highlightId: 'portion-' + sectionIndex, bookId, bookUid: book.bookUid, sectionIndex, range, style });
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }

  // ── דיאלוג בחירה ─────────────────────────────────────────────────

  function choose(title, bodyHtml, options) {
    const dlg = $('#choice-dialog');
    $('#choice-title').textContent = title;
    $('#choice-body').innerHTML = bodyHtml;
    const actions = $('#choice-actions');
    actions.innerHTML = '';
    return new Promise((resolve) => {
      const finish = (value) => {
        dlg.close();
        resolve(value);
      };
      options.forEach((o) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn ' + (o.primary ? 'btn-primary' : o.ghost ? 'btn-ghost' : '');
        btn.innerHTML = o.html;
        btn.addEventListener('click', () => finish(o.value));
        actions.appendChild(btn);
      });
      dlg.onclose = () => resolve(null);
      dlg.showModal();
    });
  }

  /** כשיש פחות יחידות מימים: שואל אם להתחיל מיד או לפזר עד הסיום. */
  async function askSparse(plan, fromIso) {
    const caps = SD.capacity(plan, fromIso, diaspora()).filter((c) => c.units > 0 && c.units < c.days);
    if (!caps.length) return 'spread';
    const days = SD.studyDays(plan, fromIso, diaspora());
    const longest = Math.max(...caps.map((c) => c.units));
    const finishEarly = days[longest - 1];
    const lines = caps
      .map(
        (c) =>
          '<li>ב<b>' + esc(bookTitle(c.book)) + '</b> יש ' + c.units + ' ' + esc(c.book.unitLabel) +
          ', ועד תאריך הסיום יש ' + c.days + ' ימי לימוד.</li>',
      )
      .join('');
    return choose(
      'יש פחות לימוד מימים',
      '<ul class="summary-list">' + lines + '</ul><p>איך לחלק?</p>',
      [
        {
          value: 'early',
          primary: true,
          html:
            '<span><b>להתחיל ללמוד היום</b> — ' + esc(caps[0].book.singular) + ' בכל יום, ותסיימו עד ' +
            esc(SD.formatHeb(finishEarly)) + '</span>',
        },
        {
          value: 'spread',
          html:
            '<span><b>לפזר עד תאריך הסיום</b> — לומדים רק בחלק מהימים, ומסיימים עד ' +
            esc(SD.formatHeb(plan.endDate)) + '</span>',
        },
        { value: null, ghost: true, html: 'ביטול' },
      ],
    );
  }

  // ── פעולות ───────────────────────────────────────────────────────

  async function toggleDone(plan, iso, bookKey, checked) {
    const e = plan.days[iso] && plan.days[iso][bookKey];
    if (!e) return;
    e.done = checked;
    if (checked && e === highlighted) clearPortionHighlight();
    await save();
    render();
    if (!checked) return;
    const missed = SD.missedDays(plan, iso, today());
    if (!missed.length) return;
    const names = missed.slice(0, 3).map((d) => SD.formatHeb(d, false)).join(', ') + (missed.length > 3 ? ' ועוד' : '');
    const res = await call('ui.showConfirm', {
      title: 'לחלק מחדש?',
      content:
        'בימים ' + names + ' לא סומן שלמדתם. לחלק מחדש את מה שלא נלמד, כך שתסיימו עד ' +
        SD.formatHeb(plan.endDate) + '?',
    });
    if (res && res.confirmed) {
      const stuck = SD.rebalance(plan, today(), diaspora());
      if (stuck.length) showError('אין עוד ימי לימוד עד תאריך הסיום. אפשר להאריך את תאריך הסיום בעריכת התוכנית.');
      else showSuccess('הלימוד חולק מחדש עד ' + SD.formatHeb(plan.endDate));
    } else {
      plan.ackMissed = [...new Set([...(plan.ackMissed || []), ...missed])];
    }
    await save();
    render();
  }

  async function rebalanceNow(plan) {
    const stuck = SD.rebalance(plan, today(), diaspora());
    if (stuck.length) showError('אין עוד ימי לימוד עד תאריך הסיום. אפשר להאריך את תאריך הסיום בעריכת התוכנית.');
    else showSuccess('הלימוד חולק מחדש עד ' + SD.formatHeb(plan.endDate));
    await save();
    render();
  }

  async function toggleDayOff(plan, iso) {
    if (iso < today()) return showError('אי אפשר לשנות יום שכבר עבר');
    const day = plan.days[iso] || {};
    if (Object.values(day).some((e) => e.done)) return showError('ביום הזה כבר סומן לימוד');
    const off = new Set(plan.offDates || []);
    if (off.has(iso)) off.delete(iso);
    else off.add(iso);
    plan.offDates = [...off];
    const stuck = SD.rebalance(plan, today(), diaspora());
    if (stuck.length) showError('לא נשארו ימי לימוד עד תאריך הסיום');
    await save();
    render();
  }

  async function deletePlan(plan) {
    const res = await call('ui.showConfirm', {
      title: 'מחיקת תוכנית',
      content: 'למחוק את התוכנית "' + planTitle(plan) + '" ואת כל הסימונים שבה?',
    });
    if (!res || !res.confirmed) return;
    state.plans = state.plans.filter((p) => p !== plan);
    selected = state.plans.length ? state.plans[0].id : null;
    tab = 'plans';
    await save();
    render();
  }

  function dropBookEntries(plan) {
    const keys = new Set(plan.books.map((b) => b.key));
    Object.keys(plan.days).forEach((iso) => {
      Object.keys(plan.days[iso]).forEach((k) => {
        if (!keys.has(k)) delete plan.days[iso][k];
      });
      if (!Object.keys(plan.days[iso]).length) delete plan.days[iso];
    });
  }

  async function removeBook(plan, key) {
    const book = plan.books.find((b) => b.key === key);
    if (!book) return;
    if (plan.books.length === 1) return deletePlan(plan);
    const res = await call('ui.showConfirm', {
      title: 'הסרת ספר',
      content: 'להסיר את "' + book.title + '" מהתוכנית? שאר הספרים יישארו כמו שהם.',
    });
    if (!res || !res.confirmed) return;
    plan.books = plan.books.filter((b) => b !== book);
    dropBookEntries(plan);
    unitsCache.clear();
    await save();
    render();
  }

  // ── עורך תוכנית ──────────────────────────────────────────────────

  /** ספר שכבר בתוכנית: היחידה קבועה, אבל אפשר לשנות את החלק שנבחר. */
  function lockedEditorBook(b) {
    const book = Object.assign({}, b, { locked: true });
    setBookParts(book);
    book.excl = [];
    book.fromPos = 0;
    book.toPos = null;
    if (b.range) {
      const all = SD.buildUnits(b.meta, b.unitKey);
      book.excl = book.parts
        .map((x, j) => j)
        .filter((j) => !all.some((u) => partHas(book.parts[j], u.index) && SD.inRange(b.range, u.index)));
      const list = partUnits(book);
      const first = list.findIndex((u) => SD.inRange(b.range, u.index));
      if (first >= 0) {
        book.fromPos = first;
        book.toPos = list.length - 1 - [...list].reverse().findIndex((u) => SD.inRange(b.range, u.index));
      }
    }
    return book;
  }

  function startEditor(plan, focusSearch) {
    const start = today();
    editor = plan
      ? {
          planId: plan.id,
          books: plan.books.map(lockedEditorBook),
          byLength: !!plan.byLength,
          startDate: plan.startDate,
          endDate: plan.endDate,
          allDays: plan.allDays,
          weekdays: plan.weekdays.slice(),
          skipYomTov: plan.skipYomTov,
          query: '',
          results: [],
        }
      : {
          planId: null,
          books: [],
          byLength: false,
          startDate: start,
          endDate: SD.addDays(start, 29),
          allDays: true,
          weekdays: [true, true, true, true, true, true, false],
          skipYomTov: true,
          query: '',
          results: [],
        };
    mode = 'edit';
    render();
    if (!plan || focusSearch) {
      loadCatalog();
      const input = $('#ed-search');
      if (input) input.focus({ preventScroll: true });
    }
  }

  function editorPlanShape() {
    return {
      id: 'draft',
      startDate: editor.startDate,
      endDate: editor.endDate,
      allDays: editor.allDays,
      weekdays: editor.weekdays,
      skipYomTov: editor.skipYomTov,
      offDates: editor.planId ? planById(editor.planId).offDates || [] : [],
      books: [],
      days: {},
    };
  }

  async function addBook(result) {
    if (editor.books.some((b) => b.bookUid === result.bookUid)) return;
    const book = Object.assign({}, result, { key: newId(), loading: true });
    editor.books.push(book);
    editor.query = '';
    editor.results = [];
    renderSidebar();
    book.meta = await loadMeta(result);
    book.loading = false;
    book.options = SD.unitOptions(book.meta);
    // ברירת המחדל היא הרמה המפורטת בתוכן העניינים (פרקים ולא שערים).
    const levelOf = (o) => (/^(level|daf):/.test(o.key) ? Number(o.key.split(':')[1]) : -1);
    const deepest = book.options.slice().sort((a, b) => levelOf(b) - levelOf(a))[0];
    if (deepest) setBookUnit(book, deepest.key);
    renderSidebar();
  }

  function setBookUnit(book, key) {
    const opt = book.options.find((o) => o.key === key);
    book.unitKey = key;
    book.unitLabel = opt ? opt.label : '';
    book.singular = opt ? opt.singular : '';
    setBookParts(book);
    book.unitWeights = null;
    book.excl = [];
    book.fromPos = 0;
    book.toPos = null;
    setBookRange(book);
  }

  const MAX_UNIT_CHIPS = 60;

  /** מה בוחרים לכלול: החלקים שמעל היחידה, ובלעדיהם (עד 60) היחידות עצמן, כמו פרקים במשנה. */
  function setBookParts(book) {
    book.parts = SD.partsOf(book.meta, book.unitKey);
    book.ownParts = false;
    if (book.parts.length) return;
    const units = SD.buildUnits(book.meta, book.unitKey);
    if (units.length < 2 || units.length > MAX_UNIT_CHIPS) return;
    book.ownParts = true;
    book.parts = units.map((u, i) => ({ start: u.index, end: units[i + 1] ? units[i + 1].index : null, label: u.label, depth: 0 }));
  }

  const partHas = (part, idx) => idx >= part.start && (part.end == null || idx < part.end);

  /** הקטעים שבחלקים הנכללים; מה שלפני החלק הראשון תמיד נכלל. */
  function includedSpans(book) {
    const ex = new Set(book.excl || []);
    const spans = book.parts.filter((x, j) => !ex.has(j)).map((x) => [x.start, x.end]);
    if (book.parts.length && book.parts[0].start > 0) spans.unshift([0, book.parts[0].start]);
    return spans;
  }

  /** היחידות שבחלקים שנבחרו, לפני הגבלת ההתחלה והסוף. */
  function partUnits(book) {
    const units = SD.buildUnits(book.meta, book.unitKey);
    if (!book.parts || !(book.excl || []).length) return units;
    const r = { spans: includedSpans(book) };
    return units.filter((u) => SD.inRange(r, u.index));
  }

  function setBookRange(book) {
    const list = partUnits(book);
    const n = list.length;
    book.fromPos = Math.min(Math.max(book.fromPos || 0, 0), Math.max(n - 1, 0));
    book.toPos = book.toPos == null || book.toPos >= n ? n - 1 : Math.max(book.toPos, book.fromPos);
    const ex = (book.excl || []).length;
    const cutFrom = n > 0 && book.fromPos > 0;
    const cutTo = n > 0 && book.toPos < n - 1;
    if (!ex && !cutFrom && !cutTo) {
      book.range = null;
    } else {
      const labels = [];
      if (ex) {
        const inc = book.parts.filter((x, j) => !book.excl.includes(j));
        const of = book.ownParts ? book.unitLabel : 'חלקים';
        labels.push(inc.length <= 3 ? inc.map((x) => SD.shortHeading(x.label)).join(', ') : inc.length + ' מתוך ' + book.parts.length + ' ' + of);
      }
      if (cutFrom || cutTo) labels.push('מ' + list[book.fromPos].label + ' עד ' + list[book.toPos].label);
      book.range = {
        spans: ex ? includedSpans(book) : null,
        from: cutFrom ? list[book.fromPos].index : null,
        to: cutTo ? list[book.toPos + 1].index : null,
        label: labels.join('; '),
      };
    }
    book.total = SD.bookUnits(book).length;
  }

  /** קבוצות לבחירת יחידה ברשימה ארוכה: לפי החלקים, או כל 100 יחידות. */
  function unitGroups(book, list) {
    if (list.length <= 40) return null;
    let groups = [];
    if (book.parts.length) {
      list.forEach((u, k) => {
        const j = book.parts.findIndex((x) => partHas(x, u.index));
        const last = groups[groups.length - 1];
        if (last && last.j === j) last.to = k;
        else groups.push({ j, from: k, to: k, label: j >= 0 ? book.parts[j].label : u.label });
      });
    }
    if (groups.length < 2) {
      groups = [];
      for (let k = 0; k < list.length; k += 100) {
        const to = Math.min(k + 99, list.length - 1);
        groups.push({ from: k, to, label: list[k].label + ' – ' + list[to].label });
      }
    }
    return groups;
  }

  const stripTags = (t) => t.replace(/<[^>]*>/g, '');

  /** אורך כל שורה בספר בתווים, בלי תגיות. null אם לא הצליח. */
  async function measureLines(book, onProgress) {
    const lens = [];
    let line = '';
    let offset = 0;
    for (let guard = 0; guard < 20000; guard++) {
      const chunk = await call('library.getBookContent', { bookUid: book.bookUid, offset, limit: 5000 });
      if (typeof chunk !== 'string') return null;
      const parts = chunk.split('\n');
      line += parts[0];
      for (let j = 1; j < parts.length; j++) {
        lens.push(stripTags(line).length);
        line = parts[j];
      }
      offset += chunk.length;
      if (chunk.length < 5000) break;
      if (guard % 20 === 0) onProgress(offset);
    }
    lens.push(stripTags(line).length);
    // ספירה שלא תואמת את מספר השורות תשייך אורכים לשורות הלא נכונות.
    const expected = book.meta.lineCount;
    return expected && Math.abs(lens.length - expected) > 2 ? null : lens;
  }

  /** מודד את הספרים, ומפצל יחידה ארוכה מהלימוד היומי (dayCount ימים) לכמה ימים. */
  async function measureBooks(books, dayCount) {
    for (const b of books) {
      if (b.type !== 'pdf' && !b.lineChars) {
        editor.measuring = b.title;
        renderSidebar();
        b.lineChars = await measureLines(b, (chars) => {
          editor.measuring = b.title + ' · ' + Math.round(chars / 1000) + ' אלף תווים';
          renderSidebar();
        });
        if (!b.lineChars) showError('לא הצלחתי למדוד את "' + b.title + '". החלוקה תהיה לפי מספר השורות.');
      }
      const whole = Object.assign({}, b, { breaks: null });
      const weights = b.lineChars ? b.lineChars : null;
      const total = weights ? SD.bookSpans(whole).reduce((sum, x) => {
        for (let l = x.start; l < x.end; l++) sum += weights[l] || 0;
        return sum;
      }, 0) : 0;
      b.breaks = SD.computeBreaks(b, b.lineChars, total / Math.max(dayCount, 1));
      b.unitWeights = SD.measureUnits(b.meta, b.unitKey, b.lineChars, b.breaks);
      b.total = SD.bookUnits(b).length;
    }
    editor.measuring = null;
  }

  /** אחרי שינוי החלק או הפיצול: יחידה שכל הטקסט שלה כבר נלמד באותו יום נשארת מסומנת. */
  function remapDone(plan, oldBook, newBook) {
    const oldSpans = SD.bookSpans(oldBook);
    const newSpans = SD.bookSpans(newBook);
    Object.keys(plan.days).forEach((iso) => {
      const e = plan.days[iso][newBook.key];
      if (!e || !e.done) return;
      const learned = [];
      e.r.forEach(([a, b]) => {
        for (let p = a; p <= b; p++) if (oldSpans[p]) learned.push(oldSpans[p]);
      });
      const covered = (x) => {
        let at = x.start;
        for (const y of learned.slice().sort((m, n) => m.start - n.start)) if (y.start <= at && y.end > at) at = y.end;
        return at >= x.end;
      };
      const pos = [];
      newSpans.forEach((x, q) => {
        if (covered(x)) pos.push(q);
      });
      if (pos.length) e.r = SD.toRanges(pos);
      else delete plan.days[iso][newBook.key];
      if (!Object.keys(plan.days[iso]).length) delete plan.days[iso];
    });
  }

  async function submitEditor() {
    if (editor.measuring) return;
    const books = editor.books.filter((b) => !b.loading);
    if (!books.length) return showError('בחרו לפחות ספר אחד');
    const bad = books.find((b) => !b.total);
    if (bad) return showError('לא ניתן לחלק את "' + bad.title + '"');
    if (editor.endDate < editor.startDate) return showError('תאריך הסיום לפני תאריך ההתחלה');
    if (editor.endDate < today()) return showError('תאריך הסיום כבר עבר');

    const existing = editor.planId ? planById(editor.planId) : null;
    const plan = existing ? JSON.parse(JSON.stringify(existing)) : { id: newId(), days: {}, ackMissed: [], offDates: [] };
    Object.assign(plan, {
      startDate: editor.startDate,
      endDate: editor.endDate,
      allDays: editor.allDays,
      weekdays: editor.weekdays.slice(),
      skipYomTov: editor.skipYomTov,
      byLength: editor.byLength,
    });
    if (editor.byLength) {
      await measureBooks(books, SD.studyDays(plan, plan.startDate, diaspora()).length);
      renderSidebar();
    } else {
      books.forEach((b) => {
        b.breaks = null;
        b.unitWeights = null;
        b.total = SD.bookUnits(b).length;
      });
    }
    {
      plan.books = books.map((b) => ({
        key: b.key,
        bookUid: b.bookUid,
        id: b.id,
        bookId: b.bookId,
        title: b.title,
        type: b.type,
        unitKey: b.unitKey,
        unitLabel: b.unitLabel,
        singular: b.singular,
        total: b.total,
        meta: b.meta,
        range: b.range || null,
        breaks: b.breaks || null,
        unitWeights: b.unitWeights || null,
      }));
      dropBookEntries(plan);
      if (existing) {
        plan.books.forEach((nb) => {
          const ob = existing.books.find((x) => x.key === nb.key);
          const shape = (x) => JSON.stringify([x.range || null, x.breaks || null]);
          if (ob && shape(ob) !== shape(nb)) remapDone(plan, ob, nb);
        });
      }
    }
    const fromIso = existing && today() > plan.startDate ? today() : plan.startDate;
    if (!SD.studyDays(plan, fromIso, diaspora()).length) return showError('אין אף יום לימוד בין התאריכים שנבחרו');

    const sparse = await askSparse(plan, fromIso);
    if (!sparse) return;
    plan.sparse = sparse;
    SD.rebalance(plan, fromIso, diaspora());

    if (existing) state.plans[state.plans.indexOf(existing)] = plan;
    else state.plans.push(plan);
    unitsCache.clear();
    selected = plan.id;
    viewIso = plan.startDate > today() ? plan.startDate : today();
    mode = 'list';
    tab = 'plan';
    scrollToToday = true;
    editor = null;
    await save();
    render();
    showSuccess(existing ? 'התוכנית עודכנה' : 'הלימוד חולק עד ' + SD.formatHeb(plan.endDate));
  }

  // ── רינדור: סרגל ─────────────────────────────────────────────────

  function render() {
    renderSidebar();
    renderCalendar();
    const plans = shownPlans();
    $('#subtitle').textContent =
      plans.length === 1
        ? planTitle(plans[0]) + ' · סיום ' + SD.formatHeb(plans[0].endDate)
        : plans.length
          ? 'כל התוכניות'
          : 'לוח לימוד לפי תאריך סיום';
  }

  const TABS = [
    ['plans', 'i-list', 'התוכניות'],
    ['new', 'i-plus', 'תוכנית חדשה'],
    ['settings', 'i-settings', 'הגדרות'],
  ];

  function renderSidebar() {
    const sb = $('#sidebar');
    const view = mode === 'edit' ? 'edit' : tab;
    const old = $('.panel-scroll', sb);
    const keepScroll = old && sb.dataset.view === view ? old.scrollTop : 0;
    if (mode !== 'edit' && tab === 'plan' && !planById(selected)) tab = 'plans';
    sb.dataset.view = view;
    sb.innerHTML =
      tabsHtml() +
      '<div class="panel-scroll">' +
      (mode === 'edit' ? editorHtml() : tab === 'plan' ? planHtml(planById(selected)) : tab === 'settings' ? settingsHtml() : listHtml()) +
      '</div>';
    const scroll = $('.panel-scroll', sb);
    scroll.scrollTop = keepScroll;
    if (scrollToToday) {
      scrollToToday = false;
      // scrollIntoView גולל גם את המסמך ומסתיר את הפס העליון, לכן גוללים רק את הרשימה.
      const row = $('.sched-today', sb) || $('.sched-next', sb);
      const list = $('.sched', sb);
      if (row && list) list.scrollTop = row.offsetTop - list.offsetTop - list.clientHeight / 3;
    }
  }

  function activeTab() {
    if (mode === 'edit') return editor.planId ? null : 'new';
    return tab === 'plan' ? 'plans' : tab;
  }

  function tabsHtml() {
    return (
      '<div class="panel-tabs" role="tablist" aria-label="תצוגת הסרגל">' +
      TABS.map(
        ([key, ic, label]) =>
          '<button type="button" role="tab" class="panel-tab" data-tab="' + key + '" aria-selected="' + (activeTab() === key) + '">' + icon(ic) +
          '<span>' + label + '</span></button>',
      ).join('') +
      '</div>'
    );
  }

  function bookDone(plan, key) {
    let n = 0;
    Object.values(plan.days).forEach((day) => {
      if (day[key] && day[key].done) n += SD.countRanges(day[key].r);
    });
    return n;
  }

  function listHtml() {
    const plans = state.plans
      .map((p) => {
        const prog = SD.progress(p);
        const todayEntries = p.books
          .map((b) => {
            const e = p.days[today()] && p.days[today()][b.key];
            return e ? (p.books.length > 1 ? b.title + ': ' : '') + describe(p, b, e) : null;
          })
          .filter(Boolean);
        return (
          '<div class="card card-interactive plan-card" tabindex="0" role="button" data-select="' + p.id + '" aria-selected="' +
          (selected === p.id) + '">' +
          '<p class="card-title">' + esc(planTitle(p)) + '</p>' +
          '<p class="card-meta">לפי ' + esc(p.books.map((b) => b.unitLabel).join(', ')) + ' · סיום ' + esc(SD.formatHeb(p.endDate)) + '</p>' +
          progressHtml(prog.percent) +
          '<p class="card-meta">' + prog.percent + '% נלמד' + (todayEntries.length ? ' · היום: ' + esc(todayEntries.join('; ')) : '') + '</p>' +
          '<div class="plan-card-actions">' +
          '<button type="button" class="btn btn-icon btn-ghost" data-edit="' + p.id + '" title="עריכת התוכנית" aria-label="עריכת התוכנית">' + icon('i-edit') + '</button>' +
          '<button type="button" class="btn btn-icon btn-ghost" data-delete="' + p.id + '" title="מחיקת התוכנית" aria-label="מחיקת התוכנית">' + icon('i-trash') + '</button>' +
          '</div></div>'
        );
      })
      .join('');
    return (
      '<section class="stack">' +
      (state.plans.length
        ? plans
        : '<p class="section-note">עדיין אין תוכנית. לחצו על "תוכנית חדשה", בחרו ספר ותאריך סיום, והלימוד יחולק לימים.</p>') +
      (state.plans.length > 1
        ? '<button type="button" class="chip chip-filter" data-select="all" aria-pressed="' + (selected === 'all') + '">הצגת כל התוכניות יחד בלוח</button>'
        : '') +
      '</section>'
    );
  }

  function progressHtml(percent) {
    return (
      '<div class="progress" role="progressbar" aria-valuenow="' + percent + '" aria-valuemin="0" aria-valuemax="100">' +
      '<div class="progress-fill" style="width:' + percent + '%"></div></div>'
    );
  }

  function studyDaysText(p) {
    if (p.allDays) return 'כל הימים';
    const names = SD.WEEKDAYS_SHORT.filter((_, i) => p.weekdays[i]);
    return names.length === 7 ? 'כל הימים' : names.join(', ');
  }

  /** פס פיגור: ימים שעברו ולא סומנו, עם חלוקה מחדש של מה שנשאר. */
  function behindHtml(p, t) {
    const n = Object.keys(p.days).filter((iso) => iso < t && Object.values(p.days[iso]).some((e) => !e.done)).length;
    if (!n) return '';
    return (
      '<div class="banner banner-warning behind">' + icon('i-info') +
      '<div class="banner-text"><p class="banner-title">' + (n === 1 ? 'פיגור של יום אחד' : 'פיגור של ' + n + ' ימים') + '</p>' +
      '<p class="banner-body">אפשר לחלק מחדש את מה שלא נלמד, כדי לסיים עד ' + esc(SD.formatHeb(p.endDate)) + '.</p>' +
      '<button type="button" class="btn behind-action" data-rebalance="' + p.id + '">חלוקה מחדש</button></div></div>'
    );
  }

  /** תיאור התוכנית (נפתח בלחיצה עליה ברשימה): פרטים, ספרים וסדר הלימוד יום אחר יום. */
  function planHtml(p) {
    const prog = SD.progress(p);
    const t = today();
    const books = p.books
      .map((b) => {
        const done = bookDone(p, b.key);
        return (
          '<div class="list-row book-row"><div class="list-row-main"><p class="list-row-title">' + esc(bookTitle(b)) + '</p>' +
          '<p class="list-row-meta">לפי ' + esc(b.unitLabel) + (b.breaks ? ', פרקים ארוכים פוצלו לפי אורך' : '') + ' · ' + done + ' מתוך ' + b.total + ' ' + (b.breaks ? 'חלקים' : '') + ' נלמדו</p></div>' +
          '<button type="button" class="btn btn-icon btn-ghost" data-remove-book="' + p.id + '|' + b.key + '" title="הסרת הספר מהתוכנית" aria-label="הסרת ' +
          esc(b.title) + ' מהתוכנית">' + icon('i-close') + '</button></div>'
        );
      })
      .join('');
    const details = [
      ['התחלה', SD.formatHeb(p.startDate)],
      ['סיום', SD.formatHeb(p.endDate)],
      ['ימי לימוד', studyDaysText(p) + (p.skipYomTov ? ', בלי ימים טובים' : '')],
    ];
    if ((p.offDates || []).length) details.push(['ימים שבוטלו', String(p.offDates.length)]);
    const isos = Object.keys(p.days).sort();
    const next = isos.find((iso) => iso >= t);
    const rows = isos
      .map((iso) => {
        const day = p.days[iso];
        const allDone = p.books.every((b) => !day[b.key] || day[b.key].done);
        const items = p.books
          .filter((b) => day[b.key])
          .map((b) => {
            const e = day[b.key];
            const ref = p.id + '|' + iso + '|' + b.key;
            return (
              '<div class="item' + (e.done ? ' item-done' : '') + '">' +
              '<input type="checkbox" data-check="' + ref + '"' + (e.done ? ' checked' : '') + ' aria-label="למדתי" title="סימון שלמדתי" />' +
              '<button type="button" class="item-text" data-open="' + ref + '" title="פתיחת הספר במקום הלימוד">' +
              (p.books.length > 1 ? '<span class="item-book">' + esc(b.title) + ':</span> ' : '') + esc(describe(p, b, e)) + '</button></div>'
            );
          })
          .join('');
        const cls = ['sched-row', iso === t ? 'sched-today' : '', iso === next ? 'sched-next' : '', iso < t && !allDone ? 'sched-missed' : '']
          .filter(Boolean)
          .join(' ');
        const h = SD.hebDate(iso);
        return (
          '<div class="' + cls + '"' + (iso === t ? ' aria-current="date"' : '') + '>' +
          '<button type="button" class="sched-date" data-goto="' + iso + '" title="הצגת היום בלוח">' +
          '<span class="sched-day">' + SD.gematria(h.day) + ' ' + SD.monthName(h.month) + '</span>' +
          '<span class="sched-weekday">' + (iso === t ? 'היום' : 'יום ' + SD.WEEKDAYS_SHORT[SD.weekday(iso)]) + '</span></button>' +
          '<div class="items grow">' + items + '</div></div>'
        );
      })
      .join('');
    return (
      '<section class="stack">' +
      '<div class="plan-head">' +
      '<button type="button" class="btn btn-icon btn-ghost" data-act="close-plan" title="חזרה לרשימה" aria-label="חזרה לרשימת התוכניות">' +
      icon('i-back') + '</button>' +
      '<div class="grow"><h2 class="plan-title">' + esc(planTitle(p)) + '</h2>' +
      '<p class="card-meta">' + prog.percent + '% נלמד · ' + prog.done + ' מתוך ' + prog.total + '</p></div></div>' +
      progressHtml(prog.percent) +
      behindHtml(p, t) +
      '<div class="plan-actions">' +
      '<button type="button" class="btn" data-edit="' + p.id + '">' + icon('i-edit') + '<span class="btn-label">עריכה</span></button>' +
      '<button type="button" class="btn" data-add-book="' + p.id + '">' + icon('i-plus') + '<span class="btn-label">הוספת ספר</span></button>' +
      '</div>' +
      '<h3 class="section-title">ספרים</h3><div class="list">' + books + '</div>' +
      '<h3 class="section-title">פרטים</h3><dl class="details">' +
      details.map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' +
      '<h3 class="section-title">סדר הלימוד</h3>' +
      (rows ? '<div class="sched">' + rows + '</div>' : '<p class="section-note">אין ימי לימוד בתוכנית.</p>') +
      '<button type="button" class="btn btn-danger-soft btn-block" data-delete="' + p.id + '">' + icon('i-trash') +
      '<span class="btn-label">מחיקת התוכנית</span></button>' +
      '</section>'
    );
  }

  function settingsHtml() {
    const s = state.settings;
    const notifOk = has('notifications.system');
    const calOk = has('published_data.write');
    return (
      '<section class="stack">' +
      '<h2 class="section-title">תזכורת</h2>' +
      '<label class="check-row"><input type="checkbox" data-setting="reminder"' + (s.reminder.enabled ? ' checked' : '') +
      (notifOk ? '' : ' disabled') + ' /> תזכורת יומית בשעה</label>' +
      '<input class="input" type="time" data-setting="time" value="' + esc(s.reminder.time) + '" aria-label="שעת התזכורת"' +
      (s.reminder.enabled && notifOk ? '' : ' disabled') + ' />' +
      (notifOk ? '' : '<p class="field-help">התראות לא אושרו לתוסף בהגדרות התוספים.</p>') +
      '<h2 class="section-title">תצוגה</h2>' +
      '<label class="check-row"><input type="checkbox" data-setting="calendar"' + (s.publishCalendar ? ' checked' : '') +
      (calOk ? '' : ' disabled') + ' /> להציג את הלימוד בלוח השנה של אוצריא</label>' +
      '<label class="check-row"><input type="checkbox" data-setting="diaspora"' + (s.diaspora ? ' checked' : '') +
      ' /> אני בחוץ לארץ (יום טוב שני)</label>' +
      '<h2 class="section-title">צבע</h2>' +
      '<div class="swatches" role="group" aria-label="צבע התוסף">' +
      '<button type="button" class="chip chip-filter" data-accent="" aria-pressed="' + !s.accent + '">לפי אוצריא</button>' +
      SD.ACCENTS.map(([name, hex]) =>
        '<button type="button" class="swatch" data-accent="' + hex + '" aria-pressed="' + (s.accent === hex) +
        '" title="' + name + '" aria-label="' + name + '" style="background:' + hex + '"></button>',
      ).join('') +
      '</div>' +
      '<label class="check-row">צבע אחר <input type="color" data-setting="accent" value="' + esc(s.accent || '#1565c0') + '" aria-label="בחירת צבע אחר" /></label>' +
      '<h2 class="section-title">גיבוי והעברה</h2>' +
      '<p class="field-help">שומרים את כל התוכניות והסימונים לקובץ. כדי להעביר למחשב אחר, מעתיקים אליו את הקובץ ושם לוחצים על "שחזור מגיבוי".</p>' +
      '<button type="button" class="btn btn-block" data-act="backup">' + icon('i-save') + '<span class="btn-label">שמירת גיבוי לקובץ</span></button>' +
      '<button type="button" class="btn btn-block" data-act="restore">' + icon('i-open') + '<span class="btn-label">שחזור מגיבוי</span></button>' +
      '</section>'
    );
  }

  function datePickerHtml(name, iso) {
    const h = SD.hebDate(iso);
    const curYear = SD.hebDate(today()).year;
    let days = '';
    for (let d = 1; d <= 30; d++) days += '<option value="' + d + '"' + (d === h.day ? ' selected' : '') + '>' + SD.gematria(d) + '</option>';
    const months = SD.monthsOfYear(h.year)
      .map((m) => '<option value="' + m + '"' + (m === h.month ? ' selected' : '') + '>' + SD.monthName(m) + '</option>')
      .join('');
    let years = '';
    for (let y = Math.min(curYear - 1, h.year); y <= Math.max(curYear + 5, h.year); y++) {
      years += '<option value="' + y + '"' + (y === h.year ? ' selected' : '') + '>' + SD.yearName(y) + '</option>';
    }
    return (
      '<div class="date-row" data-date="' + name + '">' +
      '<select class="input" data-part="day" aria-label="יום">' + days + '</select>' +
      '<select class="input" data-part="month" aria-label="חודש">' + months + '</select>' +
      '<select class="input" data-part="year" aria-label="שנה">' + years + '</select>' +
      '</div>' +
      '<p class="field-help">יום ' + SD.WEEKDAYS[SD.weekday(iso)] + ' · ' + SD.gregShort(iso) +
      ' · <a href="#" data-date-today="' + name + '">היום</a></p>'
    );
  }

  function editorHtml() {
    const ed = editor;
    const editing = !!ed.planId;
    const books = ed.books
      .map((b, i) => {
        let body;
        if (b.loading) body = '<div class="row"><div class="spinner spinner-inline"></div><span class="field-help">קורא את מבנה הספר…</span></div>';
        else if (b.locked)
          body =
            '<p class="card-meta">לפי ' + esc(b.unitLabel) + '</p>' + rangeHtml(b, i) +
            (b.total
              ? '<p class="field-help">' + b.total + ' ' + esc(b.unitLabel) + (b.range ? ' בחלק שנבחר' : ' בספר') +
                (b.range ? '. מה שכבר סומן בחלק שנבחר יישאר מסומן.' : '') + '</p>'
              : '<p class="field-error">אין ' + esc(b.unitLabel) + ' בחלק שנבחר.</p>');
        else if (!b.options.length && b.type === 'pdf')
          body =
            '<label class="field"><span class="field-label">לא הצלחתי לספור את עמודי הקובץ. כמה עמודים יש בו?</span>' +
            '<input class="input" type="number" min="1" data-pages="' + i + '" /></label>';
        else if (!b.options.length) body = '<p class="field-error">לא נמצא בספר הזה מבנה שאפשר לחלק לפיו.</p>';
        else
          body =
            '<label class="field"><span class="field-label">לחלק לפי</span><select class="input" data-unit="' + i + '">' +
            b.options.map((o) => '<option value="' + o.key + '"' + (o.key === b.unitKey ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') +
            '</select></label>' + rangeHtml(b, i) +
            (b.total
              ? '<p class="field-help">' + b.total + ' ' + esc(b.unitLabel) + (b.range ? ' בחלק שנבחר' : ' בספר') + '</p>'
              : '<p class="field-error">אין ' + esc(b.unitLabel) + ' בחלק שנבחר. בחרו חלק אחר, או חלוקה אחרת.</p>');
        return (
          '<div class="card card-inset chosen-book"><div class="chosen-head"><p class="card-title grow">' + esc(b.title) + '</p>' +
          '<button type="button" class="btn btn-icon btn-ghost" data-remove="' + i + '" title="הסרת הספר" aria-label="הסרת ' + esc(b.title) + '">' + icon('i-close') + '</button>' +
          '</div>' + body + '</div>'
        );
      })
      .join('');
    const weekdays = SD.WEEKDAYS.map(
      (name, i) =>
        '<button type="button" class="chip chip-filter" data-weekday="' + i + '" aria-pressed="' + !!ed.weekdays[i] + '">' + name + '</button>',
    ).join('');
    return (
      '<section class="stack">' +
      '<div class="plan-head">' +
      '<button type="button" class="btn btn-icon btn-ghost" data-act="cancel" title="חזרה בלי לשמור" aria-label="חזרה בלי לשמור">' +
      icon('i-back') + '</button>' +
      '<h2 class="section-title grow">' + (editing ? 'עריכת תוכנית' : 'תוכנית חדשה') + '</h2></div>' +
      '<div class="step"><h3 class="step-title">1. מה לומדים?</h3>' +
      books +
      '<div class="search" role="search">' + icon('i-search') +
      '<input class="search-input" id="ed-search" type="search" placeholder="' + (ed.books.length ? 'הוספת ספר נוסף…' : 'שם הספר…') +
      '" autocomplete="off" aria-label="חיפוש ספר" value="' + esc(ed.query) + '" /></div><div id="ed-results"></div>' +
      (ed.books.length ? '<p class="field-help">כמה ספרים בתוכנית אחת יחולקו במקביל עד אותו תאריך סיום.</p>' : '') +
      '</div>' +
      '<div class="step"><h3 class="step-title">2. מתי מתחילים?</h3>' + datePickerHtml('startDate', ed.startDate) + '</div>' +
      '<div class="step"><h3 class="step-title">3. עד מתי מסיימים?</h3>' + datePickerHtml('endDate', ed.endDate) + '</div>' +
      '<div class="step"><h3 class="step-title">4. באילו ימים לומדים?</h3>' +
      '<label class="check-row"><input type="checkbox" data-ed="allDays"' + (ed.allDays ? ' checked' : '') + ' /> בכל הימים</label>' +
      (ed.allDays ? '' : '<div class="weekday-chips" role="group" aria-label="ימי לימוד">' + weekdays + '</div>') +
      '<label class="check-row"><input type="checkbox" data-ed="skipYomTov"' + (ed.skipYomTov ? ' checked' : '') + ' /> בלי ימים טובים</label>' +
      '<p class="field-help">אחרי החלוקה אפשר לבטל יום מסוים בלוח, בכפתור שמופיע כשעומדים עם העכבר על היום.</p>' +
      '</div>' +
      '<div class="step"><h3 class="step-title">5. איך לחלק?</h3>' +
      '<label class="check-row"><input type="radio" name="by-length" data-len="0"' + (ed.byLength ? '' : ' checked') +
      ' /> אותו מספר ' + esc(unitWord(ed)) + ' בכל יום</label>' +
      '<label class="check-row"><input type="radio" name="by-length" data-len="1"' + (ed.byLength ? ' checked' : '') +
      ' /> לפי אורך הטקסט: כמות לימוד דומה בכל יום</label>' +
      (ed.byLength
        ? '<p class="field-help">פרק ארוך יקבל יום משלו, וכמה פרקים קצרים יילמדו יחד. בשמירה התוסף מודד את אורך הספר, וזה יכול לקחת כמה שניות.</p>'
        : '') +
      '</div>' +
      summaryHtml() +
      (ed.measuring
        ? '<div class="row"><div class="spinner spinner-inline"></div><span class="field-help">מודד את אורך הספר: ' + esc(ed.measuring) + '…</span></div>'
        : '') +
      '<button type="button" class="btn btn-primary btn-block" data-act="submit"' + (ed.measuring ? ' disabled' : '') + '>' +
      (editing ? 'שמירה וחלוקה מחדש' : 'חלק את הלימוד') + '</button>' +
      '<button type="button" class="btn btn-block" data-act="cancel">ביטול</button>' +
      '</section>'
    );
  }

  function unitWord(ed) {
    const labels = [...new Set(ed.books.filter((b) => b.unitLabel).map((b) => b.unitLabel))];
    return labels.length === 1 ? labels[0] : 'יחידות';
  }

  /** בחירה מתוך הספר: אילו חלקים לכלול, ומאיפה עד איפה. */
  function rangeHtml(b, i) {
    if (!b.meta || !b.unitKey || !b.parts) return '';
    let html = '';
    const ex = new Set(b.excl || []);
    let showChips = true;
    if (b.ownParts) {
      const inc = b.parts.map((x, j) => j).filter((j) => !ex.has(j));
      const from = inc.length ? inc[0] : 0;
      const to = inc.length ? inc[inc.length - 1] : b.parts.length - 1;
      // כשהוצאו יחידות מתוך הטווח, הכפתורים נשארים גלויים כדי שיראו מה הוצא.
      const holes = inc.length && inc.length < to - from + 1;
      showChips = holes || !!b.showChips;
      html += ownPosHtml(b, i, 'from', 'מתחילים מ', from, 0, to) + ownPosHtml(b, i, 'to', 'מסיימים ב (כולל)', to, from, b.parts.length - 1);
      if (!holes)
        html +=
        '<button type="button" class="btn btn-text" data-chips="' + i + '" aria-expanded="' + showChips + '">' +
        (showChips ? 'הסתרת הבחירה של ' : 'בחירת ') + esc(b.unitLabel) + ' בודדים</button>';
    }
    if (b.parts.length && showChips) {
      html +=
        '<div class="field"><span class="field-label">' + (b.ownParts ? 'אילו ' + esc(b.unitLabel) + ' ללמוד' : 'חלקי הספר לכלול') + '</span>' +
        (b.parts.length > 8
          ? '<div class="parts-all"><button type="button" class="btn btn-text" data-parts-all="' + i + '">הכל</button>' +
            '<button type="button" class="btn btn-text" data-parts-none="' + i + '">אף אחד</button></div>'
          : '') +
        '<div class="weekday-chips">' +
        b.parts
          .map(
            (x, j) =>
              '<button type="button" class="chip chip-filter" data-incl="' + i + '|' + j + '" aria-pressed="' + !ex.has(j) + '">' +
              esc(x.label) + '</button>',
          )
          .join('') +
        '</div><p class="field-help">לחיצה מוציאה מהלימוד, ולחיצה נוספת מחזירה.</p></div>';
    }
    const list = partUnits(b);
    if (list.length > 1 && !b.ownParts) {
      html += posHtml(b, i, list, 'from', 'מתחילים מ', b.fromPos, [0, b.toPos]);
      html += posHtml(b, i, list, 'to', 'מסיימים ב (כולל)', b.toPos, [b.fromPos, list.length - 1]);
    } else if (!list.length) {
      html += '<p class="field-help field-error">לא נבחר אף חלק ללימוד.</p>';
    }
    return html;
  }

  /** מ-/עד כשכל יחידה היא כפתור: מה שמחוץ לטווח יוצא מהלימוד, ומה שהוצא בתוכו נשאר בחוץ. */
  function ownPosHtml(b, i, which, title, cur, lo, hi) {
    let opts = '';
    for (let j = lo; j <= hi; j++) opts += '<option value="' + j + '"' + (j === cur ? ' selected' : '') + '>' + esc(b.parts[j].label) + '</option>';
    return (
      '<label class="field"><span class="field-label">' + title + '</span>' +
      '<select class="input" data-own-pos="' + which + '|' + i + '">' + opts + '</select></label>'
    );
  }

  /** בחירת יחידה: ברשימה ארוכה קודם החלק, ואז היחידה שבתוכו. */
  function posHtml(b, i, list, which, title, cur, lim) {
    const groups = unitGroups(b, list);
    let lo = lim[0];
    let hi = lim[1];
    let html = '<div class="field"><span class="field-label">' + title + '</span><div class="pos-pick">';
    if (groups) {
      const gi = Math.max(0, groups.findIndex((g) => cur >= g.from && cur <= g.to));
      html +=
        '<select class="input" aria-label="' + title + ' - חלק" data-pos-group="' + which + '|' + i + '">' +
        groups
          .map((g, k) =>
            g.to < lim[0] || g.from > lim[1] ? '' : '<option value="' + k + '"' + (k === gi ? ' selected' : '') + '>' + esc(g.label) + '</option>',
          )
          .join('') +
        '</select>';
      lo = Math.max(lo, groups[gi].from);
      hi = Math.min(hi, groups[gi].to);
    }
    html += '<select class="input" aria-label="' + title + '" data-pos="' + which + '|' + i + '">';
    for (let k = lo; k <= hi; k++) html += '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + esc(list[k].label) + '</option>';
    return html + '</select></div></div>';
  }

  function summaryHtml() {
    const ready = editor.books.filter((b) => b.total);
    if (!ready.length || editor.endDate < editor.startDate) return '';
    const days = SD.studyDays(editorPlanShape(), editor.startDate, diaspora()).length;
    const items = ready
      .map((b) => {
        const per = days ? b.total / days : 0;
        const perText =
          per >= 1
            ? 'כ-' + (Math.round(per * 10) / 10) + ' ' + esc(b.unitLabel) + ' ליום'
            : 'פחות מ' + esc(b.singular) + ' ליום';
        return '<li>' + esc(bookTitle(b)) + ': ' + b.total + ' ' + esc(b.unitLabel) + ' · ' + perText + '</li>';
      })
      .join('');
    return (
      '<div class="banner">' + icon('i-info') + '<div class="banner-text"><p class="banner-title">' + days + ' ימי לימוד</p>' +
      '<ul class="summary-list banner-body">' + items + '</ul></div></div>'
    );
  }

  function renderResults() {
    const box = $('#ed-results');
    if (!box) return;
    if (!editor.query || normalize(editor.query).length < 2) {
      box.innerHTML = '';
      return;
    }
    if (catalog === null) {
      box.innerHTML = '<div class="row"><div class="spinner spinner-inline"></div><span class="field-help">טוען את רשימת הספרים…</span></div>';
      return;
    }
    if (!editor.results.length) {
      box.innerHTML = '<p class="field-help">לא נמצא ספר בשם הזה.</p>';
      return;
    }
    box.innerHTML =
      '<div class="list results">' +
      editor.results
        .map(
          (b, i) =>
            '<button type="button" class="list-row result-row" data-add="' + i + '"><span class="list-row-title">' + esc(b.title) +
            (b.type === 'pdf' ? ' (PDF)' : '') + '</span><span class="list-row-meta">' +
            esc(b.source === 'user' ? 'ספר אישי' : (b.categoryPath || '').replace(/^\//, '').replace(/\//g, ' › ')) +
            '</span></button>',
        )
        .join('') +
      '</div>';
  }

  // ── רינדור: לוח ──────────────────────────────────────────────────

  function rangeOfShown() {
    const plans = shownPlans();
    if (!plans.length) return null;
    return {
      start: plans.reduce((m, p) => (p.startDate < m ? p.startDate : m), plans[0].startDate),
      end: plans.reduce((m, p) => (p.endDate > m ? p.endDate : m), plans[0].endDate),
    };
  }

  function gregSpan(first, last) {
    const f = new Intl.DateTimeFormat('he', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const a = f.format(SD.parseIso(first));
    const b = f.format(SD.parseIso(last));
    return a === b ? a : a + ' – ' + b;
  }

  function renderCalendar() {
    const cal = $('#calendar');
    const range = rangeOfShown();
    const plans = shownPlans();
    const days = SD.monthDays(viewIso);
    const first = days[0];
    const last = days[days.length - 1];
    const h = SD.hebDate(first);
    const canPrev = !range || first > range.start;
    const canNext = !range || last < range.end;
    const t = today();

    const header = SD.WEEKDAYS.map((n) => '<div class="cal-weekday">' + n + '</div>').join('');
    let cells = '';
    for (let i = 0; i < SD.weekday(first); i++) cells += '<div class="day day-blank" aria-hidden="true"></div>';

    days.forEach((iso) => {
      // בלי תוכנית אין טווח, ואין סיבה להאפיר את הלוח.
      const inRange = !range || (iso >= range.start && iso <= range.end);
      const single = plans.length === 1 ? plans[0] : null;
      const yomTov = SD.isYomTov(iso, diaspora());
      const items = [];
      plans.forEach((p) => {
        const day = p.days[iso];
        if (!day) return;
        p.books.forEach((b) => {
          const e = day[b.key];
          if (!e) return;
          const label = (plans.length > 1 || p.books.length > 1 ? '<span class="item-book">' + esc(b.title) + ':</span> ' : '') + esc(describe(p, b, e, true));
          const ref = p.id + '|' + iso + '|' + b.key;
          items.push(
            '<div class="item' + (e.done ? ' item-done' : '') + '">' +
            '<input type="checkbox" data-check="' + ref + '"' + (e.done ? ' checked' : '') + ' aria-label="למדתי" title="סימון שלמדתי" />' +
            '<button type="button" class="item-text" data-open="' + ref + '" title="' + esc(describe(p, b, e)) + ' · פתיחת הספר במקום הלימוד">' + label + '</button></div>',
          );
        });
      });
      let note = '';
      let toggle = '';
      const isOff = single && (single.offDates || []).includes(iso);
      if (range && inRange && !items.length) {
        const study = plans.some((p) => SD.isStudyDay(p, iso, diaspora()));
        if (!study) note = '<span class="day-note">' + (yomTov ? 'יום טוב · ' : '') + 'אין לימוד</span>';
      } else if (yomTov) {
        note = '<span class="day-note">יום טוב</span>';
      }
      if (single && inRange && iso >= t && (isOff || SD.isStudyDay(single, iso, diaspora()))) {
        toggle =
          '<button type="button" class="btn btn-icon btn-ghost day-toggle" data-off="' + iso + '" title="' +
          (isOff ? 'להחזיר את היום כיום לימוד' : 'אין לימוד ביום זה (הלימוד יחולק לשאר הימים)') + '" aria-label="' +
          (isOff ? 'החזרת יום לימוד' : 'ביטול לימוד ביום זה') + '">' + icon(isOff ? 'i-undo' : 'i-block') + '</button>';
      }
      const cls = ['day', inRange ? '' : 'day-out', iso === t ? 'day-today' : '', isOff ? 'day-off' : ''].filter(Boolean).join(' ');
      cells +=
        '<div class="' + cls + '"' + (inRange ? '' : ' aria-disabled="true"') + '>' +
        '<div class="day-head"><span class="day-heb">' + SD.gematria(SD.hebDate(iso).day) + '</span><span class="day-greg">' +
        SD.gregShort(iso).replace(/\.\d+$/, '') + '</span>' + toggle + '</div>' +
        (inRange ? '<div class="items">' + items.join('') + '</div>' + note : '') +
        '</div>';
    });

    cal.innerHTML =
      '<div class="cal-head">' +
      '<button type="button" class="btn btn-icon" data-month="prev" aria-label="החודש הקודם" title="החודש הקודם"' + (canPrev ? '' : ' disabled') + '>' + icon('i-chevron-prev') + '</button>' +
      '<div class="cal-title"><p class="cal-month">' + SD.monthName(h.month) + ' ' + SD.yearName(h.year) + '</p><p class="cal-greg">' + gregSpan(first, last) + '</p></div>' +
      '<button type="button" class="btn btn-icon" data-month="next" aria-label="החודש הבא" title="החודש הבא"' + (canNext ? '' : ' disabled') + '>' + icon('i-chevron-next') + '</button>' +
      '</div>' +
      (plans.length
        ? ''
        : '<div class="banner">' + icon('i-info') + '<div class="banner-text"><p class="banner-body">כדי להתחיל, לחצו בסרגל על "תוכנית חדשה".</p></div></div>') +
      '<div class="cal-weekdays" aria-hidden="true">' + header + '</div>' +
      '<div class="cal-grid">' + cells + '</div>';
  }

  // ── תזכורות ולוח השנה של אוצריא ──────────────────────────────────

  function portionsOn(iso, onlyOpen) {
    const out = [];
    state.plans.forEach((p) => {
      const day = p.days[iso];
      if (!day) return;
      p.books.forEach((b) => {
        const e = day[b.key];
        if (e && (!onlyOpen || !e.done)) out.push(b.title + ': ' + describe(p, b, e));
      });
    });
    return out;
  }

  function localDateTime(iso, time) {
    const [y, m, d] = iso.split('-').map(Number);
    const [hh, mm] = (time || '08:00').split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm);
  }

  function localIsoWithOffset(date) {
    const pad = (n) => String(Math.abs(n)).padStart(2, '0');
    const off = -date.getTimezoneOffset();
    return (
      date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + 'T' + pad(date.getHours()) + ':' +
      pad(date.getMinutes()) + ':00' + (off >= 0 ? '+' : '-') + pad(Math.floor(off / 60)) + ':' + pad(off % 60)
    );
  }

  let reminderRun = 0;
  async function syncReminders() {
    if (!has('notifications.system')) return;
    const run = ++reminderRun;
    await call('notifications.cancelAll');
    const r = state.settings.reminder;
    if (!r.enabled) return;
    const now = new Date();
    for (let i = 0; i < 30 && run === reminderRun; i++) {
      const iso = SD.addDays(today(), i);
      const when = localDateTime(iso, r.time);
      const portions = portionsOn(iso, true);
      if (!portions.length || when <= now) continue;
      await call('notifications.scheduleSystem', {
        title: 'הלימוד של היום',
        body: portions.join('\n'),
        scheduledTime: when.toISOString(),
        id: 7310000 + (SD.diffDays('2020-01-01', iso) % 100000),
      });
      await sleep(25);
    }
  }

  let calendarRun = 0;
  async function syncCalendar() {
    if (!has('published_data.write')) return;
    const run = ++calendarRun;
    const own = ((await call('publishedData.listOwn')) || []).filter((r) => r.type === 'calendar.event');
    const desired = new Map();
    if (state.settings.publishCalendar) {
      for (let i = 0; i < 180; i++) {
        const iso = SD.addDays(today(), i);
        const portions = portionsOn(iso, false);
        if (!portions.length) continue;
        desired.set(PLUGIN_KEY + ':calendar.event:' + iso, {
          title: 'לימוד: ' + portions.join(' | '),
          startsAt: localIsoWithOffset(localDateTime(iso, state.settings.reminder.time)),
          source: 'מחשבון לימוד',
          importance: 'medium',
        });
      }
    }
    const existing = new Map(own.map((r) => [r.key, r]));
    for (const rec of own) {
      if (run !== calendarRun) return;
      if (!desired.has(rec.key)) {
        await call('publishedData.remove', { type: 'calendar.event', scope: rec.scope || 'global', key: rec.key });
        await sleep(25);
      }
    }
    for (const [key, payload] of desired) {
      if (run !== calendarRun) return;
      const old = existing.get(key);
      if (old && JSON.stringify(old.payload) === JSON.stringify(payload)) continue;
      await call('publishedData.upsert', { type: 'calendar.event', scope: 'global', key, payload });
      await sleep(25);
    }
  }

  // ── גיבוי והעברה ─────────────────────────────────────────────────

  async function exportBackup() {
    if (!has('fs.user_files.write')) return showError('שמירת קבצים לא אושרה לתוסף בהגדרות התוספים');
    if (!state.plans.length) return showError('אין תוכניות לגיבוי');
    const backup = { app: PLUGIN_KEY, kind: 'backup', schemaVersion: 1, savedAt: new Date().toISOString(), state };
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const begin = await call('fs.beginBinaryWrite', { purpose: 'user-file', expectedSize: blob.size });
    if (!begin) return showError('השמירה נכשלה');
    try {
      const put = await fetch(begin.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: blob });
      if (!put.ok) throw new Error('PUT ' + put.status);
    } catch (e) {
      console.warn('[study-divider] backup upload', e);
      return showError('השמירה נכשלה');
    }
    const res = await call('fs.commitUserFileWrite', {
      writeToken: begin.writeToken,
      suggestedName: 'גיבוי מחשבון לימוד ' + today(),
      extension: 'json',
      title: 'שמירת גיבוי של תוכניות הלימוד',
    });
    if (res && !res.cancelled) showSuccess('הגיבוי נשמר' + (res.name ? ': ' + res.name : ''));
    else if (!res) showError('השמירה נכשלה');
  }

  async function importBackup() {
    if (!has('fs.user_files.read')) return showError('פתיחת קבצים לא אושרה לתוסף בהגדרות התוספים');
    const pick = await call('fs.pickUserFile', { title: 'בחירת קובץ גיבוי של מחשבון לימוד', extensions: ['json'] });
    if (!pick || pick.cancelled) return;
    const text = await call('fs.readTextFile', { token: pick.token });
    call('fs.revokeFile', { token: pick.token });
    let backup = null;
    try {
      backup = JSON.parse(text);
    } catch (e) {
      backup = null;
    }
    const plans = backup && backup.app === PLUGIN_KEY && backup.state && Array.isArray(backup.state.plans) ? backup.state.plans : null;
    if (!plans) return showError('הקובץ שנבחר אינו גיבוי של מחשבון לימוד');
    if (!plans.length) return showError('אין תוכניות בקובץ הגיבוי');
    let how = 'replace';
    if (state.plans.length) {
      how = await choose(
        'שחזור מגיבוי',
        '<p>בקובץ יש ' + plans.length + ' תוכניות. כאן יש עכשיו ' + state.plans.length + '.</p>',
        [
          { value: 'merge', primary: true, html: '<span><b>להוסיף</b> את התוכניות מהקובץ לתוכניות שכאן</span>' },
          { value: 'replace', html: '<span><b>להחליף</b> את כל התוכניות שכאן בתוכניות מהקובץ</span>' },
          { value: null, ghost: true, html: 'ביטול' },
        ],
      );
      if (!how) return;
    }
    if (how === 'replace') {
      state.plans = plans;
      state.settings = Object.assign(defaultState().settings, backup.state.settings || {});
    } else {
      // אותה תוכנית בשני המקומות: הגרסה מהקובץ מחליפה.
      const ids = new Set(plans.map((p) => p.id));
      state.plans = state.plans.filter((p) => !ids.has(p.id)).concat(plans);
    }
    unitsCache.clear();
    selected = plans[0].id;
    tab = 'plan';
    scrollToToday = true;
    await save();
    render();
    showSuccess('התוכניות שוחזרו מהגיבוי');
  }

  // ── הדפסה ────────────────────────────────────────────────────────

  async function printPlans() {
    const plans = shownPlans();
    if (!plans.length) return showError('אין תוכנית להדפסה');
    $('#print-area').innerHTML = plans
      .map((p) => {
        const rows = Object.keys(p.days)
          .sort()
          .map((iso) => {
            const parts = p.books
              .filter((b) => p.days[iso][b.key])
              .map((b) => (p.books.length > 1 ? b.title + ': ' : '') + describe(p, b, p.days[iso][b.key]));
            const done = p.books.every((b) => !p.days[iso][b.key] || p.days[iso][b.key].done);
            return (
              '<tr><td>' + esc(SD.formatHeb(iso)) + '</td><td>' + SD.WEEKDAYS[SD.weekday(iso)] + '</td><td>' + SD.gregShort(iso) +
              '</td><td>' + esc(parts.join(' · ')) + '</td><td>' + (done ? '✓' : '<span class="print-box"></span>') + '</td></tr>'
            );
          })
          .join('');
        return (
          '<h1 class="print-title">' + esc(planTitle(p)) + '</h1>' +
          '<p>' + esc(SD.formatHeb(p.startDate)) + ' – ' + esc(SD.formatHeb(p.endDate)) + '</p>' +
          '<table class="print-table"><thead><tr><th>תאריך</th><th>יום</th><th>לועזי</th><th>מה לומדים</th><th>למדתי</th></tr></thead><tbody>' +
          rows + '</tbody></table>'
        );
      })
      .join('');
    const res = await callRaw('ui.print', { jobName: 'לוח לימוד', pageSize: 'a4', orientation: 'portrait', marginMm: 12 });
    if (!res.success) window.print();
  }

  // ── אירועים ──────────────────────────────────────────────────────

  function bind() {
    document.addEventListener('click', async (ev) => {
      const el = ev.target.closest('[data-act],[data-accent],[data-select],[data-edit],[data-delete],[data-month],[data-open],[data-off],[data-add],[data-remove],[data-weekday],[data-date-today],[data-tab],[data-goto],[data-remove-book],[data-add-book],[data-incl],[data-parts-all],[data-parts-none],[data-rebalance],[data-chips]');
      if (!el) return;
      const d = el.dataset;
      if (el.disabled) return;
      if (d.accent !== undefined) {
        state.settings.accent = d.accent || null;
        applyColors();
        renderSidebar();
        await save();
      } else if (d.tab === 'new') {
        if (!(mode === 'edit' && !editor.planId)) startEditor(null);
      } else if (d.tab) {
        mode = 'list';
        editor = null;
        tab = d.tab;
        renderSidebar();
      } else if (d.rebalance) {
        rebalanceNow(planById(d.rebalance));
      } else if (d.chips) {
        const book = editor.books[Number(d.chips)];
        book.showChips = !book.showChips;
        renderSidebar();
      } else if (d.goto) {
        viewIso = d.goto;
        renderCalendar();
      } else if (d.removeBook) {
        const [pid, key] = d.removeBook.split('|');
        removeBook(planById(pid), key);
      } else if (d.addBook) {
        startEditor(planById(d.addBook), true);
      } else if (d.incl || d.partsAll || d.partsNone) {
        const [bi, j] = (d.incl || d.partsAll || d.partsNone).split('|');
        const book = editor.books[Number(bi)];
        if (d.partsAll) book.excl = [];
        else if (d.partsNone) book.excl = book.parts.map((x, k) => k);
        else book.excl = book.excl.includes(Number(j)) ? book.excl.filter((k) => k !== Number(j)) : [...book.excl, Number(j)];
        book.fromPos = 0;
        book.toPos = null;
        setBookRange(book);
        renderSidebar();
      } else if (d.dateToday) {
        ev.preventDefault();
        editor[d.dateToday] = today();
        renderSidebar();
      } else if (d.act === 'new') startEditor(null);
      else if (d.act === 'cancel') {
        mode = 'list';
        editor = null;
        render();
      } else if (d.act === 'close-plan') {
        tab = 'plans';
        renderSidebar();
      } else if (d.act === 'submit') submitEditor();
      else if (d.act === 'print') printPlans();
      else if (d.act === 'backup') exportBackup();
      else if (d.act === 'restore') importBackup();
      else if (d.edit) {
        ev.stopPropagation();
        startEditor(planById(d.edit));
      } else if (d.delete) {
        ev.stopPropagation();
        deletePlan(planById(d.delete));
      } else if (d.select) {
        selected = d.select === 'all' && selected === 'all' ? (state.plans[0] || {}).id : d.select;
        const p = planById(selected);
        if (d.select !== 'all' && p) {
          tab = 'plan';
          scrollToToday = true;
        }
        if (p && (viewIso < p.startDate || viewIso > p.endDate)) viewIso = p.startDate > today() ? p.startDate : today() > p.endDate ? p.endDate : today();
        render();
      } else if (d.month) {
        const days = SD.monthDays(viewIso);
        viewIso = d.month === 'prev' ? SD.addDays(days[0], -1) : SD.addDays(days[days.length - 1], 1);
        renderCalendar();
      } else if (d.open) {
        const [pid, iso, key] = d.open.split('|');
        const p = planById(pid);
        const b = p && p.books.find((x) => x.key === key);
        if (b) openPortion(p, b, p.days[iso][key]);
      } else if (d.off) {
        toggleDayOff(shownPlans()[0], d.off);
      } else if (d.add) {
        addBook(editor.results[Number(d.add)]);
      } else if (d.remove) {
        const book = editor.books[Number(d.remove)];
        if (book.locked && bookDone(planById(editor.planId), book.key)) {
          const res = await call('ui.showConfirm', {
            title: 'הסרת ספר',
            content: 'ב"' + book.title + '" כבר סומן לימוד. להסיר אותו מהתוכנית בכל זאת?',
          });
          if (!res || !res.confirmed) return;
        }
        editor.books.splice(editor.books.indexOf(book), 1);
        renderSidebar();
      } else if (d.weekday) {
        const i = Number(d.weekday);
        editor.weekdays[i] = !editor.weekdays[i];
        renderSidebar();
      }
    });

    document.addEventListener('keydown', (ev) => {
      const card = ev.target.closest && ev.target.closest('.plan-card');
      if (card && ev.target === card && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        card.click();
      }
    });

    let searchTimer = null;
    document.addEventListener('input', (ev) => {
      if (ev.target.id !== 'ed-search') return;
      editor.query = ev.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        const q = editor.query;
        renderResults();
        const results = await searchBooks(q);
        if (editor && editor.query === q) {
          editor.results = results;
          renderResults();
        }
      }, 200);
    });

    document.addEventListener('change', async (ev) => {
      const el = ev.target;
      const d = el.dataset;
      if (d.check) {
        const [pid, iso, key] = d.check.split('|');
        toggleDone(planById(pid), iso, key, el.checked);
      } else if (d.unit) {
        setBookUnit(editor.books[Number(d.unit)], el.value);
        renderSidebar();
      } else if (d.len) {
        editor.byLength = d.len === '1';
        renderSidebar();
      } else if (d.ownPos) {
        const [which, bi] = d.ownPos.split('|');
        const book = editor.books[Number(bi)];
        const ex = new Set(book.excl || []);
        const inc = book.parts.map((x, j) => j).filter((j) => !ex.has(j));
        let from = inc.length ? inc[0] : 0;
        let to = inc.length ? inc[inc.length - 1] : book.parts.length - 1;
        if (which === 'from') from = Number(el.value);
        else to = Number(el.value);
        book.excl = book.parts.map((x, j) => j).filter((j) => j < from || j > to || (ex.has(j) && inc.length && j > inc[0] && j < inc[inc.length - 1]));
        setBookRange(book);
        renderSidebar();
      } else if (d.posGroup || d.pos) {
        const [which, bi] = (d.posGroup || d.pos).split('|');
        const book = editor.books[Number(bi)];
        let k = Number(el.value);
        if (d.posGroup) {
          const g = unitGroups(book, partUnits(book))[k];
          k = which === 'from' ? Math.max(g.from, 0) : g.to;
        }
        if (which === 'from') book.fromPos = Math.min(k, book.toPos);
        else book.toPos = Math.max(k, book.fromPos);
        setBookRange(book);
        renderSidebar();
      } else if (d.pages) {
        const book = editor.books[Number(d.pages)];
        book.meta.pageCount = Math.max(0, Math.floor(Number(el.value) || 0));
        book.options = SD.unitOptions(book.meta);
        if (book.options.length) setBookUnit(book, book.options[0].key);
        renderSidebar();
      } else if (d.ed) {
        editor[d.ed] = el.checked;
        renderSidebar();
      } else if (d.part) {
        const row = el.closest('[data-date]');
        const name = row.dataset.date;
        const get = (part) => $('[data-part="' + part + '"]', row).value;
        const year = Number(get('year'));
        let month = get('month');
        if (!SD.monthsOfYear(year).includes(month)) month = month.startsWith('Adar') ? 'Adar' : month;
        if (!SD.monthsOfYear(year).includes(month)) month = 'Adar II';
        const iso = SD.fromHeb(year, month, Number(get('day')));
        if (iso) editor[name] = iso;
        renderSidebar();
      } else if (d.setting) {
        const s = state.settings;
        if (d.setting === 'reminder') {
          if (el.checked) {
            const perm = await call('notifications.requestPermissions');
            if (perm && perm.granted === false) {
              el.checked = false;
              return showError('מערכת ההפעלה לא אישרה התראות');
            }
          }
          s.reminder.enabled = el.checked;
        } else if (d.setting === 'time') s.reminder.time = el.value || '20:00';
        else if (d.setting === 'calendar') s.publishCalendar = el.checked;
        else if (d.setting === 'accent') {
          s.accent = el.value;
          applyColors();
        }
        else if (d.setting === 'diaspora') {
          s.diaspora = el.checked;
          state.plans.forEach((p) => SD.rebalance(p, today() > p.startDate ? today() : p.startDate, diaspora()));
        }
        await save();
        render();
      }
    });
  }

  // ── boot ─────────────────────────────────────────────────────────

  let hostTheme = null;
  let accentVars = [];

  // הצבע שנבחר בהגדרות דורס את צבעי אוצריא, ולכן מוחל מחדש אחרי כל applyTheme.
  function applyColors(theme) {
    if (theme) hostTheme = theme;
    const root = document.documentElement;
    accentVars.forEach((name) => root.style.removeProperty(name));
    accentVars = [];
    if (hostTheme) window.applyTheme(hostTheme);
    const surface = getComputedStyle(root).getPropertyValue('--color-surface').trim();
    const vars = SD.accentColors(state.settings && state.settings.accent, surface, root.getAttribute('data-theme-mode') === 'dark');
    if (!vars) return;
    Object.keys(vars).forEach((name) => root.style.setProperty(name, vars[name]));
    accentVars = Object.keys(vars);
  }

  Otzaria.on('plugin.boot', async (payload) => {
    applyColors(payload.theme);
    permissions = payload.permissions || [];
    bind();
    await load();
    applyColors();
    render();
    syncReminders();
    syncCalendar();
  });

  Otzaria.on('theme.changed', (theme) => applyColors(theme));

  Otzaria.on('plugin.resumed', () => {
    if (mode === 'list') render();
  });
})();
