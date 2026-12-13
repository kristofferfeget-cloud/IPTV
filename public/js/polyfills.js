// Små tillegg for eldre TV-nettlesere (Chromium 69)
if (!Object.fromEntries) {
  Object.fromEntries = (iter) => {
    const o = {};
    for (const [k, v] of iter) o[k] = v;
    return o;
  };
}
if (typeof globalThis === 'undefined') window.globalThis = window;
