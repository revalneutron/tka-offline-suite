(function (global) {
  'use strict';

  const DEFAULT_PACKAGE_URLS = [
    './data/sample_paket_mtk_01.json',
    './data/sample_paket_bind_01.json'
  ];
  const AUTOSAVE_INTERVAL_MS = 5000;
  const OPTION_KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];

  const state = {
    view: 'landing', // 'landing' | 'exam' | 'result'
    packages: [],
    selectedPackageId: null,
    session: null,
    currentPackage: null,
    currentAttempt: null,
    resultFilter: 'all', // 'all' | 'benar' | 'salah' | 'kosong'
    timerId: null,
    deferredInstallPrompt: null,
    toastTimerId: null,
    isSubmitting: false,
    studentMapelFilter: '',
    studentPackageSearch: '',
    lastCatalogLoadMs: 0
  };

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, '0');
  }

  function formatDurationClock(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) {
      return pad2(hours) + ':' + pad2(minutes) + ':' + pad2(seconds);
    }
    return pad2(minutes) + ':' + pad2(seconds);
  }

  function formatHumanDuration(totalSeconds) {
    const sec = Math.max(0, Math.round(totalSeconds));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      const rm = m % 60;
      return h + ' jam ' + rm + ' mnt ' + s + ' dtk';
    }
    return m + ' mnt ' + s + ' dtk';
  }

  function formatTimeStamp(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '-';
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function formatDateTimeID(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '-';
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(d);
    } catch (_) {
      return d.toLocaleString();
    }
  }

  function slugify(str) {
    return String(str || 'siswa')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'siswa';
  }

  function showToast(message, type) {
    const toast = el('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.className = 'toast show ' + (type ? 'toast-' + type : 'toast-info');
    if (state.toastTimerId) {
      global.clearTimeout(state.toastTimerId);
    }
    state.toastTimerId = global.setTimeout(() => {
      toast.classList.remove('show');
    }, 3200);
  }

  function setView(viewName) {
    state.view = viewName;
    ['landing', 'exam', 'result', 'teacher'].forEach((name) => {
      const node = el('view-' + name);
      if (node) {
        node.classList.toggle('hidden', name !== viewName);
      }
    });
    const modeChip = el('header-context');
    if (modeChip) {
      if (viewName === 'exam') modeChip.textContent = 'Ujian Berlangsung';
      else if (viewName === 'result') modeChip.textContent = 'Hasil & Pembahasan';
      else if (viewName === 'teacher') modeChip.textContent = 'Mode Guru';
      else modeChip.textContent = 'Mode Siswa';
    }
    const navSiswa = el('nav-mode-siswa');
    const navGuru = el('nav-mode-guru');
    if (navSiswa && navGuru) {
      const isTeacher = viewName === 'teacher';
      navSiswa.classList.toggle('is-active', !isTeacher);
      navGuru.classList.toggle('is-active', isTeacher);
    }
    global.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function updateNetworkBadge() {
    const badge = el('network-status');
    if (!badge) return;
    const online = navigator.onLine;
    badge.textContent = online ? 'Offline Siap' : 'Mode Offline';
    badge.classList.toggle('is-offline', !online);
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              if (!isExamActive()) {
                showToast('Pembaruan aplikasi siap. Muat ulang halaman untuk versi terbaru.', 'info');
              }
            }
          });
        });
      })
      .catch((err) => {
        console.warn('Service Worker gagal didaftarkan:', err);
      });
  }

  function setupInstallPrompt() {
    const installBtn = el('btn-install-pwa');
    global.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      state.deferredInstallPrompt = event;
      if (installBtn) installBtn.classList.remove('hidden');
    });

    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (!state.deferredInstallPrompt) return;
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        installBtn.classList.add('hidden');
      });
    }

    global.addEventListener('appinstalled', () => {
      if (installBtn) installBtn.classList.add('hidden');
      showToast('Aplikasi berhasil dipasang ke perangkat.', 'success');
    });
  }

  async function loadPackages() {
    const t0 = performance.now();
    const stored = await global.TKADB.getAllPackages();
    const map = new Map();
    stored.forEach((pkg) => {
      if (pkg && pkg.package_id) map.set(pkg.package_id, pkg);
    });

    for (let i = 0; i < DEFAULT_PACKAGE_URLS.length; i += 1) {
      try {
        const response = await fetch(DEFAULT_PACKAGE_URLS[i], { cache: 'no-cache' });
        if (response.ok) {
          const samplePkg = await response.json();
          if (validatePackage(samplePkg) && !map.has(samplePkg.package_id)) {
            samplePkg.is_builtin = true;
            samplePkg.kode_akses = typeof samplePkg.kode_akses === 'string' ? samplePkg.kode_akses : '';
            map.set(samplePkg.package_id, samplePkg);
            await global.TKADB.savePackage(samplePkg);
          }
        }
      } catch (_) {
        // Offline without cache or fetch blocked; rely on IndexedDB packages.
      }
    }

    state.packages = Array.from(map.values()).sort((a, b) =>
      String(a.package_id).localeCompare(String(b.package_id))
    );
    state.lastCatalogLoadMs = Math.round((performance.now() - t0) * 100) / 100;

    if (!state.selectedPackageId || !map.has(state.selectedPackageId)) {
      state.selectedPackageId = state.packages.length > 0 ? state.packages[0].package_id : null;
    }
  }

  async function refreshPackages() {
    await loadPackages();
    renderPackageSelector();
    return state.packages;
  }

  function validatePackage(pkg) {
    return (
      pkg &&
      typeof pkg === 'object' &&
      typeof pkg.package_id === 'string' &&
      typeof pkg.mapel === 'string' &&
      typeof pkg.paket === 'string' &&
      typeof pkg.durasi_menit === 'number' &&
      Array.isArray(pkg.kisi_kisi) &&
      Array.isArray(pkg.questions) &&
      pkg.questions.length > 0
    );
  }

  function getPackageById(id) {
    return state.packages.find((pkg) => pkg.package_id === id) || null;
  }

  function renderPackageSelector() {
    const select = el('select-paket');
    const startBtn = el('btn-start-exam');
    const filterWrap = el('student-pkg-filter-wrap');
    const mapelFilter = el('student-filter-mapel');
    const countLabel = el('student-pkg-count');
    if (!select) return;

    if (state.packages.length === 0) {
      if (filterWrap) filterWrap.classList.add('hidden');
      select.innerHTML = '<option value="">Tidak ada paket soal tersedia</option>';
      select.disabled = true;
      if (startBtn) startBtn.disabled = true;
      renderKisiPreview(null);
      return;
    }

    // Show compact filter & search automatically when catalog grows beyond 5 packages
    const showFilter = state.packages.length > 5;
    if (filterWrap) {
      filterWrap.classList.toggle('hidden', !showFilter);
    }
    if (!showFilter) {
      state.studentMapelFilter = '';
      state.studentPackageSearch = '';
      const searchEl = el('student-search-paket');
      if (searchEl) searchEl.value = '';
      if (mapelFilter) mapelFilter.value = '';
    }
    if (mapelFilter && showFilter) {
      const mapels = Array.from(new Set(state.packages.map((p) => p.mapel))).sort();
      mapelFilter.innerHTML =
        '<option value="">Semua Mapel</option>' +
        mapels.map((m) => (
          '<option value="' + escapeHtml(m) + '"' + (m === state.studentMapelFilter ? ' selected' : '') + '>' + escapeHtml(m) + '</option>'
        )).join('');
    }

    const q = state.studentPackageSearch.trim().toLowerCase();
    const visiblePackages = state.packages.filter((pkg) => {
      if (state.studentMapelFilter && pkg.mapel !== state.studentMapelFilter) return false;
      if (q) {
        const hay = (pkg.package_id + ' ' + pkg.mapel + ' ' + pkg.paket).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (countLabel) {
      countLabel.textContent = visiblePackages.length + ' / ' + state.packages.length + ' paket';
    }

    if (visiblePackages.length === 0) {
      select.innerHTML = '<option value="">Tidak ada paket cocok dengan pencarian</option>';
      select.disabled = true;
      if (startBtn) startBtn.disabled = true;
      renderKisiPreview(null);
      return;
    }

    if (!visiblePackages.some((p) => p.package_id === state.selectedPackageId)) {
      state.selectedPackageId = visiblePackages[0].package_id;
    }

    select.disabled = false;
    if (startBtn) startBtn.disabled = false;

    select.innerHTML = visiblePackages
      .map((pkg) => {
        const selected = pkg.package_id === state.selectedPackageId ? ' selected' : '';
        const lockLabel = pkg.kode_akses ? ' [Kode]' : '';
        const label = pkg.mapel + ' — ' + pkg.paket + ' (' + pkg.questions.length + ' soal, ' + pkg.durasi_menit + ' mnt)' + lockLabel;
        return '<option value="' + escapeHtml(pkg.package_id) + '"' + selected + '>' + escapeHtml(label) + '</option>';
      })
      .join('');

    updateAccessCodeField(getPackageById(state.selectedPackageId));
    renderKisiPreview(getPackageById(state.selectedPackageId));
  }

  function updateAccessCodeField(pkg) {
    const group = el('access-code-group');
    const input = el('input-kode-akses');
    if (!group || !input) return;
    const needsCode = Boolean(pkg && pkg.kode_akses && pkg.kode_akses.trim() !== '');
    group.classList.toggle('hidden', !needsCode);
    input.required = needsCode;
    if (!needsCode) input.value = '';
  }

  function renderKisiPreview(pkg) {
    const metaContainer = el('package-meta-summary');
    const body = el('kisi-preview-body');
    const countBadge = el('kisi-count-badge');

    if (!pkg) {
      if (metaContainer) metaContainer.innerHTML = '<p class="muted">Pilih paket soal untuk melihat ringkasan dan kisi-kisi.</p>';
      if (body) body.innerHTML = '';
      if (countBadge) countBadge.textContent = '0 indikator';
      return;
    }

    if (countBadge) {
      countBadge.textContent = pkg.kisi_kisi.length + ' indikator';
    }

    if (metaContainer) {
      metaContainer.innerHTML = [
        '<div class="meta-pill"><span>Mapel</span><strong>' + escapeHtml(pkg.mapel) + '</strong></div>',
        '<div class="meta-pill"><span>Jumlah Soal</span><strong>' + pkg.questions.length + ' butir</strong></div>',
        '<div class="meta-pill"><span>Durasi</span><strong>' + pkg.durasi_menit + ' menit</strong></div>',
        '<div class="meta-pill"><span>Jenjang</span><strong>' + escapeHtml(pkg.jenjang || 'SMA/SMK') + '</strong></div>'
      ].join('');
    }

    const descEl = el('package-description');
    if (descEl) {
      descEl.textContent = pkg.deskripsi || 'Simulasi try-out offline lengkap dengan penilaian otomatis dan pembahasan tiap soal.';
    }

    if (body) {
      body.innerHTML = pkg.kisi_kisi
        .map((item, idx) => {
          const count = pkg.questions.filter((q) => q.indikator_id === item.id).length || item.jumlah_soal || 0;
          return (
            '<tr>' +
              '<td><span class="badge-ind">' + escapeHtml(item.id) + '</span></td>' +
              '<td>' +
                '<div class="kisi-topic">' + escapeHtml(item.topik || ('Indikator ' + (idx + 1))) + '</div>' +
                '<div class="kisi-desc">' + escapeHtml(item.indikator) + '</div>' +
              '</td>' +
              '<td class="text-center"><span class="level-chip">' + escapeHtml(item.level || '-') + '</span></td>' +
              '<td class="text-center"><strong>' + count + '</strong></td>' +
            '</tr>'
          );
        })
        .join('');
    }
  }

  async function renderHistory() {
    const container = el('history-section');
    const list = el('history-list');
    if (!container || !list) return;

    const attempts = await global.TKADB.getAllAttempts();
    if (attempts.length === 0) {
      container.classList.add('hidden');
      return;
    }

    container.classList.remove('hidden');
    list.innerHTML = attempts
      .slice(0, 6)
      .map((item) => {
        const score = item.summary ? item.summary.score : 0;
        const scoreClass = score >= 75 ? 'score-good' : score >= 50 ? 'score-mid' : 'score-low';
        return (
          '<article class="history-item">' +
            '<div class="history-info">' +
              '<div class="history-title">' + escapeHtml(item.paket || item.package_id) + '</div>' +
              '<div class="history-meta">' +
                escapeHtml(item.student ? item.student.nama : '-') + ' · ' +
                escapeHtml(item.student ? item.student.kelas : '-') + ' · ' +
                escapeHtml(formatDateTimeID(item.timing && item.timing.submitted_at)) +
              '</div>' +
            '</div>' +
            '<div class="history-actions">' +
              '<span class="history-score ' + scoreClass + '">' + score.toFixed(1).replace(/\.0$/, '') + '</span>' +
              '<button type="button" class="btn btn-outline btn-sm" data-view-attempt="' + escapeHtml(item.attempt_id) + '">Lihat</button>' +
              '<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-delete-attempt="' + escapeHtml(item.attempt_id) + '" aria-label="Hapus riwayat">Hapus</button>' +
            '</div>' +
          '</article>'
        );
      })
      .join('');
  }

  function countAnswered(session) {
    if (!session || !session.answers) return 0;
    return Object.values(session.answers).filter((val) => Boolean(val)).length;
  }

  function countDoubtful(session) {
    if (!session || !session.doubtful) return 0;
    return Object.values(session.doubtful).filter(Boolean).length;
  }

  function startExamSession(nama, kelas, pkg) {
    const now = Date.now();
    const durationMs = Math.max(1, pkg.durasi_menit) * 60 * 1000;
    const session = {
      session_id: 'active',
      status: 'in_progress',
      package_id: pkg.package_id,
      student: {
        nama: nama.trim(),
        kelas: kelas.trim()
      },
      started_at: new Date(now).toISOString(),
      expires_at: now + durationMs,
      duration_minutes: pkg.durasi_menit,
      current_index: 0,
      answers: {},
      doubtful: {}
    };

    state.session = session;
    state.currentPackage = pkg;
    state.isSubmitting = false;

    global.TKADB.saveActiveSession(session).then(() => {
      updateAutosaveIndicator(new Date());
    });

    enterExamView();
    showToast('Ujian dimulai. Semoga sukses!', 'info');
  }

  function enterExamView() {
    if (!state.session || !state.currentPackage) return;
    setView('exam');

    el('exam-mapel').textContent = state.currentPackage.mapel;
    el('exam-paket').textContent = state.currentPackage.paket;
    el('exam-student-info').textContent = state.session.student.nama + ' (' + state.session.student.kelas + ')';

    renderCurrentQuestion();
    renderQuestionNavGrid();
    updateProgressSummary();
    startTimer();

    global.TKADB.startAutoSave(
      () => (state.session && state.session.status === 'in_progress' ? state.session : null),
      (savedAt) => updateAutosaveIndicator(savedAt),
      AUTOSAVE_INTERVAL_MS
    );
  }

  function updateAutosaveIndicator(dateObj) {
    const elStatus = el('autosave-status');
    if (!elStatus) return;
    elStatus.innerHTML = '<span class="save-dot"></span> Tersimpan ' + escapeHtml(formatTimeStamp(dateObj));
  }

  function startTimer() {
    stopTimer();
    const tick = () => {
      if (!state.session || state.session.status !== 'in_progress') {
        stopTimer();
        return;
      }
      const remainingMs = state.session.expires_at - Date.now();
      const timerEl = el('exam-timer');
      const timerBox = el('timer-box');

      if (timerEl) {
        timerEl.textContent = formatDurationClock(remainingMs);
      }

      if (timerBox) {
        timerBox.classList.toggle('is-warning', remainingMs <= 10 * 60 * 1000 && remainingMs > 5 * 60 * 1000);
        timerBox.classList.toggle('is-critical', remainingMs <= 5 * 60 * 1000);
      }

      if (remainingMs <= 0) {
        stopTimer();
        finalizeExam('waktu_habis');
      }
    };

    tick();
    state.timerId = global.setInterval(tick, 1000);
  }

  function stopTimer() {
    if (state.timerId) {
      global.clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function findIndicator(pkg, indikatorId) {
    return (pkg && pkg.kisi_kisi || []).find((i) => i.id === indikatorId) || null;
  }

  function renderCurrentQuestion() {
    const pkg = state.currentPackage;
    const session = state.session;
    if (!pkg || !session) return;

    const total = pkg.questions.length;
    const idx = Math.min(Math.max(0, session.current_index || 0), total - 1);
    session.current_index = idx;

    const q = pkg.questions[idx];
    const ind = findIndicator(pkg, q.indikator_id);
    const chosen = session.answers[q.id] || '';
    const isDoubtful = Boolean(session.doubtful[q.id]);

    el('q-number-label').textContent = 'Soal ' + (q.nomor || idx + 1) + ' dari ' + total;
    el('q-indikator-badge').textContent = q.indikator_id + (ind && ind.topik ? ' · ' + ind.topik : '');
    el('q-level-badge').textContent = q.level || 'L2';
    el('q-text').textContent = q.pertanyaan;

    const optionsContainer = el('q-options');
    const availableKeys = OPTION_KEYS.filter((key) => q.opsi && q.opsi[key] !== undefined);
    optionsContainer.innerHTML = availableKeys
      .map((key) => {
        const activeClass = chosen === key ? ' is-selected' : '';
        return (
          '<button type="button" class="option-card' + activeClass + '" data-option="' + key + '" aria-pressed="' + (chosen === key ? 'true' : 'false') + '">' +
            '<span class="option-key">' + key + '</span>' +
            '<span class="option-text">' + escapeHtml(q.opsi[key]) + '</span>' +
          '</button>'
        );
      })
      .join('');

    const hintEl = document.querySelector('.shortcut-hint');
    if (hintEl && availableKeys.length > 0) {
      hintEl.innerHTML = 'Pintasan keyboard: <kbd>' + escapeHtml(availableKeys[0]) + '</kbd>–<kbd>' + escapeHtml(availableKeys[availableKeys.length - 1]) + '</kbd> pilih jawaban · <kbd>R</kbd> tandai ragu-ragu · <kbd>←</kbd> / <kbd>→</kbd> pindah soal.';
    }

    const btnPrev = el('btn-prev');
    const btnNext = el('btn-next');
    const btnDoubt = el('btn-doubt');
    const btnFinishInline = el('btn-finish-inline');

    if (btnPrev) btnPrev.disabled = idx === 0;
    if (btnDoubt) {
      btnDoubt.classList.toggle('is-active', isDoubtful);
      btnDoubt.setAttribute('aria-pressed', isDoubtful ? 'true' : 'false');
    }

    const isLast = idx === total - 1;
    if (btnNext) {
      btnNext.classList.toggle('hidden', isLast);
    }
    if (btnFinishInline) {
      btnFinishInline.classList.toggle('hidden', !isLast);
    }
  }

  function renderQuestionNavGrid() {
    const pkg = state.currentPackage;
    const session = state.session;
    const grid = el('question-nav-grid');
    if (!pkg || !session || !grid) return;

    grid.innerHTML = pkg.questions
      .map((q, idx) => {
        const answered = Boolean(session.answers[q.id]);
        const doubtful = Boolean(session.doubtful[q.id]);
        const active = idx === session.current_index;
        const classes = ['nav-num'];
        if (doubtful) classes.push('is-doubtful');
        else if (answered) classes.push('is-answered');
        if (active) classes.push('is-current');

        const statusLabel = doubtful
          ? 'ragu-ragu'
          : answered
            ? 'sudah dijawab'
            : 'belum dijawab';

        return (
          '<button type="button" class="' + classes.join(' ') + '" data-nav-index="' + idx + '" aria-label="Soal ' + (q.nomor || idx + 1) + ', ' + statusLabel + '">' +
            (q.nomor || idx + 1) +
          '</button>'
        );
      })
      .join('');
  }

  function updateProgressSummary() {
    const pkg = state.currentPackage;
    const session = state.session;
    if (!pkg || !session) return;

    const total = pkg.questions.length;
    const answered = countAnswered(session);
    const doubtful = countDoubtful(session);
    const unanswered = total - answered;
    const pct = total > 0 ? Math.round((answered / total) * 100) : 0;

    el('stat-answered').textContent = answered;
    el('stat-doubtful').textContent = doubtful;
    el('stat-unanswered').textContent = unanswered;
    el('exam-progress-text').textContent = answered + '/' + total + ' terjawab';
    el('exam-progress-bar').style.width = pct + '%';

    const mobileCount = el('mobile-nav-count');
    if (mobileCount) mobileCount.textContent = answered + '/' + total;
  }

  function selectAnswer(optionKey) {
    if (!state.session || !state.currentPackage) return;
    const q = state.currentPackage.questions[state.session.current_index];
    if (!q) return;
    state.session.answers[q.id] = optionKey;
    persistSessionNow();
    renderCurrentQuestion();
    renderQuestionNavGrid();
    updateProgressSummary();
  }

  function toggleDoubtful() {
    if (!state.session || !state.currentPackage) return;
    const q = state.currentPackage.questions[state.session.current_index];
    if (!q) return;
    state.session.doubtful[q.id] = !state.session.doubtful[q.id];
    persistSessionNow();
    renderCurrentQuestion();
    renderQuestionNavGrid();
    updateProgressSummary();
  }

  function goToQuestion(index) {
    if (!state.session || !state.currentPackage) return;
    const total = state.currentPackage.questions.length;
    if (index < 0 || index >= total) return;
    state.session.current_index = index;
    persistSessionNow();
    renderCurrentQuestion();
    renderQuestionNavGrid();
    toggleMobileNavDrawer(false);
    global.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function persistSessionNow() {
    if (!state.session || state.session.status !== 'in_progress') return;
    global.TKADB.saveActiveSession(state.session).then((ok) => {
      if (ok) updateAutosaveIndicator(new Date());
    });
  }

  function toggleMobileNavDrawer(open) {
    const sidebar = el('exam-sidebar');
    const backdrop = el('sidebar-backdrop');
    if (!sidebar || !backdrop) return;
    const shouldOpen = typeof open === 'boolean' ? open : !sidebar.classList.contains('is-open');
    sidebar.classList.toggle('is-open', shouldOpen);
    backdrop.classList.toggle('hidden', !shouldOpen);
  }

  function openConfirmSubmitModal() {
    if (!state.session || !state.currentPackage) return;
    const total = state.currentPackage.questions.length;
    const answered = countAnswered(state.session);
    const doubtful = countDoubtful(state.session);
    const unanswered = total - answered;

    el('modal-answered').textContent = answered;
    el('modal-doubtful').textContent = doubtful;
    el('modal-unanswered').textContent = unanswered;

    const warn = el('modal-warning-text');
    if (unanswered > 0 || doubtful > 0) {
      warn.classList.remove('hidden');
      warn.textContent = 'Masih ada ' + unanswered + ' soal kosong dan ' + doubtful + ' soal ragu-ragu. Pastikan Anda sudah yakin sebelum mengumpulkan.';
    } else {
      warn.classList.add('hidden');
    }

    el('confirm-modal').classList.remove('hidden');
  }

  function closeConfirmSubmitModal() {
    el('confirm-modal').classList.add('hidden');
  }

  function evaluateAttempt(session, pkg, submitReason) {
    const submittedAt = new Date();
    const startedMs = new Date(session.started_at).getTime();
    const maxDurationSec = (pkg.durasi_menit || 75) * 60;
    const elapsedSec = Math.min(maxDurationSec, Math.max(0, Math.round((submittedAt.getTime() - startedMs) / 1000)));

    let benar = 0;
    let salah = 0;
    let kosong = 0;

    const indStatsMap = new Map();
    (pkg.kisi_kisi || []).forEach((ind) => {
      indStatsMap.set(ind.id, {
        indikator_id: ind.id,
        topik: ind.topik || ind.id,
        indikator: ind.indikator,
        level: ind.level || '-',
        total: 0,
        benar: 0,
        salah: 0,
        kosong: 0,
        persentase: 0
      });
    });

    const details = pkg.questions.map((q, idx) => {
      const jawaban = session.answers && session.answers[q.id] ? session.answers[q.id] : '';
      const ragu = Boolean(session.doubtful && session.doubtful[q.id]);
      let status = 'kosong';
      if (!jawaban) {
        status = 'kosong';
        kosong += 1;
      } else if (jawaban === q.kunci) {
        status = 'benar';
        benar += 1;
      } else {
        status = 'salah';
        salah += 1;
      }

      if (!indStatsMap.has(q.indikator_id)) {
        indStatsMap.set(q.indikator_id, {
          indikator_id: q.indikator_id,
          topik: q.indikator_id,
          indikator: '-',
          level: q.level || '-',
          total: 0,
          benar: 0,
          salah: 0,
          kosong: 0,
          persentase: 0
        });
      }
      const stat = indStatsMap.get(q.indikator_id);
      stat.total += 1;
      stat[status] += 1;

      return {
        nomor: q.nomor || idx + 1,
        id: q.id,
        indikator_id: q.indikator_id,
        level: q.level || '-',
        pertanyaan: q.pertanyaan,
        opsi: q.opsi,
        kunci: q.kunci,
        jawaban: jawaban,
        status: status,
        ragu_ragu: ragu,
        pembahasan: q.pembahasan || ''
      };
    });

    const indikatorSummary = Array.from(indStatsMap.values()).map((stat) => ({
      ...stat,
      persentase: stat.total > 0 ? Math.round((stat.benar / stat.total) * 100) : 0
    }));

    const total = pkg.questions.length;
    const score = total > 0 ? Number(((benar / total) * 100).toFixed(2)) : 0;

    return {
      schema_version: '1.0',
      attempt_id: 'ATT-' + submittedAt.getTime() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
      package_id: pkg.package_id,
      mapel: pkg.mapel,
      paket: pkg.paket,
      student: {
        nama: session.student.nama,
        kelas: session.student.kelas
      },
      timing: {
        started_at: session.started_at,
        submitted_at: submittedAt.toISOString(),
        duration_seconds: elapsedSec,
        allocated_minutes: pkg.durasi_menit,
        submit_reason: submitReason
      },
      summary: {
        total: total,
        benar: benar,
        salah: salah,
        kosong: kosong,
        score: score
      },
      indikator_summary: indikatorSummary,
      details: details
    };
  }

  async function finalizeExam(reason) {
    if (state.isSubmitting || !state.session || !state.currentPackage) return;
    state.isSubmitting = true;

    stopTimer();
    global.TKADB.stopAutoSave();
    closeConfirmSubmitModal();
    toggleMobileNavDrawer(false);

    const attempt = evaluateAttempt(state.session, state.currentPackage, reason || 'manual');
    state.session.status = 'submitted';
    state.currentAttempt = attempt;
    state.resultFilter = 'all';

    await global.TKADB.saveAttempt(attempt);
    await global.TKADB.clearActiveSession();
    state.session = null;
    state.isSubmitting = false;

    renderResultView(attempt);
    await renderHistory();

    if (reason === 'waktu_habis') {
      showToast('Waktu ujian habis! Jawaban Anda dikumpulkan otomatis.', 'warning');
    } else {
      showToast('Ujian berhasil dikumpulkan. Skor Anda sudah siap!', 'success');
    }
  }

  function renderResultView(attempt) {
    if (!attempt) return;
    state.currentAttempt = attempt;
    setView('result');

    const score = attempt.summary.score;
    const scoreRing = el('result-score-ring');
    el('result-score-value').textContent = score.toFixed(1).replace(/\.0$/, '');
    el('result-student-name').textContent = attempt.student.nama;
    el('result-student-class').textContent = attempt.student.kelas;
    el('result-package-title').textContent = attempt.mapel + ' — ' + attempt.paket;
    el('result-duration').textContent = formatHumanDuration(attempt.timing.duration_seconds);
    el('result-submitted-at').textContent = formatDateTimeID(attempt.timing.submitted_at);
    el('result-submit-reason').textContent =
      attempt.timing.submit_reason === 'waktu_habis' ? 'Auto-submit (Waktu Habis)' : 'Dikumpulkan Manual';

    if (scoreRing) {
      scoreRing.className = 'score-circle ' + (score >= 75 ? 'is-good' : score >= 50 ? 'is-mid' : 'is-low');
      const deg = Math.round(Math.min(100, Math.max(0, score)) * 3.6);
      scoreRing.style.setProperty('--score-deg', deg + 'deg');
    }

    el('res-benar').textContent = attempt.summary.benar;
    el('res-salah').textContent = attempt.summary.salah;
    el('res-kosong').textContent = attempt.summary.kosong;
    el('res-total').textContent = attempt.summary.total;

    el('filter-count-all').textContent = attempt.summary.total;
    el('filter-count-benar').textContent = attempt.summary.benar;
    el('filter-count-salah').textContent = attempt.summary.salah;
    el('filter-count-kosong').textContent = attempt.summary.kosong;

    const indList = el('result-indikator-list');
    indList.innerHTML = attempt.indikator_summary
      .map((stat) => {
        const statusClass = stat.persentase >= 75 ? 'is-good' : stat.persentase >= 50 ? 'is-mid' : 'is-low';
        const statusText = stat.persentase >= 75 ? 'Tuntas' : stat.persentase >= 50 ? 'Cukup' : 'Perlu Review';
        return (
          '<div class="indikator-item">' +
            '<div class="indikator-head">' +
              '<div>' +
                '<span class="badge-ind">' + escapeHtml(stat.indikator_id) + '</span> ' +
                '<strong class="indikator-title">' + escapeHtml(stat.topik) + '</strong>' +
              '</div>' +
              '<div class="indikator-right">' +
                '<span class="indikator-score">' + stat.benar + '/' + stat.total + ' (' + stat.persentase + '%)</span>' +
                '<span class="mastery-badge ' + statusClass + '">' + statusText + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="indikator-bar-track">' +
              '<div class="indikator-bar-fill ' + statusClass + '" style="width:' + stat.persentase + '%"></div>' +
            '</div>' +
            '<div class="indikator-sub">' + escapeHtml(stat.indikator) + '</div>' +
          '</div>'
        );
      })
      .join('');

    renderReviewList();
  }

  function renderReviewList() {
    const attempt = state.currentAttempt;
    const container = el('review-list');
    if (!attempt || !container) return;

    document.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.classList.toggle('is-active', chip.getAttribute('data-filter') === state.resultFilter);
    });

    const filtered = attempt.details.filter((item) => {
      if (state.resultFilter === 'all') return true;
      return item.status === state.resultFilter;
    });

    if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state">Tidak ada soal pada filter <strong>' + escapeHtml(state.resultFilter) + '</strong>.</div>';
      return;
    }

    container.innerHTML = filtered
      .map((item) => {
        const statusLabel = item.status === 'benar' ? 'Benar' : item.status === 'salah' ? 'Salah' : 'Kosong';
        const optionsHtml = OPTION_KEYS.filter((key) => item.opsi && item.opsi[key] !== undefined)
          .map((key) => {
            const isKey = key === item.kunci;
            const isChosen = key === item.jawaban;
            const classes = ['review-option'];
            if (isKey) classes.push('is-correct');
            if (isChosen && !isKey) classes.push('is-wrong');

            const tags = [];
            if (isKey) tags.push('<span class="opt-tag tag-key">Kunci</span>');
            if (isChosen) tags.push('<span class="opt-tag tag-user">Jawaban Anda</span>');

            return (
              '<div class="' + classes.join(' ') + '">' +
                '<span class="option-key">' + key + '</span>' +
                '<span class="option-text">' + escapeHtml(item.opsi[key]) + '</span>' +
                '<span class="opt-tags">' + tags.join('') + '</span>' +
              '</div>'
            );
          })
          .join('');

        return (
          '<article class="review-card status-' + item.status + '">' +
            '<div class="review-card-head">' +
              '<div class="review-badges">' +
                '<span class="review-num">No. ' + item.nomor + '</span>' +
                '<span class="badge-ind">' + escapeHtml(item.indikator_id) + '</span>' +
                '<span class="level-chip">' + escapeHtml(item.level) + '</span>' +
                (item.ragu_ragu ? '<span class="doubt-chip">Ragu-ragu</span>' : '') +
              '</div>' +
              '<span class="status-badge status-' + item.status + '">' + statusLabel + '</span>' +
            '</div>' +
            '<p class="review-question">' + escapeHtml(item.pertanyaan) + '</p>' +
            '<div class="review-options">' + optionsHtml + '</div>' +
            '<div class="review-explanation">' +
              '<strong>Pembahasan:</strong> ' + escapeHtml(item.pembahasan || 'Belum ada pembahasan.') +
            '</div>' +
          '</article>'
        );
      })
      .join('');
  }

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    global.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportResultJson() {
    const attempt = state.currentAttempt;
    if (!attempt) return;
    const payload = {
      schema_version: attempt.schema_version,
      attempt_id: attempt.attempt_id,
      package_id: attempt.package_id,
      mapel: attempt.mapel,
      paket: attempt.paket,
      student: attempt.student,
      timing: attempt.timing,
      summary: attempt.summary,
      indikator_summary: attempt.indikator_summary,
      details: attempt.details.map((d) => ({
        nomor: d.nomor,
        id: d.id,
        indikator_id: d.indikator_id,
        level: d.level,
        kunci: d.kunci,
        jawaban: d.jawaban,
        status: d.status,
        ragu_ragu: d.ragu_ragu
      }))
    };
    const filename = 'hasil-tka-' + slugify(attempt.package_id) + '-' + slugify(attempt.student.nama) + '.json';
    downloadFile(JSON.stringify(payload, null, 2), filename, 'application/json;charset=utf-8');
    showToast('File JSON hasil ujian berhasil diunduh.', 'success');
  }

  function csvCell(value) {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function exportResultCsv() {
    const attempt = state.currentAttempt;
    if (!attempt) return;
    const headers = [
      'Attempt ID',
      'Nama Siswa',
      'Kelas',
      'Package ID',
      'Mapel',
      'Paket',
      'Skor',
      'Durasi (Detik)',
      'Waktu Kumpul',
      'Alasan Kumpul',
      'No',
      'ID Soal',
      'Indikator',
      'Level',
      'Kunci Jawaban',
      'Jawaban Siswa',
      'Status',
      'Ragu-ragu'
    ];

    const rows = attempt.details.map((d) => [
      attempt.attempt_id,
      attempt.student.nama,
      attempt.student.kelas,
      attempt.package_id,
      attempt.mapel,
      attempt.paket,
      attempt.summary.score,
      attempt.timing.duration_seconds,
      attempt.timing.submitted_at,
      attempt.timing.submit_reason,
      d.nomor,
      d.id,
      d.indikator_id,
      d.level,
      d.kunci,
      d.jawaban || '-',
      d.status.toUpperCase(),
      d.ragu_ragu ? 'Ya' : 'Tidak'
    ]);

    const csv = '\uFEFF' + [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const filename = 'hasil-tka-' + slugify(attempt.package_id) + '-' + slugify(attempt.student.nama) + '.csv';
    downloadFile(csv, filename, 'text/csv;charset=utf-8');
    showToast('File CSV hasil ujian berhasil diunduh.', 'success');
  }

  async function tryAutoResumeSession() {
    const saved = await global.TKADB.getActiveSession();
    if (!saved || saved.status !== 'in_progress') return false;

    const pkg = getPackageById(saved.package_id) || await global.TKADB.getPackage(saved.package_id);
    if (!pkg) return false;

    state.session = saved;
    state.currentPackage = pkg;

    if (saved.expires_at - Date.now() <= 0) {
      await finalizeExam('waktu_habis');
      return true;
    }

    enterExamView();
    showToast('Sesi ujian Anda berhasil dipulihkan otomatis.', 'info');
    return true;
  }

  function bindEvents() {
    const selectPaket = el('select-paket');
    if (selectPaket) {
      selectPaket.addEventListener('change', (e) => {
        state.selectedPackageId = e.target.value;
        const pkg = getPackageById(state.selectedPackageId);
        updateAccessCodeField(pkg);
        renderKisiPreview(pkg);
      });
    }

    const stuMapel = el('student-filter-mapel');
    if (stuMapel) {
      stuMapel.addEventListener('change', (e) => {
        state.studentMapelFilter = e.target.value;
        renderPackageSelector();
      });
    }

    const stuSearch = el('student-search-paket');
    if (stuSearch) {
      stuSearch.addEventListener('input', (e) => {
        state.studentPackageSearch = e.target.value;
        renderPackageSelector();
      });
    }

    const startForm = el('student-login-form');
    if (startForm) {
      startForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const nama = el('input-nama').value.trim();
        const kelas = el('input-kelas').value.trim();
        const pkgId = el('select-paket').value;
        const errBox = el('login-error');

        if (!nama || nama.length < 2) {
          errBox.textContent = 'Mohon isi nama lengkap siswa (minimal 2 karakter).';
          errBox.classList.remove('hidden');
          el('input-nama').focus();
          return;
        }
        if (!kelas) {
          errBox.textContent = 'Mohon isi kelas siswa terlebih dahulu.';
          errBox.classList.remove('hidden');
          el('input-kelas').focus();
          return;
        }
        const pkg = getPackageById(pkgId);
        if (!pkg) {
          errBox.textContent = 'Paket soal belum tersedia. Pastikan file paket soal ada.';
          errBox.classList.remove('hidden');
          return;
        }
        if (pkg.kode_akses && pkg.kode_akses.trim() !== '') {
          const inputCode = (el('input-kode-akses') && el('input-kode-akses').value.trim()) || '';
          if (inputCode.toLowerCase() !== pkg.kode_akses.trim().toLowerCase()) {
            errBox.textContent = 'Kode akses paket salah. Minta kode yang benar dari guru pengawas.';
            errBox.classList.remove('hidden');
            if (el('input-kode-akses')) el('input-kode-akses').focus();
            return;
          }
        }

        errBox.classList.add('hidden');
        startExamSession(nama, kelas, pkg);
      });
    }

    el('q-options').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-option]');
      if (!btn) return;
      selectAnswer(btn.getAttribute('data-option'));
    });

    el('question-nav-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-nav-index]');
      if (!btn) return;
      goToQuestion(Number(btn.getAttribute('data-nav-index')));
    });

    el('btn-prev').addEventListener('click', () => {
      if (!state.session) return;
      goToQuestion(state.session.current_index - 1);
    });

    el('btn-next').addEventListener('click', () => {
      if (!state.session) return;
      goToQuestion(state.session.current_index + 1);
    });

    el('btn-doubt').addEventListener('click', toggleDoubtful);
    el('btn-finish-top').addEventListener('click', openConfirmSubmitModal);
    el('btn-finish-sidebar').addEventListener('click', openConfirmSubmitModal);
    el('btn-finish-inline').addEventListener('click', openConfirmSubmitModal);

    el('btn-modal-cancel').addEventListener('click', closeConfirmSubmitModal);
    el('btn-modal-confirm').addEventListener('click', () => finalizeExam('manual'));
    el('confirm-modal').addEventListener('click', (e) => {
      if (e.target === el('confirm-modal')) closeConfirmSubmitModal();
    });

    el('btn-mobile-nav').addEventListener('click', () => toggleMobileNavDrawer(true));
    el('btn-close-sidebar').addEventListener('click', () => toggleMobileNavDrawer(false));
    el('sidebar-backdrop').addEventListener('click', () => toggleMobileNavDrawer(false));

    document.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.resultFilter = chip.getAttribute('data-filter');
        renderReviewList();
      });
    });

    el('btn-export-json').addEventListener('click', exportResultJson);
    el('btn-export-csv').addEventListener('click', exportResultCsv);

    el('btn-back-home').addEventListener('click', () => {
      setView('landing');
      renderPackageSelector();
      renderHistory();
    });

    el('btn-retry-exam').addEventListener('click', () => {
      const attempt = state.currentAttempt;
      if (!attempt) {
        setView('landing');
        return;
      }
      const pkg = getPackageById(attempt.package_id);
      if (pkg) {
        el('input-nama').value = attempt.student.nama;
        el('input-kelas').value = attempt.student.kelas;
        state.selectedPackageId = pkg.package_id;
        startExamSession(attempt.student.nama, attempt.student.kelas, pkg);
      } else {
        setView('landing');
      }
    });

    el('history-list').addEventListener('click', async (e) => {
      const viewBtn = e.target.closest('[data-view-attempt]');
      if (viewBtn) {
        const attempt = await global.TKADB.getAttempt(viewBtn.getAttribute('data-view-attempt'));
        if (attempt) {
          state.resultFilter = 'all';
          renderResultView(attempt);
        }
        return;
      }
      const delBtn = e.target.closest('[data-delete-attempt]');
      if (delBtn) {
        await global.TKADB.deleteAttempt(delBtn.getAttribute('data-delete-attempt'));
        await renderHistory();
        showToast('Riwayat hasil dihapus.', 'info');
      }
    });

    // Keyboard shortcuts during exam view
    document.addEventListener('keydown', (e) => {
      if (state.view !== 'exam') return;
      if (!el('confirm-modal').classList.contains('hidden')) {
        if (e.key === 'Escape') closeConfirmSubmitModal();
        return;
      }
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToQuestion(state.session.current_index - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToQuestion(state.session.current_index + 1);
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        toggleDoubtful();
      } else if (OPTION_KEYS.includes(e.key.toUpperCase())) {
        const key = e.key.toUpperCase();
        const currentQ = state.currentPackage && state.currentPackage.questions[state.session.current_index];
        if (currentQ && currentQ.opsi && currentQ.opsi[key] !== undefined) {
          e.preventDefault();
          selectAnswer(key);
        }
      }
    });

    // Flush active session when tab hides or reloads
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        global.TKADB.flushAutoSave();
      }
    });

    global.addEventListener('beforeunload', () => {
      if (state.session && state.session.status === 'in_progress') {
        global.TKADB.saveActiveSession(state.session);
      }
    });

    global.addEventListener('online', updateNetworkBadge);
    global.addEventListener('offline', updateNetworkBadge);
  }

  async function init(options) {
    const opts = options || {};
    updateNetworkBadge();
    registerServiceWorker();
    setupInstallPrompt();

    await global.TKADB.init();
    await loadPackages();
    bindEvents();
    renderPackageSelector();
    await renderHistory();

    if (!opts.skipAutoView) {
      const resumed = await tryAutoResumeSession();
      if (!resumed) {
        setView('landing');
      }
    }
    return { packages: state.packages };
  }

  function showLanding() {
    renderPackageSelector();
    renderHistory();
    setView('landing');
  }

  function isExamActive() {
    return Boolean(state.session && state.session.status === 'in_progress');
  }

  function getPackages() {
    return state.packages;
  }

  const api = {
    init,
    refreshPackages,
    validatePackage,
    getPackages,
    getPackageById,
    getLastCatalogLoadMs: () => state.lastCatalogLoadMs,
    setView,
    showLanding,
    tryAutoResumeSession,
    isExamActive,
    renderResultView,
    renderHistory,
    showToast,
    escapeHtml,
    downloadFile,
    formatDateTimeID,
    slugify
  };

  global.TKAExamEngine = api;
  global.TKAApp = api;
})(window);
