// The phone app's commands (Dock.wake(), Dock.send(...): MainActivity.java). Every frame of this page could call the app, the
// music video's player too, so each call goes through DockGate.java with a key only this page knows: it came in the page's
// address, and is out of it again before anything else runs. In a browser web/public/shim.js stands in for all of this.
(() => {
  const gate = window.DockGate;
  if (!gate || window.Dock) return;
  const KEEP = 'dock:gate';
  let key = (/[#&]k=([\w-]+)/.exec(location.hash) || [])[1] || '';
  try {
    if (key)
      sessionStorage.setItem(KEEP, key); // for a reload
    else key = sessionStorage.getItem(KEEP) || '';
    history.replaceState(null, '', location.pathname);
  } catch (e) {}
  const call = (name, args) => {
    const r = JSON.parse(gate.call(key, name, JSON.stringify(args)) || '[]');
    if (r.error) throw new Error(`${name}: ${r.error}`);
    return r;
  };
  const Dock = {};
  for (const name of call('', [])) Dock[name] = (...args) => call(name, args)[0];
  window.Dock = Dock;
})();
