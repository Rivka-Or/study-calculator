// צבע שהמשתמש בחר לתוסף: נגזרים ממנו הצבע הראשי והמשטחים שלו, לערכה בהירה וכהה.
(function (root) {
  const SD = root.SD || (root.SD = {});

  const ACCENTS = [
    ['כחול', '#1565c0'],
    ['טורקיז', '#00796b'],
    ['ירוק', '#2e7d32'],
    ['כתום', '#e65100'],
    ['אדום', '#c62828'],
    ['בורדו', '#ad1457'],
    ['סגול', '#6a1b9a'],
    ['חום', '#6d4c41'],
  ];

  const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || '');
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

  /** t הוא החלק של b בתערובת (0 עד 1). */
  function mix(a, b, t) {
    const [x, y] = [rgb(a), rgb(b)];
    return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
  }

  function luminance(h) {
    const [r, g, b] = rgb(h).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  /** משתני CSS לצבע שנבחר; null כשאין בחירה (הצבעים של אוצריא). */
  function accentColors(accent, surface, dark) {
    if (!isHex(accent)) return null;
    const base = isHex(surface) ? surface : dark ? '#1c1b1f' : '#ffffff';
    // בערכה כהה צבע כהה נבלע ברקע, ולכן מבהירים אותו.
    const primary = dark ? mix(accent, '#ffffff', 0.45) : accent;
    const container = mix(accent, base, dark ? 0.7 : 0.82);
    const ink = (bg) => (contrast(bg, '#ffffff') >= contrast(bg, '#1f1f1f') ? '#ffffff' : '#1f1f1f');
    return {
      '--color-primary': primary,
      '--color-on-primary': ink(primary),
      '--color-primary-container': container,
      '--color-on-primary-container': ink(container),
      '--color-secondary-container': container,
      '--color-on-secondary-container': ink(container),
    };
  }

  Object.assign(SD, { ACCENTS, accentColors, contrast });

  if (typeof module !== 'undefined' && module.exports) module.exports = SD;
})(typeof window !== 'undefined' ? window : globalThis);
