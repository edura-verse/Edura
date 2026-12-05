/* global EduraNative */
// Injected by the Android app (NativeBridge.java) into Edura pages before their own scripts.
// EduraNative is the message channel Android opened for this origin only.
(() => {
  if (typeof EduraNative === 'undefined') return;
  const post = (m) => EduraNative.postMessage(JSON.stringify(m));

  // Android's WebView ignores window.print(); Android's print service prints or saves a PDF.
  window.print = () => post({ t: 'print' });

  // The WebView also ignores <a download> and blob: links. Keep each Blob the page turns into a
  // link, so it can still be saved when the page revokes the link right after clicking it.
  const blobs = new Map();
  const createURL = URL.createObjectURL.bind(URL);
  const revokeURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (obj) => {
    const url = createURL(obj);
    if (obj instanceof Blob) blobs.set(url, obj);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokeURL(url);
    setTimeout(() => blobs.delete(url), 60_000);
  };

  const save = (a) => {
    const name = a.getAttribute('download') || '';
    if (a.href.startsWith('blob:')) {
      const blob = blobs.get(a.href);
      if (!blob) return false;
      const r = new FileReader();
      r.onload = () =>
        post({ t: 'saveData', name, mime: blob.type, data: String(r.result).split(',')[1] ?? '' });
      r.readAsDataURL(blob);
      return true;
    }
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return false;
    post({ t: 'saveUrl', name, url: url.href });
    return true;
  };

  // a.click() on a link that is not in the page (how the CSV and PDF exports work) never reaches document.
  const click = HTMLElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!(this.hasAttribute('download') && save(this))) click.call(this);
  };
  // Taps on real download links in the page.
  document.addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[download]') : null;
    if (a && !e.defaultPrevented && save(a)) e.preventDefault();
  });
})();
