// תחליף ל-host לבדיקה בדפדפן רגיל. לא נארז (.otzignore).
(function () {
  const handlers = {};
  const store = {};
  const params = new URLSearchParams(location.search);
  const toc = [{ text: 'ברכות', index: 0, level: 1 }];
  'ב ג ד ה ו ז ח ט י יא יב יג יד טו טז יז יח יט כ'.split(' ').forEach((d, i) => {
    toc.push({ text: 'דף ' + d + '.', index: 1 + i * 20, level: 2 });
    toc.push({ text: 'דף ' + d + ':', index: 11 + i * 20, level: 2 });
  });
  const chovot = [{ text: 'חובות הלבבות', index: 0, level: 0 }, { text: 'הקדמת המחבר', index: 2, level: 1 }];
  ['ראשון - שער היחוד', 'שני - שער הבחינה', 'שלישי - שער עבודת האלהים', 'רביעי - שער הבטחון'].forEach((g, gi) => {
    const base = 10 + gi * 100;
    chovot.push({ text: 'שער ' + g, index: base, level: 1 });
    'א ב ג ד ה ו ז'.split(' ').forEach((c, ci) => chovot.push({ text: 'פרק ' + c, index: base + 1 + ci * 10, level: 2 }));
  });
  const tree = {
    path: '/',
    categories: [
      { path: '/תלמוד בבלי', books: [{ bookUid: 'id:103', id: 103, bookId: 'ברכות', title: 'ברכות', type: 'text', source: 'library' }], categories: [] },
      { path: '/מחשבה ומוסר', books: [{ bookUid: 'id:3162', id: 3162, bookId: 'חובות הלבבות', title: 'חובות הלבבות', type: 'text', source: 'library' }], categories: [] },
      { path: '/תנך/תורה', books: [{ bookUid: 'id:1', id: 1, bookId: 'בראשית', title: 'בראשית', type: 'text', source: 'library' }], categories: [] },
    ],
    books: [],
  };
  // פרק א בשער הרביעי ארוך פי עשרה משאר הפרקים, כדי לראות חלוקה לפי אורך.
  const chovotText = Array.from({ length: 400 }, (_, i) => 'א'.repeat(i >= 311 && i < 321 ? 400 : 40)).join('\n');
  const files = {};
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts) => {
    if (String(url).startsWith('stub-upload:')) {
      files.upload = await opts.body.text();
      return new Response(null, { status: 204 });
    }
    return realFetch(url, opts);
  };
  window.__calls = [];
  const openTabs = (window.__openTabs = []);
  window.Otzaria = {
    on(ev, cb) {
      (handlers[ev] = handlers[ev] || []).push(cb);
    },
    off() {},
    async call(method, payload) {
      window.__calls.push(method);
      const ok = (data) => ({ success: true, data, error: null });
      switch (method) {
        case 'storage.get':
          if (!store.state && params.has('demo')) store.state = window.__demoState();
          return ok(store[payload.key] || null);
        case 'storage.set':
          store[payload.key] = payload.value;
          return ok(true);
        case 'library.getTree':
          return ok(tree);
        case 'library.getBookToc':
          return ok(payload.bookUid === 'id:3162' ? chovot : toc);
        case 'library.getBookDetails':
          return ok({ lineCount: 400, categoryPath: '/תלמוד בבלי' });
        case 'library.getBookContent':
          return ok(chovotText.slice(payload.offset || 0, (payload.offset || 0) + (payload.limit || 1000)));
        case 'fs.beginBinaryWrite':
          return ok({ writeToken: 'w1', uploadUrl: 'stub-upload:1', maxBytes: 1e8 });
        case 'fs.commitUserFileWrite':
          files.saved = files.upload;
          return ok({ cancelled: false, name: payload.suggestedName + '.' + payload.extension });
        case 'fs.pickUserFile':
          return ok({ cancelled: false, token: 't1', name: 'backup.json' });
        case 'fs.readTextFile':
          return ok(files.saved || '');
        case 'publishedData.listOwn':
          return ok([]);
        case 'ui.showConfirm':
          return ok({ confirmed: true });
        case 'reader.openBook':
          openTabs.push({ toolId: null, bookUid: payload.bookUid || null, bookId: payload.bookId || payload.bookUid, type: payload.type || 'text', index: payload.index });
          window.__currentTab = openTabs.length - 1;
          return ok(true);
        case 'reader.getSectionTextMap':
          return ok({ sourceText: 'שורה ' + payload.sectionIndex });
        case 'reader.setHighlight':
          (window.__highlights = window.__highlights || {})[payload.highlightId] = payload;
          return ok(payload);
        case 'reader.clearAllHighlights':
          window.__highlights = {};
          return ok(true);
        case 'reader.getCurrentState':
          return ok({ openTabs: openTabs.slice() });
        case 'reader.activateTab':
          window.__currentTab = payload.index;
          return ok(true);
        case 'reader.scrollToSection':
          openTabs[window.__currentTab].index = payload.sectionIndex;
          return ok(true);
        default:
          return ok(true);
      }
    },
  };
  window.__demoState = function () {
    const SD = window.SD;
    const meta = { type: 'text', toc, lineCount: 400, categoryPath: '/תלמוד בבלי' };
    const t = SD.todayIso();
    const plan = {
      id: 'p1',
      startDate: SD.addDays(t, -3),
      endDate: SD.addDays(t, 24),
      allDays: false,
      weekdays: [true, true, true, true, true, true, false],
      skipYomTov: true,
      offDates: [],
      sparse: 'spread',
      ackMissed: [],
      days: {},
      books: [{ key: 'b1', bookUid: 'id:103', title: 'ברכות', type: 'text', unitKey: 'amud:2', unitLabel: 'עמודים', singular: 'עמוד', meta, total: SD.buildUnits(meta, 'amud:2').length }],
    };
    SD.rebalance(plan, plan.startDate, false);
    const first = Object.keys(plan.days).sort()[0];
    plan.days[first].b1.done = true;
    return { schemaVersion: 1, plans: [plan], settings: { reminder: { enabled: false, time: '20:00' }, publishCalendar: false, diaspora: false } };
  };
  window.addEventListener('error', (e) => {
    document.title = 'ERROR: ' + e.message;
  });
  window.addEventListener('unhandledrejection', (e) => {
    document.title = 'REJECT: ' + (e.reason && e.reason.message) + ' calls=' + window.__calls.slice(-6).join(',');
  });
  setTimeout(() => {
    (handlers['plugin.boot'] || []).forEach((cb) =>
      cb({
        theme: {
          mode: 'light',
          colorScheme: params.has('warm')
            ? { primary: '#8a6420', onPrimary: '#ffffff', secondaryContainer: '#f1e4c6', onSecondaryContainer: '#3a2a08', surface: '#fcf8ef', onSurface: '#2b2418', onSurfaceVariant: '#6b604c', outline: '#a8997a', outlineVariant: '#e3d8c0', surfaceContainer: '#f3ecdc', surfaceContainerHigh: '#efe6d2', surfaceContainerHighest: '#e8dcc2' }
            : { primary: '#2f5d8a', onPrimary: '#ffffff', secondaryContainer: '#dce6f2', onSecondaryContainer: '#102030', surface: '#fbfbfd', onSurface: '#1b1c1e', onSurfaceVariant: '#4a4d52', outline: '#7a7d82', outlineVariant: '#c9ccd1', surfaceContainerHigh: '#eceef2', surfaceContainerHighest: '#e3e5ea' },
        },
        permissions: ['library.books.read', 'library.content.read', 'reader.open', 'reader.highlight', 'published_data.write', 'notifications.system', 'fs.user_files.read', 'fs.user_files.write'],
        app: { runMode: 'foreground' },
      }),
    );
    const q = (s) => document.querySelector(s);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    if (params.has('editor')) {
      (async () => {
        await wait(300);
        q('[data-act="new"]').click();
        await wait(200);
        const input = q('#ed-search');
        input.value = 'ברכות';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(600);
        q('[data-add="0"]').click();
        await wait(400);
        if (params.get('editor') === 'submit') {
          q('[data-act="submit"]').click();
          await wait(400);
        }
      })();
    }
    if (params.has('tab')) {
      (async () => {
        await wait(300);
        q('[data-tab="' + params.get('tab') + '"]').click();
      })();
    }
    if (params.has('addbook')) {
      (async () => {
        await wait(300);
        q('[data-add-book]').click();
        await wait(200);
        const input = q('#ed-search');
        input.value = 'בראשית';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(600);
        q('[data-add="0"]').click();
        await wait(400);
      })();
    }
    if (params.has('gate')) {
      (async () => {
        await wait(300);
        q('[data-act="new"]').click();
        await wait(200);
        const input = q('#ed-search');
        input.value = 'חובות';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(600);
        q('[data-add="0"]').click();
        await wait(400);
        const n = document.querySelectorAll('[data-incl^="0|"]').length;
        for (let j = 0; j < n; j++) {
          if (j === 4) continue;
          q('[data-incl="0|' + j + '"]').click();
          await wait(50);
        }
        await wait(200);
        if (params.has('bylength')) {
          const r = q('[data-len="1"]');
          r.checked = true;
          r.dispatchEvent(new Event('change', { bubbles: true }));
          await wait(100);
        }
        if (params.get('gate') === 'submit') {
          q('[data-act="submit"]').click();
          await wait(400);
          q('#choice-actions .btn-primary').click();
          await wait(400);
        }
      })();
    }
    const report = (label) => {
      const st = JSON.parse(JSON.stringify(store.state));
      const p = st.plans[0];
      const out = Object.keys(p.days).sort().map((iso) => {
        const e = p.days[iso][p.books[0].key];
        return (e.done ? '+' : '') + e.r.map((x) => x.join('-')).join(',');
      });
      document.title = label + ' plans=' + st.plans.length + ' total=' + p.books[0].total + ' w=' + JSON.stringify((p.books[0].unitWeights || []).slice(-8)) + ' days=' + out.join(' ');
    };
    if (params.has('remap')) {
      (async () => {
        await wait(3500);
        report('before');
        const before = document.title;
        const box = q('.day-today input[type="checkbox"]');
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        await wait(300);
        q('[data-edit]').click();
        await wait(200);
        q('[data-incl="0|3"]').click();
        await wait(100);
        q('[data-act="submit"]').click();
        await wait(400);
        const primary = q('#choice-dialog[open] .btn-primary');
        if (primary) primary.click();
        await wait(400);
        report('after');
        document.title = before + ' || ' + document.title;
      })();
    }
    if (params.has('roundtrip')) {
      (async () => {
        await wait(400);
        q('[data-tab="settings"]').click();
        await wait(100);
        q('[data-act="backup"]').click();
        await wait(2000);
        q('[data-act="restore"]').click();
        await wait(1000);
        q('#choice-dialog[open] .btn-primary').click();
        await wait(300);
        report('restored');
      })();
    }
    if (params.has('check')) {
      (async () => {
        await wait(400);
        const box = q('.day-today input[type="checkbox"]');
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        await wait(500);
        document.body.setAttribute('data-calls', window.__calls.join(','));
      })();
    }
  }, 50);
})();
