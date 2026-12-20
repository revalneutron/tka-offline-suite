(function (global) {
  'use strict';

  const DB_NAME = 'tka_offline_suite_db';
  const DB_VERSION = 3;
  const ACTIVE_SESSION_KEY = 'active';
  const FALLBACK_PREFIX = 'tka_offline_';

  let dbInstance = null;
  let useFallback = false;
  let autoSaveTimer = null;
  let autoSaveGetter = null;
  let autoSaveCallback = null;

  function openDatabase() {
    return new Promise((resolve) => {
      if (dbInstance) {
        resolve(dbInstance);
        return;
      }

      if (!('indexedDB' in global)) {
        useFallback = true;
        resolve(null);
        return;
      }

      let request;
      try {
        request = global.indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        useFallback = true;
        resolve(null);
        return;
      }

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('packages')) {
          db.createObjectStore('packages', { keyPath: 'package_id' });
        }
        if (!db.objectStoreNames.contains('sessions')) {
          db.createObjectStore('sessions', { keyPath: 'session_id' });
        }
        if (!db.objectStoreNames.contains('attempts')) {
          const attemptStore = db.createObjectStore('attempts', { keyPath: 'attempt_id' });
          attemptStore.createIndex('package_id', 'package_id', { unique: false });
          attemptStore.createIndex('submitted_at', 'timing.submitted_at', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('imported_results')) {
          const impStore = db.createObjectStore('imported_results', { keyPath: 'attempt_id' });
          impStore.createIndex('package_id', 'package_id', { unique: false });
          impStore.createIndex('imported_at', 'imported_at', { unique: false });
        }
      };

      request.onsuccess = (event) => {
        dbInstance = event.target.result;
        dbInstance.onversionchange = () => {
          dbInstance.close();
          dbInstance = null;
        };
        resolve(dbInstance);
      };

      request.onerror = () => {
        useFallback = true;
        resolve(null);
      };
    });
  }

  function lsGet(key, defaultValue) {
    try {
      const raw = global.localStorage.getItem(FALLBACK_PREFIX + key);
      return raw ? JSON.parse(raw) : defaultValue;
    } catch (_) {
      return defaultValue;
    }
  }

  function lsSet(key, value) {
    try {
      global.localStorage.setItem(FALLBACK_PREFIX + key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function lsRemove(key) {
    try {
      global.localStorage.removeItem(FALLBACK_PREFIX + key);
    } catch (_) {
      // ignore
    }
  }

  async function txPromise(storeName, mode, operation) {
    const db = await openDatabase();
    if (!db || useFallback) {
      return { fallback: true };
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      let request;
      try {
        request = operation(store);
      } catch (err) {
        reject(err);
        return;
      }

      if (request && typeof request === 'object' && 'onsuccess' in request) {
        request.onsuccess = (e) => {
          result = e.target.result;
        };
        request.onerror = (e) => {
          reject(e.target.error);
        };
      }

      tx.oncomplete = () => resolve({ fallback: false, result });
      tx.onerror = (e) => reject(e.target.error);
      tx.onabort = (e) => reject(e.target.error);
    });
  }

  // ===== Packages =====
  async function savePackage(pkg) {
    if (!pkg || !pkg.package_id) return false;
    const record = {
      ...pkg,
      kode_akses: typeof pkg.kode_akses === 'string' ? pkg.kode_akses.trim() : '',
      saved_at: new Date().toISOString()
    };
    try {
      const res = await txPromise('packages', 'readwrite', (store) => store.put(record));
      if (res.fallback) {
        const all = lsGet('packages', {});
        all[record.package_id] = record;
        return lsSet('packages', all);
      }
      return true;
    } catch (_) {
      const all = lsGet('packages', {});
      all[record.package_id] = record;
      return lsSet('packages', all);
    }
  }

  async function getPackage(packageId) {
    try {
      const res = await txPromise('packages', 'readonly', (store) => store.get(packageId));
      if (res.fallback) {
        const all = lsGet('packages', {});
        return all[packageId] || null;
      }
      return res.result || null;
    } catch (_) {
      const all = lsGet('packages', {});
      return all[packageId] || null;
    }
  }

  async function getAllPackages() {
    try {
      const res = await txPromise('packages', 'readonly', (store) => store.getAll());
      if (res.fallback) {
        return Object.values(lsGet('packages', {}));
      }
      return res.result || [];
    } catch (_) {
      return Object.values(lsGet('packages', {}));
    }
  }

  async function deletePackage(packageId) {
    try {
      const res = await txPromise('packages', 'readwrite', (store) => store.delete(packageId));
      if (res.fallback) {
        const all = lsGet('packages', {});
        delete all[packageId];
        return lsSet('packages', all);
      }
      return true;
    } catch (_) {
      const all = lsGet('packages', {});
      delete all[packageId];
      return lsSet('packages', all);
    }
  }

  async function savePackagesBatch(packages) {
    if (!Array.isArray(packages) || packages.length === 0) return 0;
    const savedAt = new Date().toISOString();
    const records = packages
      .filter((p) => p && p.package_id)
      .map((p) => ({
        ...p,
        kode_akses: typeof p.kode_akses === 'string' ? p.kode_akses.trim() : '',
        saved_at: savedAt
      }));
    try {
      const res = await txPromise('packages', 'readwrite', (store) => {
        records.forEach((rec) => store.put(rec));
      });
      if (res.fallback) {
        const all = lsGet('packages', {});
        records.forEach((rec) => { all[rec.package_id] = rec; });
        lsSet('packages', all);
      }
      return records.length;
    } catch (_) {
      const all = lsGet('packages', {});
      records.forEach((rec) => { all[rec.package_id] = rec; });
      lsSet('packages', all);
      return records.length;
    }
  }

  async function deleteSeedPackages() {
    const all = await getAllPackages();
    const seedIds = all.filter((p) => p && p.is_seed === true).map((p) => p.package_id);
    if (seedIds.length === 0) return 0;
    try {
      const res = await txPromise('packages', 'readwrite', (store) => {
        seedIds.forEach((id) => store.delete(id));
      });
      if (res.fallback) {
        const map = lsGet('packages', {});
        seedIds.forEach((id) => { delete map[id]; });
        lsSet('packages', map);
      }
      return seedIds.length;
    } catch (_) {
      const map = lsGet('packages', {});
      seedIds.forEach((id) => { delete map[id]; });
      lsSet('packages', map);
      return seedIds.length;
    }
  }

  async function estimateStorage() {
    if (global.navigator && global.navigator.storage && typeof global.navigator.storage.estimate === 'function') {
      try {
        const est = await global.navigator.storage.estimate();
        return {
          supported: true,
          usageBytes: est.usage || 0,
          quotaBytes: est.quota || 0
        };
      } catch (_) {
        return { supported: false, usageBytes: 0, quotaBytes: 0 };
      }
    }
    return { supported: false, usageBytes: 0, quotaBytes: 0 };
  }

  // ===== Active Session =====
  async function saveActiveSession(session) {
    if (!session) return false;
    const record = {
      ...session,
      session_id: ACTIVE_SESSION_KEY,
      updated_at: new Date().toISOString()
    };
    try {
      const res = await txPromise('sessions', 'readwrite', (store) => store.put(record));
      if (res.fallback) {
        return lsSet('active_session', record);
      }
      return true;
    } catch (_) {
      return lsSet('active_session', record);
    }
  }

  async function getActiveSession() {
    try {
      const res = await txPromise('sessions', 'readonly', (store) => store.get(ACTIVE_SESSION_KEY));
      if (res.fallback) {
        return lsGet('active_session', null);
      }
      return res.result || null;
    } catch (_) {
      return lsGet('active_session', null);
    }
  }

  async function clearActiveSession() {
    try {
      const res = await txPromise('sessions', 'readwrite', (store) => store.delete(ACTIVE_SESSION_KEY));
      if (res.fallback) {
        lsRemove('active_session');
      }
      return true;
    } catch (_) {
      lsRemove('active_session');
      return false;
    }
  }

  // ===== Local Student Attempts =====
  async function saveAttempt(attempt) {
    if (!attempt || !attempt.attempt_id) return false;
    try {
      const res = await txPromise('attempts', 'readwrite', (store) => store.put(attempt));
      if (res.fallback) {
        const list = lsGet('attempts', []);
        const idx = list.findIndex((item) => item.attempt_id === attempt.attempt_id);
        if (idx >= 0) list[idx] = attempt;
        else list.unshift(attempt);
        return lsSet('attempts', list);
      }
      return true;
    } catch (_) {
      const list = lsGet('attempts', []);
      list.unshift(attempt);
      return lsSet('attempts', list);
    }
  }

  async function getAllAttempts() {
    let items = [];
    try {
      const res = await txPromise('attempts', 'readonly', (store) => store.getAll());
      items = res.fallback ? lsGet('attempts', []) : (res.result || []);
    } catch (_) {
      items = lsGet('attempts', []);
    }
    return items.sort((a, b) => {
      const ta = new Date((a.timing && a.timing.submitted_at) || 0).getTime();
      const tb = new Date((b.timing && b.timing.submitted_at) || 0).getTime();
      return tb - ta;
    });
  }

  async function getAttempt(attemptId) {
    try {
      const res = await txPromise('attempts', 'readonly', (store) => store.get(attemptId));
      if (res.fallback) {
        return lsGet('attempts', []).find((item) => item.attempt_id === attemptId) || null;
      }
      return res.result || null;
    } catch (_) {
      return lsGet('attempts', []).find((item) => item.attempt_id === attemptId) || null;
    }
  }

  async function deleteAttempt(attemptId) {
    try {
      const res = await txPromise('attempts', 'readwrite', (store) => store.delete(attemptId));
      if (res.fallback) {
        const list = lsGet('attempts', []).filter((item) => item.attempt_id !== attemptId);
        return lsSet('attempts', list);
      }
      return true;
    } catch (_) {
      const list = lsGet('attempts', []).filter((item) => item.attempt_id !== attemptId);
      return lsSet('attempts', list);
    }
  }

  // ===== Teacher Mode Settings =====
  async function getSetting(key, defaultValue) {
    try {
      const res = await txPromise('settings', 'readonly', (store) => store.get(key));
      if (res.fallback) {
        const all = lsGet('settings', {});
        return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : defaultValue;
      }
      return res.result && Object.prototype.hasOwnProperty.call(res.result, 'value')
        ? res.result.value
        : defaultValue;
    } catch (_) {
      const all = lsGet('settings', {});
      return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : defaultValue;
    }
  }

  async function setSetting(key, value) {
    const record = { key, value, updated_at: new Date().toISOString() };
    try {
      const res = await txPromise('settings', 'readwrite', (store) => store.put(record));
      if (res.fallback) {
        const all = lsGet('settings', {});
        all[key] = value;
        return lsSet('settings', all);
      }
      return true;
    } catch (_) {
      const all = lsGet('settings', {});
      all[key] = value;
      return lsSet('settings', all);
    }
  }

  // ===== Teacher Imported Results =====
  async function saveImportedResults(records) {
    if (!Array.isArray(records) || records.length === 0) return 0;
    const now = new Date().toISOString();
    const stamped = records.map((r) => ({ ...r, imported_at: r.imported_at || now }));
    try {
      const res = await txPromise('imported_results', 'readwrite', (store) => {
        stamped.forEach((rec) => store.put(rec));
      });
      if (res.fallback) {
        const map = new Map(lsGet('imported_results', []).map((item) => [item.attempt_id, item]));
        stamped.forEach((rec) => map.set(rec.attempt_id, rec));
        lsSet('imported_results', Array.from(map.values()));
      }
      return stamped.length;
    } catch (_) {
      const map = new Map(lsGet('imported_results', []).map((item) => [item.attempt_id, item]));
      stamped.forEach((rec) => map.set(rec.attempt_id, rec));
      lsSet('imported_results', Array.from(map.values()));
      return stamped.length;
    }
  }

  async function getAllImportedResults() {
    let items = [];
    try {
      const res = await txPromise('imported_results', 'readonly', (store) => store.getAll());
      items = res.fallback ? lsGet('imported_results', []) : (res.result || []);
    } catch (_) {
      items = lsGet('imported_results', []);
    }
    return items.sort((a, b) => {
      const ta = new Date((a.timing && a.timing.submitted_at) || a.imported_at || 0).getTime();
      const tb = new Date((b.timing && b.timing.submitted_at) || b.imported_at || 0).getTime();
      return tb - ta;
    });
  }

  async function deleteImportedResult(attemptId) {
    try {
      const res = await txPromise('imported_results', 'readwrite', (store) => store.delete(attemptId));
      if (res.fallback) {
        const list = lsGet('imported_results', []).filter((item) => item.attempt_id !== attemptId);
        return lsSet('imported_results', list);
      }
      return true;
    } catch (_) {
      const list = lsGet('imported_results', []).filter((item) => item.attempt_id !== attemptId);
      return lsSet('imported_results', list);
    }
  }

  async function clearImportedResults(packageId) {
    if (!packageId) {
      try {
        const res = await txPromise('imported_results', 'readwrite', (store) => store.clear());
        if (res.fallback) lsSet('imported_results', []);
        return true;
      } catch (_) {
        lsSet('imported_results', []);
        return false;
      }
    }
    const all = await getAllImportedResults();
    const keep = all.filter((item) => item.package_id !== packageId);
    const removeIds = all.filter((item) => item.package_id === packageId).map((i) => i.attempt_id);
    try {
      const res = await txPromise('imported_results', 'readwrite', (store) => {
        removeIds.forEach((id) => store.delete(id));
      });
      if (res.fallback) lsSet('imported_results', keep);
      return true;
    } catch (_) {
      lsSet('imported_results', keep);
      return false;
    }
  }

  // ===== Auto-Save =====
  async function flushAutoSave() {
    if (typeof autoSaveGetter !== 'function') return false;
    const snapshot = autoSaveGetter();
    if (!snapshot) return false;
    const saved = await saveActiveSession(snapshot);
    if (saved && typeof autoSaveCallback === 'function') {
      autoSaveCallback(new Date());
    }
    return saved;
  }

  function startAutoSave(getSnapshotFn, onSavedFn, intervalMs) {
    stopAutoSave();
    autoSaveGetter = getSnapshotFn;
    autoSaveCallback = onSavedFn;
    const ms = typeof intervalMs === 'number' && intervalMs >= 1000 ? intervalMs : 5000;
    autoSaveTimer = global.setInterval(() => {
      flushAutoSave();
    }, ms);
  }

  function stopAutoSave() {
    if (autoSaveTimer) {
      global.clearInterval(autoSaveTimer);
      autoSaveTimer = null;
    }
    autoSaveGetter = null;
    autoSaveCallback = null;
  }

  global.TKADB = {
    init: openDatabase,
    savePackage,
    savePackagesBatch,
    getPackage,
    getAllPackages,
    deletePackage,
    deleteSeedPackages,
    estimateStorage,
    saveActiveSession,
    getActiveSession,
    clearActiveSession,
    saveAttempt,
    getAllAttempts,
    getAttempt,
    deleteAttempt,
    getSetting,
    setSetting,
    saveImportedResults,
    getAllImportedResults,
    deleteImportedResult,
    clearImportedResults,
    startAutoSave,
    stopAutoSave,
    flushAutoSave
  };
})(window);
