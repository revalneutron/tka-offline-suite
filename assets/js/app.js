(function (global) {
  'use strict';

  const DEFAULT_PIN = '1234';
  const UNLOCK_STORAGE_KEY = 'tka_teacher_unlocked';
  const PKG_PAGE_SIZE = 10;

  const teacherState = {
    unlocked: false,
    activeTab: 'recap', // 'recap' | 'items' | 'packages'
    importedResults: [],
    selectedPackageFilter: '',
    selectedMapelFilter: '',
    searchQuery: '',
    sortBy: 'score', // 'score' | 'nama' | 'kelas' | 'duration_seconds' | 'submitted_at'
    sortDir: 'desc',
    onlyRevision: false,
    pkgSearch: '',
    pkgMapelFilter: '',
    pkgPage: 1
  };

  function el(id) {
    return document.getElementById(id);
  }

  function esc(val) {
    return global.TKAExamEngine.escapeHtml(val);
  }

  function toast(msg, type) {
    if (global.TKAExamEngine && typeof global.TKAExamEngine.showToast === 'function') {
      global.TKAExamEngine.showToast(msg, type);
    }
  }

  function on(id, eventName, handler) {
    const node = el(id);
    if (!node) {
      console.warn('Elemen #' + id + ' tidak ditemukan saat binding event "' + eventName + '".');
      return null;
    }
    node.addEventListener(eventName, handler);
    return node;
  }

  function showDiagnosticsMessage(message, type) {
    const out = el('scale-diagnostics-output');
    if (!out) return;
    out.classList.remove('hidden');
    const cls = type === 'error' ? 'diag-message is-error' : 'diag-message is-loading';
    out.innerHTML = '<div class="' + cls + '">' + esc(message) + '</div>';
  }

  // ===== PIN Hashing (SHA-256 + Salt, offline safe) =====
  async function hashPin(pin, salt) {
    const input = String(salt) + ':' + String(pin);
    if (global.crypto && global.crypto.subtle && global.TextEncoder) {
      const data = new TextEncoder().encode(input);
      const buf = await global.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    // Lightweight fallback hash for non-WebCrypto contexts
    let h = 2166136261;
    for (let i = 0; i < input.length; i += 1) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'fb-' + (h >>> 0).toString(16);
  }

  function generateSalt() {
    if (global.crypto && global.crypto.getRandomValues) {
      const arr = new Uint8Array(8);
      global.crypto.getRandomValues(arr);
      return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    return Math.random().toString(36).slice(2, 10);
  }

  async function ensureDefaultTeacherPin() {
    const existingHash = await global.TKADB.getSetting('teacher_pin_hash', null);
    if (!existingHash) {
      const salt = generateSalt();
      const hash = await hashPin(DEFAULT_PIN, salt);
      await global.TKADB.setSetting('teacher_pin_salt', salt);
      await global.TKADB.setSetting('teacher_pin_hash', hash);
      await global.TKADB.setSetting('teacher_pin_is_default', true);
    }
  }

  async function verifyTeacherPin(inputPin) {
    const salt = await global.TKADB.getSetting('teacher_pin_salt', '');
    const storedHash = await global.TKADB.getSetting('teacher_pin_hash', '');
    if (!storedHash) return inputPin === DEFAULT_PIN;
    const candidateHash = await hashPin(inputPin, salt);
    return candidateHash === storedHash;
  }

  async function updateTeacherPin(oldPin, newPin) {
    const ok = await verifyTeacherPin(oldPin);
    if (!ok) return { success: false, error: 'PIN lama tidak sesuai.' };
    if (!/^\d{4,8}$/.test(newPin)) {
      return { success: false, error: 'PIN baru harus berupa 4 sampai 8 digit angka.' };
    }
    const salt = generateSalt();
    const hash = await hashPin(newPin, salt);
    await global.TKADB.setSetting('teacher_pin_salt', salt);
    await global.TKADB.setSetting('teacher_pin_hash', hash);
    await global.TKADB.setSetting('teacher_pin_is_default', false);
    return { success: true };
  }

  // ===== Router (Mode Siswa <-> Mode Guru) =====
  async function navigateToMode(mode) {
    if (mode === 'guru') {
      if (global.TKAExamEngine.isExamActive()) {
        await global.TKADB.flushAutoSave();
        const proceed = global.confirm(
          'Sesi ujian siswa sedang berlangsung. Jawaban sudah tersimpan otomatis di perangkat.\n\nLanjutkan membuka Mode Guru?'
        );
        if (!proceed) {
          if (global.location.hash === '#guru') {
            global.history.replaceState(null, '', '#siswa');
          }
          return;
        }
      }
      if (global.location.hash !== '#guru') {
        global.history.replaceState(null, '', '#guru');
      }
      await enterTeacherMode();
    } else {
      if (global.location.hash !== '#siswa') {
        global.history.replaceState(null, '', '#siswa');
      }
      await global.TKAExamEngine.refreshPackages();
      if (global.TKAExamEngine.isExamActive()) {
        global.TKAExamEngine.setView('exam');
      } else {
        const resumed = await global.TKAExamEngine.tryAutoResumeSession();
        if (!resumed) global.TKAExamEngine.showLanding();
      }
    }
  }

  async function enterTeacherMode() {
    global.TKAExamEngine.setView('teacher');
    const isDefault = await global.TKADB.getSetting('teacher_pin_is_default', true);
    const hint = el('teacher-default-pin-hint');
    if (hint) {
      hint.classList.toggle('hidden', !isDefault);
    }

    const lockedPanel = el('teacher-lock-panel');
    const dashboard = el('teacher-dashboard');
    if (teacherState.unlocked) {
      lockedPanel.classList.add('hidden');
      dashboard.classList.remove('hidden');
      await refreshTeacherData();
      renderTeacherView();
    } else {
      lockedPanel.classList.remove('hidden');
      dashboard.classList.add('hidden');
      const pinInput = el('input-teacher-pin');
      if (pinInput) {
        pinInput.value = '';
        pinInput.focus();
      }
    }
  }

  function lockTeacherMode() {
    teacherState.unlocked = false;
    try {
      global.sessionStorage.removeItem(UNLOCK_STORAGE_KEY);
    } catch (_) {
      // ignore
    }
    el('teacher-lock-panel').classList.remove('hidden');
    el('teacher-dashboard').classList.add('hidden');
    el('teacher-pin-error').classList.add('hidden');
    el('input-teacher-pin').value = '';
    toast('Mode Guru dikunci.', 'info');
  }

  async function refreshTeacherData() {
    await global.TKAExamEngine.refreshPackages();
    const rawImported = await global.TKADB.getAllImportedResults();
    teacherState.importedResults = rawImported
      .map((r) => global.TKAAnalytics.normalizeResultRecord(r, r.source || 'import_json'))
      .filter(Boolean);
    syncFilterOptions();
  }

  function getFilteredResults() {
    return teacherState.importedResults.filter((rec) => {
      if (teacherState.selectedMapelFilter && rec.mapel !== teacherState.selectedMapelFilter) {
        return false;
      }
      if (teacherState.selectedPackageFilter && rec.package_id !== teacherState.selectedPackageFilter) {
        return false;
      }
      return true;
    });
  }

  function getActivePackageForAnalysis(filteredRecords) {
    const pkgId = teacherState.selectedPackageFilter ||
      (filteredRecords.length > 0 ? filteredRecords[0].package_id : '');
    if (!pkgId) return null;
    return global.TKAExamEngine.getPackageById(pkgId);
  }

  function syncFilterOptions() {
    const mapelSelect = el('filter-teacher-mapel');
    const pkgSelect = el('filter-teacher-package');
    if (!mapelSelect || !pkgSelect) return;

    const groups = global.TKAAnalytics.groupByPackage(teacherState.importedResults);
    const mapels = Array.from(new Set(groups.map((g) => g.mapel))).sort();

    if (teacherState.selectedMapelFilter && !mapels.includes(teacherState.selectedMapelFilter)) {
      teacherState.selectedMapelFilter = '';
    }

    mapelSelect.innerHTML =
      '<option value="">Semua Mapel (' + mapels.length + ')</option>' +
      mapels.map((m) => {
        const sel = m === teacherState.selectedMapelFilter ? ' selected' : '';
        return '<option value="' + esc(m) + '"' + sel + '>' + esc(m) + '</option>';
      }).join('');

    const filteredGroups = teacherState.selectedMapelFilter
      ? groups.filter((g) => g.mapel === teacherState.selectedMapelFilter)
      : groups;

    if (
      teacherState.selectedPackageFilter &&
      !filteredGroups.some((g) => g.package_id === teacherState.selectedPackageFilter)
    ) {
      teacherState.selectedPackageFilter = filteredGroups.length > 0 ? filteredGroups[0].package_id : '';
    } else if (!teacherState.selectedPackageFilter && filteredGroups.length > 0) {
      // Auto-select first package so item analysis always compares matching package items cleanly
      teacherState.selectedPackageFilter = filteredGroups[0].package_id;
    }

    pkgSelect.innerHTML = filteredGroups.length === 0
      ? '<option value="">Belum ada data hasil</option>'
      : filteredGroups.map((g) => {
          const sel = g.package_id === teacherState.selectedPackageFilter ? ' selected' : '';
          return (
            '<option value="' + esc(g.package_id) + '"' + sel + '>' +
              esc(g.package_id + ' — ' + g.mapel + ' (' + g.count + ' siswa)') +
            '</option>'
          );
        }).join('');
  }

  function setTeacherTab(tabName) {
    teacherState.activeTab = tabName;
    document.querySelectorAll('.teacher-tab-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-teacher-tab') === tabName);
    });
    ['recap', 'items', 'packages'].forEach((name) => {
      const panel = el('teacher-tab-' + name);
      if (panel) panel.classList.toggle('hidden', name !== tabName);
    });
    const sharedToolbar = el('teacher-shared-toolbar');
    if (sharedToolbar) {
      sharedToolbar.classList.toggle('hidden', tabName === 'packages');
    }
    renderTeacherView();
  }

  function renderTeacherView() {
    if (!teacherState.unlocked) return;
    const totalImportedBadge = el('teacher-total-badge');
    if (totalImportedBadge) {
      totalImportedBadge.textContent = teacherState.importedResults.length + ' hasil tersimpan';
    }

    if (teacherState.activeTab === 'recap') {
      renderRecapTab();
    } else if (teacherState.activeTab === 'items') {
      renderItemsTab();
    } else {
      renderPackagesTab();
    }
  }

  // ===== TAB 1: REKAP KELAS =====
  function renderRecapTab() {
    const filtered = getFilteredResults();
    const recap = global.TKAAnalytics.computeClassRecap(filtered);
    const hasData = filtered.length > 0;

    el('recap-empty').classList.toggle('hidden', hasData);
    el('recap-content').classList.toggle('hidden', !hasData);
    el('btn-export-recap-csv').disabled = !hasData;
    el('btn-clear-pkg-results').disabled = !hasData;

    if (!hasData) return;

    el('kpi-total-students').textContent = recap.totalStudents;
    el('kpi-avg-score').textContent = recap.averageScore.toFixed(1).replace(/\.0$/, '');
    el('kpi-high-score').textContent = recap.highestScore.toFixed(1).replace(/\.0$/, '');
    el('kpi-low-score').textContent = recap.lowestScore.toFixed(1).replace(/\.0$/, '');
    el('kpi-avg-duration').textContent = global.TKAAnalytics.formatDurationShort(recap.averageDurationSeconds);
    el('kpi-pass-rate').textContent = recap.passRate + '%';
    el('kpi-pass-sub').textContent = recap.passCount + ' dari ' + recap.totalStudents + ' tuntas (≥75)';

    // Score Distribution Chart
    const distContainer = el('score-distribution-chart');
    distContainer.innerHTML = recap.scoreDistribution
      .map((b) => (
        '<div class="dist-col">' +
          '<div class="dist-bar-wrap">' +
            '<span class="dist-count">' + b.count + '</span>' +
            '<div class="dist-bar ' + b.cls + '" style="height:' + Math.max(b.count > 0 ? 10 : 2, b.pct) + '%" title="' + b.count + ' siswa (' + b.pct + '%)"></div>' +
          '</div>' +
          '<span class="dist-label">' + b.label + '</span>' +
          '<span class="dist-pct">' + b.pct + '%</span>' +
        '</div>'
      ))
      .join('');

    // Student Table (Search + Sort)
    const q = teacherState.searchQuery.trim().toLowerCase();
    let rows = recap.students.filter((s) => {
      if (!q) return true;
      return s.nama.toLowerCase().includes(q) || s.kelas.toLowerCase().includes(q);
    });

    const dir = teacherState.sortDir === 'asc' ? 1 : -1;
    rows = rows.sort((a, b) => {
      const key = teacherState.sortBy;
      if (key === 'nama' || key === 'kelas') {
        return a[key].localeCompare(b[key]) * dir;
      }
      if (key === 'submitted_at') {
        return (new Date(a.submitted_at).getTime() - new Date(b.submitted_at).getTime()) * dir;
      }
      return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * dir;
    });

    const tbody = el('recap-table-body');
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="text-center muted">Tidak ada siswa yang cocok dengan pencarian.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((s, idx) => {
        const scoreClass = s.score >= 75 ? 'score-good' : s.score >= 50 ? 'score-mid' : 'score-low';
        const reasonTag = s.submit_reason === 'waktu_habis'
          ? '<span class="mini-tag tag-warn">Auto</span>'
          : '<span class="mini-tag">Manual</span>';
        return (
          '<tr>' +
            '<td class="text-center">' + (idx + 1) + '</td>' +
            '<td><strong>' + esc(s.nama) + '</strong><div class="cell-sub">' + esc(s.package_id) + ' · ' + reasonTag + '</div></td>' +
            '<td>' + esc(s.kelas) + '</td>' +
            '<td class="text-center"><span class="history-score ' + scoreClass + '">' + s.score.toFixed(1).replace(/\.0$/, '') + '</span></td>' +
            '<td class="text-center text-success"><strong>' + s.benar + '</strong></td>' +
            '<td class="text-center text-danger">' + s.salah + '</td>' +
            '<td class="text-center muted">' + s.kosong + '</td>' +
            '<td class="text-center">' + global.TKAAnalytics.formatDurationShort(s.duration_seconds) + '</td>' +
            '<td class="text-right">' +
              '<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-remove-imported="' + esc(s.attempt_id) + '">Hapus</button>' +
            '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  // ===== TAB 2: ANALISIS BUTIR =====
  function renderItemsTab() {
    const filtered = getFilteredResults();
    const pkg = getActivePackageForAnalysis(filtered);
    const analysis = global.TKAAnalytics.computeItemAnalysis(filtered, pkg);
    const hasData = filtered.length > 0 && analysis.items.length > 0;

    el('items-empty').classList.toggle('hidden', hasData);
    el('items-content').classList.toggle('hidden', !hasData);
    el('btn-export-items-csv').disabled = !hasData;

    if (!hasData) return;

    const labelMode = 'Dikotomi (1/0)';
    const pkgLabel = el('items-active-pkg-label');
    if (pkgLabel) {
      pkgLabel.textContent = pkg
        ? (pkg.package_id + ' — ' + pkg.mapel + ' · ' + labelMode)
        : (teacherState.selectedPackageFilter || 'Semua Paket');
    }

    el('item-kpi-total').textContent = analysis.totalItems;
    el('item-kpi-students').textContent = analysis.totalStudents;
    el('item-kpi-avg-p').textContent = analysis.averagePValue.toFixed(2);
    el('item-kpi-revision').textContent = analysis.revisionCount;

    // Ringkasan per Indikator Kisi-kisi
    const indContainer = el('teacher-indikator-summary');
    indContainer.innerHTML = analysis.indicatorSummary
      .map((ind) => (
        '<div class="indikator-item">' +
          '<div class="indikator-head">' +
            '<div>' +
              '<span class="badge-ind">' + esc(ind.indikator_id) + '</span> ' +
              '<strong class="indikator-title">' + esc(ind.topik) + '</strong> ' +
              '<span class="level-chip">' + ind.itemCount + ' butir</span>' +
              (ind.revisionCount > 0 ? ' <span class="revision-pill">' + ind.revisionCount + ' revisi</span>' : '') +
            '</div>' +
            '<div class="indikator-right">' +
              '<span class="indikator-score">' + ind.avgPercent + '%</span>' +
              '<span class="mastery-badge ' + ind.statusClass + '">' + ind.statusLabel + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="indikator-bar-track">' +
            '<div class="indikator-bar-fill ' + ind.statusClass + '" style="width:' + ind.avgPercent + '%"></div>' +
          '</div>' +
          (ind.indikator ? '<div class="indikator-sub">' + esc(ind.indikator) + '</div>' : '') +
        '</div>'
      ))
      .join('');

    // Per-item distractor & difficulty cards
    const shownItems = teacherState.onlyRevision
      ? analysis.items.filter((it) => it.needsRevision)
      : analysis.items;

    const container = el('item-analysis-list');
    if (shownItems.length === 0) {
      container.innerHTML = '<div class="empty-state">Tidak ada butir soal yang ditandai prioritas revisi.</div>';
      return;
    }

    container.innerHTML = shownItems
      .map((it) => {
        const tipe = it.tipe_soal || 'pg_sederhana';
        const typeLabel = global.TKAAnalytics.getQuestionTypeLabel(tipe);
        let bodyHtml = '';
        let rangeBadge = '';

        if (tipe === 'pg_kategori') {
          rangeBadge = '<span class="level-chip">' + (it.statementAnalysis ? it.statementAnalysis.length : 0) + ' pernyataan</span>';
          const stmtRows = (it.statementAnalysis || [])
            .map((st) => {
              const rowCls = st.correctPct >= 75 ? 'is-good' : st.correctPct >= 40 ? 'is-mid' : 'is-low';
              const distText = Object.values(st.countsByCode || {})
                .map((c) => esc(c.code) + ': ' + c.count + ' (' + c.pct + '%)')
                .join(' · ');
              return (
                '<div class="item-stmt-row">' +
                  '<div class="item-stmt-head">' +
                    '<div><span class="cat-stmt-num">' + esc(st.label) + '</span> <span>' + global.TKAExamEngine.renderRichContent(st.text) + '</span></div>' +
                    '<div class="review-badges">' +
                      '<span class="level-chip">Kunci: <strong>' + esc(st.expectedLabel) + '</strong></span>' +
                      '<span class="mastery-badge ' + rowCls + '">Tepat ' + st.correctPct + '%</span>' +
                    '</div>' +
                  '</div>' +
                  '<div class="indikator-bar-track">' +
                    '<div class="indikator-bar-fill ' + rowCls + '" style="width:' + st.correctPct + '%"></div>' +
                  '</div>' +
                  '<div class="indikator-sub">' + distText + (st.blankCount > 0 ? ' · Kosong: ' + st.blankCount + ' (' + st.blankPct + '%)' : '') + '</div>' +
                '</div>'
              );
            })
            .join('');
          bodyHtml = '<div class="item-stmt-list">' + stmtRows + '</div>';
        } else {
          const optKeys = it.optionKeys || [];
          if (optKeys.length > 0) {
            rangeBadge = '<span class="level-chip">Opsi: A–' + esc(optKeys[optKeys.length - 1]) + '</span>';
          }
          const subLabel = tipe === 'pg_kompleks'
            ? '<div class="item-subtype-note">Frekuensi tiap opsi dipilih oleh siswa (satu siswa dapat memilih lebih dari satu opsi).</div>'
            : '';

          const optionBars = optKeys
            .map((key) => {
              const d = it.distribution[key];
              const barCls = d.isKey
                ? 'is-key'
                : d.isDominantWrong
                  ? 'is-dominant-wrong'
                  : d.isDead
                    ? 'is-dead'
                    : 'is-distractor';
              const tag = d.isKey
                ? 'Kunci'
                : d.isDominantWrong
                  ? (tipe === 'pg_kompleks' ? 'Tinggi!' : 'Dominan!')
                  : d.isDead
                    ? 'Mati'
                    : '';
              return (
                '<div class="opt-dist-row">' +
                  '<div class="opt-dist-label">' +
                    '<span class="opt-key-pill ' + barCls + '">' + esc(key) + '</span>' +
                    (tag ? '<span class="opt-mini-flag ' + barCls + '">' + tag + '</span>' : '') +
                  '</div>' +
                  '<div class="opt-dist-track">' +
                    '<div class="opt-dist-fill ' + barCls + '" style="width:' + d.pct + '%"></div>' +
                  '</div>' +
                  '<div class="opt-dist-val">' + d.count + ' <span class="muted">(' + d.pct + '%)</span></div>' +
                '</div>'
              );
            })
            .join('');

          const blankDist = it.distribution.blank || { count: 0, pct: 0 };
          const blankBar = (
            '<div class="opt-dist-row">' +
              '<div class="opt-dist-label"><span class="opt-key-pill is-blank">–</span></div>' +
              '<div class="opt-dist-track">' +
                '<div class="opt-dist-fill is-blank" style="width:' + blankDist.pct + '%"></div>' +
              '</div>' +
              '<div class="opt-dist-val">' + blankDist.count + ' <span class="muted">(' + blankDist.pct + '%)</span></div>' +
            '</div>'
          );

          bodyHtml = subLabel + '<div class="opt-dist-grid">' + optionBars + blankBar + '</div>';
        }

        const revisionBlock = it.needsRevision
          ? '<div class="revision-box"><strong>Prioritas Revisi:</strong> ' +
              esc(it.revisionReasons.join(' • ')) +
            '</div>'
          : '';

        const pLabel = 'p = ' + it.pValue.toFixed(2) + ' · ' + it.difficultyLabel;

        return (
          '<article class="item-card' + (it.needsRevision ? ' is-flagged' : '') + '">' +
            '<div class="item-card-head">' +
              '<div class="review-badges">' +
                '<span class="review-num">No. ' + it.nomor + '</span>' +
                '<span class="type-chip type-' + tipe + '">' + esc(typeLabel) + '</span>' +
                '<span class="level-chip">' + esc(it.id) + '</span>' +
                '<span class="badge-ind">' + esc(it.indikator_id) + '</span>' +
                '<span class="level-chip">' + esc(it.level) + '</span>' +
                '<span class="level-chip">Kunci: <strong>' + esc(it.kunciDisplay || it.kunci || '-') + '</strong></span>' +
                rangeBadge +
              '</div>' +
              '<div class="review-badges">' +
                '<span class="mastery-badge ' + it.difficultyClass + '">' + pLabel + '</span>' +
                (it.needsRevision ? '<span class="revision-pill">Prioritas Revisi</span>' : '') +
              '</div>' +
            '</div>' +
            (it.pertanyaan ? '<p class="item-question-snippet">' + global.TKAExamEngine.renderRichContent(it.pertanyaan) + '</p>' : '') +
            bodyHtml +
            '<div class="item-card-meta">' +
              'Benar (1): <strong class="text-success">' + it.correctCount + '</strong> · ' +
              'Salah (0): <strong class="text-danger">' + it.wrongCount + '</strong> · ' +
              'Kosong (0): <strong>' + it.blankCount + '</strong> · ' +
              'Ragu-ragu: <strong class="text-warning">' + it.doubtfulCount + ' (' + it.doubtPct + '%)</strong>' +
            '</div>' +
            revisionBlock +
          '</article>'
        );
      })
      .join('');
  }

  // ===== TAB 3: PAKET & PENGATURAN (with Search, Mapel Filter & Pagination) =====
  function renderPackagesTab() {
    const packages = global.TKAExamEngine.getPackages();
    const container = el('teacher-package-list');
    const pager = el('pkg-pagination');
    const mapelSelect = el('pkg-filter-mapel');
    const summaryEl = el('pkg-catalog-summary');
    if (!container) return;

    const totalQuestionsAll = packages.reduce((sum, p) => sum + ((p.questions && p.questions.length) || 0), 0);
    const seedCount = packages.filter((p) => p && p.is_seed).length;
    if (summaryEl) {
      summaryEl.textContent = packages.length + ' paket · ' + totalQuestionsAll.toLocaleString('id-ID') + ' soal' + (seedCount > 0 ? ' (' + seedCount + ' paket uji)' : '');
    }

    const delSeedBtn = el('btn-clear-seed-packages');
    if (delSeedBtn) {
      delSeedBtn.disabled = seedCount === 0;
    }

    if (mapelSelect) {
      const mapels = Array.from(new Set(packages.map((p) => p.mapel))).sort();
      if (teacherState.pkgMapelFilter && !mapels.includes(teacherState.pkgMapelFilter)) {
        teacherState.pkgMapelFilter = '';
      }
      mapelSelect.innerHTML =
        '<option value="">Semua Mapel</option>' +
        mapels.map((m) => (
          '<option value="' + esc(m) + '"' + (m === teacherState.pkgMapelFilter ? ' selected' : '') + '>' + esc(m) + '</option>'
        )).join('');
    }

    const q = teacherState.pkgSearch.trim().toLowerCase();
    const filtered = packages.filter((pkg) => {
      if (teacherState.pkgMapelFilter && pkg.mapel !== teacherState.pkgMapelFilter) return false;
      if (q) {
        const hay = (pkg.package_id + ' ' + pkg.mapel + ' ' + pkg.paket).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state">Tidak ada paket soal yang cocok dengan filter.</div>';
      if (pager) pager.classList.add('hidden');
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / PKG_PAGE_SIZE));
    teacherState.pkgPage = Math.min(Math.max(1, teacherState.pkgPage), totalPages);
    const start = (teacherState.pkgPage - 1) * PKG_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PKG_PAGE_SIZE);

    container.innerHTML = pageItems
      .map((pkg) => {
        const qCount = (pkg.questions || []).length;
        const firstOpts = pkg.questions && pkg.questions[0] && pkg.questions[0].opsi
          ? Object.keys(pkg.questions[0].opsi).sort()
          : [];
        const optRange = firstOpts.length > 0 ? firstOpts[0] + '–' + firstOpts[firstOpts.length - 1] : '-';
        const hasCode = Boolean(pkg.kode_akses && pkg.kode_akses.trim() !== '');
        const badgeType = pkg.is_builtin
          ? '<span class="muted" style="font-size:0.78rem;">Bawaan</span>'
          : (pkg.is_seed ? '<span class="mini-tag tag-warn">Uji Skala</span>' : '');

        return (
          '<article class="pkg-manage-card" data-pkg-id="' + esc(pkg.package_id) + '">' +
            '<div class="pkg-manage-head">' +
              '<div>' +
                '<div class="review-badges">' +
                  '<span class="badge-mapel">' + esc(pkg.mapel) + '</span>' +
                  '<span class="level-chip">' + esc(pkg.package_id) + '</span>' +
                  '<span class="level-chip">' + qCount + ' soal</span>' +
                  '<span class="level-chip">Opsi ' + esc(optRange) + '</span>' +
                  (hasCode ? '<span class="doubt-chip">Terkunci Kode</span>' : '<span class="mastery-badge is-good">Terbuka</span>') +
                  (pkg.is_seed ? '<span class="mini-tag tag-warn">Seed</span>' : '') +
                '</div>' +
                '<h4 class="pkg-manage-title">' + esc(pkg.paket) + '</h4>' +
              '</div>' +
              (!pkg.is_builtin
                ? '<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-delete-pkg="' + esc(pkg.package_id) + '">Hapus Paket</button>'
                : badgeType) +
            '</div>' +
            '<div class="pkg-config-row">' +
              '<label class="pkg-field">' +
                '<span>Durasi (menit)</span>' +
                '<input type="number" min="1" max="300" value="' + esc(pkg.durasi_menit) + '" data-cfg-durasi="' + esc(pkg.package_id) + '">' +
              '</label>' +
              '<label class="pkg-field">' +
                '<span>Kode Akses (opsional)</span>' +
                '<input type="text" placeholder="Kosongkan jika bebas" value="' + esc(pkg.kode_akses || '') + '" data-cfg-kode="' + esc(pkg.package_id) + '">' +
              '</label>' +
              '<button type="button" class="btn btn-primary btn-sm" data-save-pkg-cfg="' + esc(pkg.package_id) + '">Simpan Pengaturan</button>' +
            '</div>' +
          '</article>'
        );
      })
      .join('');

    if (pager) {
      pager.classList.toggle('hidden', totalPages <= 1);
      el('pkg-page-info').textContent = 'Halaman ' + teacherState.pkgPage + ' dari ' + totalPages + ' (' + filtered.length + ' paket)';
      el('btn-pkg-prev').disabled = teacherState.pkgPage <= 1;
      el('btn-pkg-next').disabled = teacherState.pkgPage >= totalPages;
    }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function getServiceWorkerCacheInfo() {
    return new Promise((resolve) => {
      if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) {
        resolve({ active: false, cacheName: '-', assetCount: 0 });
        return;
      }
      const channel = new MessageChannel();
      const timeout = global.setTimeout(() => resolve({ active: true, cacheName: 'aktif', assetCount: 0 }), 1200);
      channel.port1.onmessage = (event) => {
        global.clearTimeout(timeout);
        resolve({
          active: true,
          cacheName: (event.data && event.data.cacheName) || 'aktif',
          assetCount: (event.data && event.data.assetCount) || 0
        });
      };
      navigator.serviceWorker.controller.postMessage({ type: 'GET_CACHE_INFO' }, [channel.port2]);
    });
  }

  async function runDiagnostics(extraMetrics) {
    const out = el('scale-diagnostics-output');
    const btn = el('btn-run-diagnostics');
    if (!out) return;
    out.classList.remove('hidden');
    const prevText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Mengukur Performa…';
    }
    if (!extraMetrics) {
      showDiagnosticsMessage('Sedang mengukur performa IndexedDB, kuota storage, dan status cache PWA…', 'loading');
    }

    try {
      const tRead0 = performance.now();
      const allPkgs = await global.TKADB.getAllPackages();
      const readMs = Math.round((performance.now() - tRead0) * 100) / 100;

      const totalQuestions = allPkgs.reduce((s, p) => s + ((p.questions && p.questions.length) || 0), 0);
      const seedPkgs = allPkgs.filter((p) => p && p.is_seed).length;
      const approxJsonBytes = new Blob([JSON.stringify(allPkgs)]).size;
      const storage = await global.TKADB.estimateStorage();
      const swInfo = await getServiceWorkerCacheInfo();

      const rows = [
        ['Total Paket di IndexedDB', allPkgs.length + ' paket (' + seedPkgs + ' paket uji)'],
        ['Total Butir Soal', totalQuestions.toLocaleString('id-ID') + ' soal'],
        ['Ukuran Payload JSON', formatBytes(approxJsonBytes)],
        ['Waktu Baca Katalog (IDB)', readMs + ' ms']
      ];

      if (extraMetrics && extraMetrics.genMs !== undefined) {
        rows.push(['Waktu Generate 40 Paket', extraMetrics.genMs + ' ms']);
      }
      if (extraMetrics && extraMetrics.writeMs !== undefined) {
        rows.push(['Waktu Tulis Batch (IDB)', extraMetrics.writeMs + ' ms']);
      }
      rows.push([
        'Kuota Storage Browser',
        storage.supported
          ? formatBytes(storage.usageBytes) + ' / ' + formatBytes(storage.quotaBytes)
          : 'Tidak didukung browser'
      ]);
      rows.push([
        'Service Worker & Cache',
        swInfo.active
          ? swInfo.cacheName + ' (' + swInfo.assetCount + ' aset)'
          : 'Belum aktif / muat ulang'
      ]);

      out.innerHTML = rows
        .map(([k, v]) => '<div class="diag-row"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>')
        .join('');

      if (!extraMetrics) {
        toast('Diagnostik performa & kuota storage diperbarui.', 'info');
      }
    } catch (err) {
      console.error('Gagal menjalankan diagnostik:', err);
      const msg = (err && err.message) ? err.message : String(err);
      showDiagnosticsMessage('Gagal mengukur performa/storage: ' + msg, 'error');
      toast('Gagal mengukur performa & kuota storage.', 'warning');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText || 'Ukur Performa & Kuota Storage';
      }
    }
  }

  async function handleGenerateSeedDataset() {
    if (!global.TKASeedGenerator || typeof global.TKASeedGenerator.generateSeedPackages !== 'function') {
      showDiagnosticsMessage('Error: Modul data/generator_seed.js belum dimuat. Lakukan Hard Refresh (Ctrl+Shift+R).', 'error');
      toast('Modul generator_seed.js belum dimuat.', 'warning');
      return;
    }
    if (!global.TKADB || typeof global.TKADB.savePackagesBatch !== 'function') {
      showDiagnosticsMessage('Error: Versi db.js di cache browser masih lama (savePackagesBatch tidak ditemukan). Lakukan Hard Refresh (Ctrl+Shift+R).', 'error');
      toast('Skrip db.js usang terdeteksi. Muat ulang halaman.', 'warning');
      return;
    }

    const btn = el('btn-generate-seed');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Membangkitkan 40 Paket…';
    }
    showDiagnosticsMessage('Sedang membangkitkan 40 paket uji (1.200 soal) dan menyimpan ke IndexedDB…', 'loading');

    try {
      const tGen0 = performance.now();
      const seedPackages = global.TKASeedGenerator.generateSeedPackages({
        mtkCount: 20,
        bindCount: 20,
        questionsPerPkg: 30
      });
      const genMs = Math.round((performance.now() - tGen0) * 100) / 100;

      const tWrite0 = performance.now();
      const savedCount = await global.TKADB.savePackagesBatch(seedPackages);
      const writeMs = Math.round((performance.now() - tWrite0) * 100) / 100;

      await global.TKAExamEngine.refreshPackages();
      teacherState.pkgPage = 1;
      renderPackagesTab();
      await runDiagnostics({ genMs, writeMs });
      toast(savedCount + ' paket uji (1.200 soal) tersimpan dalam ' + writeMs + ' ms.', 'success');
    } catch (err) {
      console.error('Gagal membangkitkan 40 paket uji:', err);
      const msg = (err && err.message) ? err.message : String(err);
      showDiagnosticsMessage('Gagal membangkitkan 40 paket uji: ' + msg, 'error');
      toast('Gagal membangkitkan dataset uji.', 'warning');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Bangkitkan 40 Paket Uji (1.200 Soal)';
      }
    }
  }

  async function handleClearSeedDataset() {
    const btn = el('btn-clear-seed-packages');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menghapus Paket Uji…';
    }
    try {
      const removed = await global.TKADB.deleteSeedPackages();
      await global.TKAExamEngine.refreshPackages();
      teacherState.pkgPage = 1;
      renderPackagesTab();
      await runDiagnostics();
      toast(removed + ' paket uji berhasil dihapus. Paket bawaan tetap aman.', 'info');
    } catch (err) {
      console.error('Gagal menghapus paket uji:', err);
      const msg = (err && err.message) ? err.message : String(err);
      showDiagnosticsMessage('Gagal menghapus paket uji: ' + msg, 'error');
      toast('Gagal menghapus paket uji.', 'warning');
    } finally {
      if (btn) {
        btn.textContent = 'Hapus Semua Paket Uji';
      }
    }
  }

  // ===== Import Multi-file Hasil Siswa (.json) =====
  async function handleImportResultFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    const validRecords = [];
    const errors = [];

    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      try {
        const text = (await file.text()).replace(/^\uFEFF/, '');
        const parsed = JSON.parse(text);
        // Support either single attempt object or an array of attempts in one file
        const candidates = Array.isArray(parsed) ? parsed : [parsed];
        let okInFile = 0;
        candidates.forEach((cand, idx) => {
          const check = global.TKAAnalytics.validateResultFile(cand, file.name);
          if (check.valid) {
            validRecords.push(check.record);
            okInFile += 1;
          } else {
            errors.push(file.name + (candidates.length > 1 ? ' [#' + (idx + 1) + ']' : '') + ': ' + check.error);
          }
        });
        if (okInFile === 0 && candidates.length === 0) {
          errors.push(file.name + ': Array JSON kosong.');
        }
      } catch (_) {
        errors.push(file.name + ': Format JSON tidak valid.');
      }
    }

    if (validRecords.length > 0) {
      await global.TKADB.saveImportedResults(validRecords);
      await refreshTeacherData();
      // Auto-focus newly imported package when none or single package imported
      const uniquePkgs = Array.from(new Set(validRecords.map((r) => r.package_id)));
      if (uniquePkgs.length === 1) {
        teacherState.selectedMapelFilter = '';
        teacherState.selectedPackageFilter = uniquePkgs[0];
        syncFilterOptions();
      }
      renderTeacherView();
    }

    const reportBox = el('import-status-report');
    if (reportBox) {
      reportBox.classList.remove('hidden', 'alert-success', 'alert-warning', 'alert-danger');
      if (errors.length === 0 && validRecords.length > 0) {
        reportBox.classList.add('alert-success');
        reportBox.textContent = 'Berhasil mengimpor ' + validRecords.length + ' hasil siswa dari ' + fileList.length + ' file.';
        toast(validRecords.length + ' hasil siswa berhasil diimpor.', 'success');
      } else if (validRecords.length > 0) {
        reportBox.classList.add('alert-warning');
        reportBox.textContent = 'Berhasil mengimpor ' + validRecords.length + ' hasil, tetapi ' + errors.length + ' entri dilewati: ' + errors.join(' | ');
        toast(validRecords.length + ' hasil diimpor, ' + errors.length + ' dilewati.', 'warning');
      } else {
        reportBox.classList.add('alert-danger');
        reportBox.textContent = 'Gagal mengimpor file: ' + (errors.join(' | ') || 'Tidak ada data valid.');
        toast('Tidak ada hasil siswa valid yang diimpor.', 'warning');
      }
    }
  }

  async function pullFromLocalAttempts() {
    const localAttempts = await global.TKADB.getAllAttempts();
    if (localAttempts.length === 0) {
      toast('Belum ada riwayat ujian siswa di perangkat ini.', 'info');
      return;
    }
    const normalized = localAttempts
      .map((a) => global.TKAAnalytics.normalizeResultRecord(a, 'riwayat_lokal'))
      .filter(Boolean);
    await global.TKADB.saveImportedResults(normalized);
    await refreshTeacherData();
    renderTeacherView();
    toast(normalized.length + ' hasil dari riwayat lokal berhasil digabungkan.', 'success');
  }

  async function handleImportPackageFile(file) {
    if (!file) return;
    const msgBox = el('pkg-import-status');
    msgBox.classList.remove('hidden', 'alert-success', 'alert-danger');
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '');
      const parsed = JSON.parse(text);
      if (!global.TKAExamEngine.validatePackage(parsed)) {
        msgBox.classList.add('alert-danger');
        msgBox.textContent = 'Struktur paket JSON tidak valid. Wajib memiliki package_id, mapel, paket, durasi_menit, kisi_kisi, dan questions.';
        return;
      }
      parsed.kode_akses = typeof parsed.kode_akses === 'string' ? parsed.kode_akses.trim() : '';
      parsed.is_builtin = false;
      await global.TKADB.savePackage(parsed);
      await global.TKAExamEngine.refreshPackages();
      renderPackagesTab();
      msgBox.classList.add('alert-success');
      msgBox.textContent = 'Paket "' + parsed.package_id + ' — ' + parsed.mapel + '" (' + parsed.questions.length + ' soal) berhasil diimpor!';
      toast('Paket soal baru berhasil ditambahkan.', 'success');
    } catch (_) {
      msgBox.classList.add('alert-danger');
      msgBox.textContent = 'Gagal membaca file JSON. Pastikan sintaks file valid.';
    }
  }

  // ===== Event Binding =====
  function bindTeacherEvents() {
    el('nav-mode-siswa').addEventListener('click', () => navigateToMode('siswa'));
    el('nav-mode-guru').addEventListener('click', () => navigateToMode('guru'));
    el('btn-lock-teacher').addEventListener('click', lockTeacherMode);

    // PIN Unlock
    el('teacher-pin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = el('input-teacher-pin').value.trim();
      const err = el('teacher-pin-error');
      const ok = await verifyTeacherPin(pin);
      if (!ok) {
        err.textContent = 'PIN salah. Silakan coba lagi (default awal: 1234).';
        err.classList.remove('hidden');
        el('input-teacher-pin').select();
        return;
      }
      err.classList.add('hidden');
      teacherState.unlocked = true;
      try {
        global.sessionStorage.setItem(UNLOCK_STORAGE_KEY, '1');
      } catch (_) {
        // ignore
      }
      el('teacher-lock-panel').classList.add('hidden');
      el('teacher-dashboard').classList.remove('hidden');
      await refreshTeacherData();
      renderTeacherView();
      toast('Mode Guru terbuka.', 'success');
    });

    // Teacher Tabs
    document.querySelectorAll('.teacher-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => setTeacherTab(btn.getAttribute('data-teacher-tab')));
    });

    // Package / Mapel Filters
    el('filter-teacher-mapel').addEventListener('change', (e) => {
      teacherState.selectedMapelFilter = e.target.value;
      teacherState.selectedPackageFilter = '';
      syncFilterOptions();
      renderTeacherView();
    });

    el('filter-teacher-package').addEventListener('change', (e) => {
      teacherState.selectedPackageFilter = e.target.value;
      renderTeacherView();
    });

    // Multi-file Result Importer
    const resultInput = el('input-import-results');
    resultInput.addEventListener('change', async (e) => {
      await handleImportResultFiles(e.target.files);
      resultInput.value = '';
    });

    const dropzone = el('results-dropzone');
    ['dragenter', 'dragover'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-dragover');
      });
    });
    dropzone.addEventListener('drop', async (e) => {
      if (e.dataTransfer && e.dataTransfer.files) {
        await handleImportResultFiles(e.dataTransfer.files);
      }
    });

    el('btn-pull-local-attempts').addEventListener('click', pullFromLocalAttempts);

    // Search & Sort Table
    el('input-recap-search').addEventListener('input', (e) => {
      teacherState.searchQuery = e.target.value;
      renderRecapTab();
    });

    el('select-recap-sort').addEventListener('change', (e) => {
      const [key, dir] = e.target.value.split(':');
      teacherState.sortBy = key;
      teacherState.sortDir = dir;
      renderRecapTab();
    });

    el('recap-table-body').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-remove-imported]');
      if (!btn) return;
      const id = btn.getAttribute('data-remove-imported');
      await global.TKADB.deleteImportedResult(id);
      await refreshTeacherData();
      renderTeacherView();
      toast('Satu data hasil siswa dihapus dari rekap.', 'info');
    });

    el('btn-clear-pkg-results').addEventListener('click', async () => {
      const pkgId = teacherState.selectedPackageFilter;
      const label = pkgId ? 'paket ' + pkgId : 'semua paket';
      if (!global.confirm('Hapus semua data hasil siswa yang diimpor untuk ' + label + '?')) return;
      await global.TKADB.clearImportedResults(pkgId || undefined);
      await refreshTeacherData();
      renderTeacherView();
      toast('Data rekap berhasil dibersihkan.', 'info');
    });

    // Export Recap CSV
    el('btn-export-recap-csv').addEventListener('click', () => {
      const filtered = getFilteredResults();
      if (filtered.length === 0) return;
      const recap = global.TKAAnalytics.computeClassRecap(filtered);
      const pkg = getActivePackageForAnalysis(filtered);
      const csv = global.TKAAnalytics.buildRecapCsv(recap, pkg || { package_id: teacherState.selectedPackageFilter });
      const slug = global.TKAExamEngine.slugify(teacherState.selectedPackageFilter || 'semua');
      global.TKAExamEngine.downloadFile(csv, 'rekap-kelas-' + slug + '.csv', 'text/csv;charset=utf-8');
      toast('Rekap kelas (.csv) berhasil diunduh.', 'success');
    });

    // Item Analysis Filter & Export
    el('toggle-only-revision').addEventListener('change', (e) => {
      teacherState.onlyRevision = e.target.checked;
      renderItemsTab();
    });

    el('btn-export-items-csv').addEventListener('click', () => {
      const filtered = getFilteredResults();
      if (filtered.length === 0) return;
      const pkg = getActivePackageForAnalysis(filtered);
      const analysis = global.TKAAnalytics.computeItemAnalysis(filtered, pkg);
      const csv = global.TKAAnalytics.buildItemAnalysisCsv(analysis, pkg || { package_id: teacherState.selectedPackageFilter });
      const slug = global.TKAExamEngine.slugify(teacherState.selectedPackageFilter || 'semua');
      global.TKAExamEngine.downloadFile(csv, 'analisis-butir-' + slug + '.csv', 'text/csv;charset=utf-8');
      toast('Analisis butir (.csv) berhasil diunduh.', 'success');
    });

    // Package Management Events
    const pkgFileInput = el('input-import-package');
    pkgFileInput.addEventListener('change', async (e) => {
      if (e.target.files && e.target.files[0]) {
        await handleImportPackageFile(e.target.files[0]);
      }
      pkgFileInput.value = '';
    });

    on('pkg-search-input', 'input', (e) => {
      teacherState.pkgSearch = e.target.value;
      teacherState.pkgPage = 1;
      renderPackagesTab();
    });

    on('pkg-filter-mapel', 'change', (e) => {
      teacherState.pkgMapelFilter = e.target.value;
      teacherState.pkgPage = 1;
      renderPackagesTab();
    });

    on('btn-pkg-prev', 'click', () => {
      teacherState.pkgPage = Math.max(1, teacherState.pkgPage - 1);
      renderPackagesTab();
    });

    on('btn-pkg-next', 'click', () => {
      teacherState.pkgPage += 1;
      renderPackagesTab();
    });

    on('btn-generate-seed', 'click', handleGenerateSeedDataset);
    on('btn-clear-seed-packages', 'click', handleClearSeedDataset);
    on('btn-run-diagnostics', 'click', () => runDiagnostics());

    el('teacher-package-list').addEventListener('click', async (e) => {
      const saveBtn = e.target.closest('[data-save-pkg-cfg]');
      if (saveBtn) {
        const pkgId = saveBtn.getAttribute('data-save-pkg-cfg');
        const pkg = global.TKAExamEngine.getPackageById(pkgId);
        if (!pkg) return;
        const durInput = document.querySelector('[data-cfg-durasi="' + pkgId + '"]');
        const kodeInput = document.querySelector('[data-cfg-kode="' + pkgId + '"]');
        const durasi = Math.max(1, Math.min(300, Number(durInput.value) || pkg.durasi_menit));
        const kode = kodeInput.value.trim();

        const updated = { ...pkg, durasi_menit: durasi, kode_akses: kode };
        await global.TKADB.savePackage(updated);
        await global.TKAExamEngine.refreshPackages();
        renderPackagesTab();
        toast('Pengaturan paket ' + pkgId + ' tersimpan (' + durasi + ' mnt' + (kode ? ', terkunci kode' : ', bebas') + ').', 'success');
        return;
      }

      const delBtn = e.target.closest('[data-delete-pkg]');
      if (delBtn) {
        const pkgId = delBtn.getAttribute('data-delete-pkg');
        if (!global.confirm('Hapus paket kustom "' + pkgId + '" dari penyimpanan perangkat ini?')) return;
        await global.TKADB.deletePackage(pkgId);
        await global.TKAExamEngine.refreshPackages();
        renderPackagesTab();
        toast('Paket ' + pkgId + ' dihapus.', 'info');
      }
    });

    // Change PIN Form
    el('change-pin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const oldPin = el('input-old-pin').value.trim();
      const newPin = el('input-new-pin').value.trim();
      const confirmPin = el('input-confirm-pin').value.trim();
      const statusBox = el('change-pin-status');
      statusBox.classList.remove('hidden', 'alert-success', 'alert-danger');

      if (newPin !== confirmPin) {
        statusBox.classList.add('alert-danger');
        statusBox.textContent = 'Konfirmasi PIN baru tidak cocok.';
        return;
      }

      const res = await updateTeacherPin(oldPin, newPin);
      if (!res.success) {
        statusBox.classList.add('alert-danger');
        statusBox.textContent = res.error;
        return;
      }

      el('change-pin-form').reset();
      el('teacher-default-pin-hint').classList.add('hidden');
      statusBox.classList.add('alert-success');
      statusBox.textContent = 'PIN Mode Guru berhasil diperbarui!';
      toast('PIN Mode Guru berhasil diubah.', 'success');
    });

    global.addEventListener('hashchange', () => {
      const target = global.location.hash === '#guru' ? 'guru' : 'siswa';
      navigateToMode(target);
    });
  }

  async function bootstrap() {
    try {
      teacherState.unlocked = global.sessionStorage.getItem(UNLOCK_STORAGE_KEY) === '1';
    } catch (_) {
      teacherState.unlocked = false;
    }

    try {
      await global.TKAExamEngine.init({ skipAutoView: true });
      await ensureDefaultTeacherPin();
      bindTeacherEvents();

      if (global.location.hash === '#guru') {
        await enterTeacherMode();
      } else {
        const resumed = await global.TKAExamEngine.tryAutoResumeSession();
        if (!resumed) {
          global.TKAExamEngine.showLanding();
        }
      }
    } catch (err) {
      console.error('Gagal menginisialisasi aplikasi TKA Offline Suite:', err);
      const summary = el('pkg-catalog-summary');
      if (summary) summary.textContent = 'Gagal memuat katalog (cek console)';
      showDiagnosticsMessage('Inisialisasi gagal: ' + ((err && err.message) || String(err)), 'error');
      toast('Terjadi kendala inisialisasi. Lakukan Hard Refresh.', 'warning');
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);

  global.TKATeacher = {
    navigateToMode,
    refreshTeacherData
  };
})(window);
