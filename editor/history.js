/* Undo/redo: keeps the last 25 states. Used by Sequences and Cut & merge.
 * Call record() with the state as it is BEFORE a change. Typing in one field counts as one step. */
window.makeHistory = function makeHistory({ read, write, onChange = () => {}, limit = 25 }) {
  let past = [], future = [], lastKey = null, lastAt = 0;
  const snap = () => JSON.stringify(read());
  const api = {
    record(key = null) {
      const now = Date.now();
      if (key && key === lastKey && now - lastAt < 1200) { lastAt = now; return; }
      lastKey = key; lastAt = now;
      const s = snap();
      if (past[past.length - 1] !== s) past.push(s);
      if (past.length > limit) past.shift();
      future = [];
      onChange();
    },
    undo() {
      const cur = snap();
      // skip entries that match what is on screen (a change that changed nothing)
      let s = past.pop();
      while (s === cur) s = past.pop();
      if (s === undefined) { onChange(); return false; }
      future.push(cur); lastKey = null; write(JSON.parse(s)); onChange(); return true;
    },
    redo() {
      const s = future.pop();
      if (s === undefined) return false;
      past.push(snap()); lastKey = null; write(JSON.parse(s)); onChange(); return true;
    },
    clear() { past = []; future = []; lastKey = null; onChange(); },
    get undos() { return past.length; },
    get redos() { return future.length; }
  };
  return api;
};
