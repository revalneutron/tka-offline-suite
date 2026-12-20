(function (global) {
  'use strict';

  const DEFAULT_OPTION_ORDER = ['A', 'B', 'C', 'D', 'E', 'F'];
  const VALID_TYPES = ['pg_sederhana', 'pg_kompleks', 'pg_kategori'];

  function csvCell(value) {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function toCsv(headers, rows) {
    return '\uFEFF' + [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  }

  function round1(num) {
    return Math.round((Number(num) || 0) * 10) / 10;
  }

  function round2(num) {
    return Math.round((Number(num) || 0) * 100) / 100;
  }

  function formatDurationShort(totalSeconds) {
    const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      const rm = m % 60;
      return h + 'j ' + rm + 'm';
    }
    return m + 'm ' + s + 'd';
  }

  function sortOptionKeys(keys) {
    const unique = Array.from(new Set(keys));
    return unique.sort((a, b) => {
      const ia = DEFAULT_OPTION_ORDER.indexOf(a);
      const ib = DEFAULT_OPTION_ORDER.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });
  }

  function getQuestionType(q) {
    if (!q || !q.tipe_soal) return 'pg_sederhana';
    const t = String(q.tipe_soal).trim().toLowerCase();
    if (VALID_TYPES.includes(t)) return t;
    if (t === 'mcma' || t === 'kompleks' || t === 'multi') return 'pg_kompleks';
    if (t === 'kategori' || t === 'benar_salah' || t === 'bs') return 'pg_kategori';
    return 'pg_sederhana';
  }

  function getQuestionTypeLabel(tipe) {
    if (tipe === 'pg_kompleks') return 'PG Kompleks (MCMA)';
    if (tipe === 'pg_kategori') return 'PG Kategori';
    return 'PG Sederhana';
  }

  function getScoreMode() {
    // Aturan penskoran TKA Offline Suite: dikotomi murni (all-or-nothing: 1 atau 0)
    return 'dikotomi';
  }

  /**
   * Parses pipe-separated category labels like "Benar|Salah" or "Ya|Tidak"
   * into [{ code: 'B', label: 'Benar' }, { code: 'S', label: 'Salah' }].
   */
  function parseCategoryLabels(labelStr) {
    const raw = typeof labelStr === 'string' && labelStr.trim()
      ? labelStr.split('|').map((s) => s.trim()).filter(Boolean)
      : ['Benar', 'Salah'];
    const labels = raw.length >= 2 ? raw : ['Benar', 'Salah'];
    const usedCodes = new Set();
    return labels.map((lbl, idx) => {
      let code = lbl.charAt(0).toUpperCase();
      if (!code || usedCodes.has(code)) {
        code = lbl.slice(0, 2).toUpperCase();
      }
      if (!code || usedCodes.has(code)) {
        code = 'K' + (idx + 1);
      }
      usedCodes.add(code);
      return { code, label: lbl };
    });
  }

  function normalizeCategoryValue(val, categories) {
    if (val === null || val === undefined) return '';
    const s = String(val).trim();
    if (!s || s === '-' || s.toUpperCase() === 'KOSONG' || s.toUpperCase() === 'NULL') return '';
    const up = s.toUpperCase();
    const match = categories.find(
      (c) => c.code.toUpperCase() === up || c.label.toUpperCase() === up
    );
    if (match) return match.code;
    return up;
  }

  function getCategoryStatements(q) {
    if (q && Array.isArray(q.pernyataan) && q.pernyataan.length > 0) {
      return q.pernyataan.map((text, idx) => ({
        index: idx,
        key: DEFAULT_OPTION_ORDER[idx] || ('P' + (idx + 1)),
        label: 'P' + (idx + 1),
        text: String(text || '')
      }));
    }
    if (q && q.opsi && typeof q.opsi === 'object') {
      const keys = sortOptionKeys(Object.keys(q.opsi).filter((k) => {
        const v = q.opsi[k];
        return v !== null && v !== undefined && String(v).trim() !== '';
      }));
      return keys.map((k, idx) => ({
        index: idx,
        key: k,
        label: 'P' + (idx + 1),
        text: String(q.opsi[k])
      }));
    }
    if (q && Array.isArray(q.kunci)) {
      return q.kunci.map((_, idx) => ({
        index: idx,
        key: DEFAULT_OPTION_ORDER[idx] || ('P' + (idx + 1)),
        label: 'P' + (idx + 1),
        text: 'Pernyataan ' + (idx + 1)
      }));
    }
    return [];
  }

  function normalizeOptionKey(val) {
    if (val === null || val === undefined) return '';
    const cleaned = String(val).trim().toUpperCase();
    if (!cleaned || cleaned === '-' || cleaned === 'KOSONG' || cleaned === 'NULL') return '';
    return cleaned;
  }

  function parseDelimitedList(str) {
    return String(str)
      .split(/[|,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function normalizeAnswerByType(tipe, rawVal, qMeta) {
    if (tipe === 'pg_kompleks') {
      let arr = [];
      if (Array.isArray(rawVal)) {
        arr = rawVal;
      } else if (typeof rawVal === 'string' && rawVal.trim()) {
        const cleaned = rawVal.trim();
        if (cleaned !== '-' && cleaned.toUpperCase() !== 'KOSONG') {
          arr = parseDelimitedList(cleaned);
        }
      }
      const norm = arr.map(normalizeOptionKey).filter(Boolean);
      return sortOptionKeys(norm);
    }

    if (tipe === 'pg_kategori') {
      const categories = parseCategoryLabels(qMeta && qMeta.label_kategori);
      const stmts = getCategoryStatements(qMeta || {});
      const rowCount = Math.max(
        stmts.length,
        Array.isArray(rawVal) ? rawVal.length : 0,
        qMeta && Array.isArray(qMeta.kunci) ? qMeta.kunci.length : 0
      );
      const result = new Array(rowCount).fill('');

      if (Array.isArray(rawVal)) {
        rawVal.forEach((v, i) => {
          if (i < rowCount) result[i] = normalizeCategoryValue(v, categories);
        });
      } else if (rawVal && typeof rawVal === 'object') {
        Object.keys(rawVal).forEach((k) => {
          const idx = Number(k);
          if (Number.isInteger(idx) && idx >= 0 && idx < rowCount) {
            result[idx] = normalizeCategoryValue(rawVal[k], categories);
          }
        });
      } else if (typeof rawVal === 'string' && rawVal.trim() && rawVal.trim() !== '-') {
        const tokens = parseDelimitedList(rawVal.trim());
        tokens.forEach((tok, idx) => {
          const m = tok.match(/^P(\d+):(.*)$/i);
          if (m) {
            const pIdx = Number(m[1]) - 1;
            if (pIdx >= 0 && pIdx < rowCount) {
              result[pIdx] = normalizeCategoryValue(m[2], categories);
            }
          } else if (idx < rowCount) {
            result[idx] = normalizeCategoryValue(tok, categories);
          }
        });
      }
      return result;
    }

    // pg_sederhana
    if (Array.isArray(rawVal)) {
      return rawVal.length > 0 ? normalizeOptionKey(rawVal[0]) : '';
    }
    return normalizeOptionKey(rawVal);
  }

  function normalizeKeyByType(tipe, rawKey, qMeta) {
    if (tipe === 'pg_kompleks') {
      return normalizeAnswerByType('pg_kompleks', rawKey, qMeta);
    }
    if (tipe === 'pg_kategori') {
      const categories = parseCategoryLabels(qMeta && qMeta.label_kategori);
      if (Array.isArray(rawKey)) {
        return rawKey.map((v) => normalizeCategoryValue(v, categories));
      }
      if (typeof rawKey === 'string' && rawKey.trim()) {
        return parseDelimitedList(rawKey).map((v) => normalizeCategoryValue(v, categories));
      }
      return [];
    }
    return normalizeOptionKey(rawKey);
  }

  function getAnswerCompletion(q, rawAns) {
    const tipe = getQuestionType(q);
    if (tipe === 'pg_kompleks') {
      const arr = normalizeAnswerByType(tipe, rawAns, q);
      return arr.length > 0 ? 'lengkap' : 'kosong';
    }
    if (tipe === 'pg_kategori') {
      const arr = normalizeAnswerByType(tipe, rawAns, q);
      if (arr.length === 0) return 'kosong';
      const filled = arr.filter(Boolean).length;
      if (filled === 0) return 'kosong';
      if (filled < arr.length) return 'sebagian';
      return 'lengkap';
    }
    const single = normalizeAnswerByType('pg_sederhana', rawAns, q);
    return single ? 'lengkap' : 'kosong';
  }

  function evaluateQuestion(q, rawAns) {
    const tipe = getQuestionType(q);
    const kunci = normalizeKeyByType(tipe, q.kunci, q);
    const jawaban = normalizeAnswerByType(tipe, rawAns, q);

    if (tipe === 'pg_kompleks') {
      if (jawaban.length === 0) {
        return { tipe, kunci, jawaban, status: 'kosong', poin: 0, maxPoin: 1, benarDipilih: 0, salahDipilih: 0, totalKunci: kunci.length };
      }
      const keySet = new Set(kunci);
      let benarDipilih = 0;
      let salahDipilih = 0;
      jawaban.forEach((opt) => {
        if (keySet.has(opt)) benarDipilih += 1;
        else salahDipilih += 1;
      });
      // Dikotomi murni: bernilai 1 HANYA jika set opsi terpilih sama persis dengan kunci (abaikan urutan).
      const exactMatch = benarDipilih === kunci.length && salahDipilih === 0 && kunci.length > 0;
      return {
        tipe,
        kunci,
        jawaban,
        status: exactMatch ? 'benar' : 'salah',
        poin: exactMatch ? 1 : 0,
        maxPoin: 1,
        benarDipilih,
        salahDipilih,
        totalKunci: kunci.length
      };
    }

    if (tipe === 'pg_kategori') {
      const totalRows = Math.max(kunci.length, jawaban.length);
      const filled = jawaban.filter(Boolean).length;
      if (filled === 0) {
        return { tipe, kunci, jawaban, status: 'kosong', poin: 0, maxPoin: 1, benarRows: 0, totalRows, filledRows: 0 };
      }
      let benarRows = 0;
      for (let i = 0; i < totalRows; i += 1) {
        if (jawaban[i] && kunci[i] && jawaban[i] === kunci[i]) {
          benarRows += 1;
        }
      }
      // Dikotomi murni: bernilai 1 HANYA jika seluruh baris pernyataan tepat dan tidak ada yang kosong.
      const allCorrect = totalRows > 0 && filled === totalRows && benarRows === totalRows;
      return {
        tipe,
        kunci,
        jawaban,
        status: allCorrect ? 'benar' : 'salah',
        poin: allCorrect ? 1 : 0,
        maxPoin: 1,
        benarRows,
        totalRows,
        filledRows: filled
      };
    }

    // pg_sederhana
    if (!jawaban) {
      return { tipe, kunci, jawaban: '', status: 'kosong', poin: 0, maxPoin: 1 };
    }
    if (jawaban === kunci) {
      return { tipe, kunci, jawaban, status: 'benar', poin: 1, maxPoin: 1 };
    }
    return { tipe, kunci, jawaban, status: 'salah', poin: 0, maxPoin: 1 };
  }

  /**
   * Formats answer/key into CSV-safe flat representation:
   * - pg_sederhana: "B"
   * - pg_kompleks:  "A|C"
   * - pg_kategori:  "P1:B|P2:S|P3:B"
   */
  function formatAnswerForCsv(tipe, value) {
    if (tipe === 'pg_kompleks') {
      const arr = Array.isArray(value) ? value.filter(Boolean) : normalizeAnswerByType(tipe, value);
      return arr.length > 0 ? arr.join('|') : '-';
    }
    if (tipe === 'pg_kategori') {
      const arr = Array.isArray(value) ? value : normalizeAnswerByType(tipe, value);
      if (!arr || arr.length === 0) return '-';
      const hasAny = arr.some(Boolean);
      if (!hasAny) return '-';
      return arr.map((v, idx) => 'P' + (idx + 1) + ':' + (v || '-')).join('|');
    }
    const single = normalizeOptionKey(value);
    return single || '-';
  }

  function normalizeResultRecord(raw, sourceLabel) {
    if (!raw || typeof raw !== 'object') return null;

    const studentObj = raw.student && typeof raw.student === 'object' ? raw.student : {};
    const nama = String(studentObj.nama || raw.nama || raw.student_name || '').trim();
    const kelas = String(studentObj.kelas || raw.kelas || raw.student_class || '-').trim() || '-';

    const packageId = String(raw.package_id || raw.paket_id || '').trim();
    const mapel = String(raw.mapel || 'Tanpa Mapel').trim();
    const paket = String(raw.paket || packageId || 'Paket Ujian').trim();
    const modeSkor = getScoreMode(raw);

    if (!packageId || !nama) return null;

    const rawDetails = Array.isArray(raw.details)
      ? raw.details
      : (Array.isArray(raw.answers_detail) ? raw.answers_detail : []);

    if (rawDetails.length === 0) return null;

    const details = rawDetails.map((d, idx) => {
      const tipe = getQuestionType(d);
      const qMeta = {
        tipe_soal: tipe,
        label_kategori: d.label_kategori || 'Benar|Salah',
        opsi: d.opsi && typeof d.opsi === 'object' ? d.opsi : null,
        pernyataan: Array.isArray(d.pernyataan) ? d.pernyataan : null,
        kunci: d.kunci !== undefined ? d.kunci : (d.correct_answer !== undefined ? d.correct_answer : d.key)
      };
      const rawAns = d.jawaban !== undefined ? d.jawaban : (d.student_answer !== undefined ? d.student_answer : d.answer);
      const ev = evaluateQuestion(qMeta, rawAns);
      // Dikotomi murni: hitung ulang status & skor biner 1/0 secara konsisten
      const status = ev.status;
      const poin = ev.poin;
      const rawRagu = d.ragu_ragu !== undefined ? d.ragu_ragu : d.doubtful;
      const ragu = rawRagu === true || rawRagu === 'true' || rawRagu === 'Ya' || rawRagu === 1;

      const nomorNum = Number(d.nomor);
      return {
        nomor: Number.isFinite(nomorNum) && nomorNum > 0 ? nomorNum : idx + 1,
        id: String(d.id || d.question_id || ('Q' + String(idx + 1).padStart(2, '0'))),
        indikator_id: String(d.indikator_id || d.indikator || '-').trim() || '-',
        level: String(d.level || '-').trim() || '-',
        tipe_soal: tipe,
        label_kategori: tipe === 'pg_kategori' ? (d.label_kategori || 'Benar|Salah') : undefined,
        kunci: ev.kunci,
        jawaban: ev.jawaban,
        status: status,
        poin: poin,
        ragu_ragu: ragu,
        opsi: qMeta.opsi
      };
    }).sort((a, b) => a.nomor - b.nomor);

    const total = details.length;
    const benar = details.filter((d) => d.status === 'benar').length;
    const salah = details.filter((d) => d.status === 'salah').length;
    const kosong = details.filter((d) => d.status === 'kosong').length;
    const raguCount = details.filter((d) => d.ragu_ragu).length;
    const score = total > 0 ? round2((benar / total) * 100) : 0;

    const rawTiming = raw.timing && typeof raw.timing === 'object' ? raw.timing : {};
    const startedAt = rawTiming.started_at || raw.started_at || null;
    const submittedAt = rawTiming.submitted_at || raw.submitted_at || new Date().toISOString();
    let durationSeconds = Number(
      rawTiming.duration_seconds !== undefined ? rawTiming.duration_seconds : raw.duration_seconds
    );
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      if (startedAt && submittedAt) {
        const diff = (new Date(submittedAt).getTime() - new Date(startedAt).getTime()) / 1000;
        durationSeconds = Number.isFinite(diff) && diff >= 0 ? Math.round(diff) : 0;
      } else {
        durationSeconds = 0;
      }
    } else {
      durationSeconds = Math.round(durationSeconds);
    }

    const submitReason = String(rawTiming.submit_reason || raw.submit_reason || 'manual');
    const attemptId = String(
      raw.attempt_id ||
      ('IMP-' + packageId + '-' + nama.toLowerCase().replace(/[^a-z0-9]+/g, '') + '-' + new Date(submittedAt).getTime())
    );

    return {
      schema_version: String(raw.schema_version || '1.1'),
      attempt_id: attemptId,
      package_id: packageId,
      mapel: mapel,
      paket: paket,
      mode_skor_kompleks: modeSkor,
      student: { nama, kelas },
      timing: {
        started_at: startedAt,
        submitted_at: submittedAt,
        duration_seconds: durationSeconds,
        allocated_minutes: Number(rawTiming.allocated_minutes || raw.allocated_minutes || 0) || null,
        submit_reason: submitReason
      },
      summary: {
        total,
        benar,
        salah,
        kosong,
        ragu_count: raguCount,
        total_poin: benar,
        score
      },
      indikator_summary: Array.isArray(raw.indikator_summary) ? raw.indikator_summary : [],
      details: details,
      source: sourceLabel || raw.source || 'import_json'
    };
  }

  function validateResultFile(raw, sourceLabel) {
    if (!raw || typeof raw !== 'object') {
      return { valid: false, error: 'Isi file bukan objek JSON yang valid.' };
    }
    if (!raw.package_id && !raw.paket_id) {
      return { valid: false, error: 'Field "package_id" tidak ditemukan.' };
    }
    if (!Array.isArray(raw.details) && !Array.isArray(raw.answers_detail)) {
      return { valid: false, error: 'Field "details" (jawaban per nomor) tidak ditemukan.' };
    }
    const normalized = normalizeResultRecord(raw, sourceLabel);
    if (!normalized) {
      return { valid: false, error: 'Struktur hasil siswa tidak lengkap (nama/package_id/details kosong).' };
    }
    return { valid: true, record: normalized };
  }

  function groupByPackage(records) {
    const map = new Map();
    (records || []).forEach((rec) => {
      if (!rec || !rec.package_id) return;
      if (!map.has(rec.package_id)) {
        map.set(rec.package_id, {
          package_id: rec.package_id,
          mapel: rec.mapel || 'Tanpa Mapel',
          paket: rec.paket || rec.package_id,
          count: 0,
          items: []
        });
      }
      const group = map.get(rec.package_id);
      group.count += 1;
      group.items.push(rec);
    });
    return Array.from(map.values()).sort((a, b) => a.package_id.localeCompare(b.package_id));
  }

  function computeMedian(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 0) {
      return round2((sorted[mid - 1] + sorted[mid]) / 2);
    }
    return round2(sorted[mid]);
  }

  function computeClassRecap(records) {
    const list = (records || []).filter(Boolean);
    const n = list.length;

    const buckets = [
      { id: '0-39', label: '0–39', min: 0, max: 39.99, count: 0, pct: 0, cls: 'is-low' },
      { id: '40-54', label: '40–54', min: 40, max: 54.99, count: 0, pct: 0, cls: 'is-low' },
      { id: '55-69', label: '55–69', min: 55, max: 69.99, count: 0, pct: 0, cls: 'is-mid' },
      { id: '70-84', label: '70–84', min: 70, max: 84.99, count: 0, pct: 0, cls: 'is-good' },
      { id: '85-100', label: '85–100', min: 85, max: 100.01, count: 0, pct: 0, cls: 'is-good' }
    ];

    if (n === 0) {
      return {
        totalStudents: 0,
        averageScore: 0,
        highestScore: 0,
        lowestScore: 0,
        medianScore: 0,
        averageDurationSeconds: 0,
        passCount: 0,
        passRate: 0,
        totalAutoSubmit: 0,
        scoreDistribution: buckets,
        students: []
      };
    }

    const scores = list.map((r) => Number(r.summary.score) || 0);
    const durations = list.map((r) => Number(r.timing.duration_seconds) || 0);
    const sumScore = scores.reduce((a, b) => a + b, 0);
    const sumDuration = durations.reduce((a, b) => a + b, 0);
    const passCount = scores.filter((s) => s >= 75).length;
    const totalAutoSubmit = list.filter((r) => r.timing.submit_reason === 'waktu_habis').length;

    scores.forEach((s) => {
      const target = buckets.find((b) => s >= b.min && s <= b.max) || buckets[buckets.length - 1];
      target.count += 1;
    });
    buckets.forEach((b) => {
      b.pct = Math.round((b.count / n) * 100);
    });

    const students = list.map((r) => {
      const raguCount = r.summary.ragu_count !== undefined
        ? r.summary.ragu_count
        : (r.details || []).filter((d) => d.ragu_ragu).length;
      return {
        attempt_id: r.attempt_id,
        nama: r.student.nama,
        kelas: r.student.kelas,
        package_id: r.package_id,
        mapel: r.mapel,
        paket: r.paket,
        total: r.summary.total,
        benar: r.summary.benar,
        sebagian: r.summary.sebagian || 0,
        salah: r.summary.salah,
        kosong: r.summary.kosong,
        ragu_count: raguCount,
        total_poin: r.summary.total_poin !== undefined ? r.summary.total_poin : r.summary.benar,
        score: r.summary.score,
        duration_seconds: r.timing.duration_seconds,
        submitted_at: r.timing.submitted_at,
        submit_reason: r.timing.submit_reason,
        tuntas: r.summary.score >= 75
      };
    }).sort((a, b) => b.score - a.score || a.duration_seconds - b.duration_seconds);

    return {
      totalStudents: n,
      averageScore: round2(sumScore / n),
      highestScore: round2(Math.max(...scores)),
      lowestScore: round2(Math.min(...scores)),
      medianScore: computeMedian(scores),
      averageDurationSeconds: Math.round(sumDuration / n),
      passCount,
      passRate: Math.round((passCount / n) * 100),
      totalAutoSubmit,
      scoreDistribution: buckets,
      students
    };
  }

  function detectOptionKeys(pkgQuestion, detailRows, tipe) {
    if (pkgQuestion && pkgQuestion.opsi && typeof pkgQuestion.opsi === 'object') {
      const pkgKeys = Object.keys(pkgQuestion.opsi)
        .map((k) => k.trim().toUpperCase())
        .filter(Boolean);
      if (pkgKeys.length > 0) {
        return sortOptionKeys(pkgKeys);
      }
    }

    for (let i = 0; i < detailRows.length; i += 1) {
      if (detailRows[i].opsi && typeof detailRows[i].opsi === 'object') {
        const dKeys = Object.keys(detailRows[i].opsi)
          .map((k) => k.trim().toUpperCase())
          .filter(Boolean);
        if (dKeys.length > 0) {
          return sortOptionKeys(dKeys);
        }
      }
    }

    const seen = new Set();
    detailRows.forEach((d) => {
      if (tipe === 'pg_kompleks') {
        (Array.isArray(d.kunci) ? d.kunci : []).forEach((k) => seen.add(k));
        (Array.isArray(d.jawaban) ? d.jawaban : []).forEach((j) => seen.add(j));
      } else {
        if (d.kunci && typeof d.kunci === 'string') seen.add(d.kunci);
        if (d.jawaban && typeof d.jawaban === 'string') seen.add(d.jawaban);
      }
    });

    if (seen.has('F')) return ['A', 'B', 'C', 'D', 'E', 'F'];
    if (seen.has('E')) return ['A', 'B', 'C', 'D', 'E'];
    return ['A', 'B', 'C', 'D'];
  }

  function computeItemAnalysis(records, pkg) {
    const list = (records || []).filter(Boolean);
    const n = list.length;

    if (n === 0) {
      return {
        totalStudents: 0,
        totalItems: 0,
        averagePValue: 0,
        revisionCount: 0,
        items: [],
        indicatorSummary: []
      };
    }

    const pkgQuestionsByNomor = new Map();
    const pkgQuestionsById = new Map();
    const indikatorMeta = new Map();

    if (pkg) {
      (pkg.kisi_kisi || []).forEach((ind) => {
        indikatorMeta.set(ind.id, {
          indikator_id: ind.id,
          topik: ind.topik || ind.id,
          indikator: ind.indikator || '',
          level: ind.level || '-'
        });
      });
      (pkg.questions || []).forEach((q, idx) => {
        const nomor = Number(q.nomor) || idx + 1;
        pkgQuestionsByNomor.set(nomor, q);
        if (q.id) pkgQuestionsById.set(q.id, q);
      });
    }

    list.forEach((rec) => {
      (rec.indikator_summary || []).forEach((ind) => {
        const id = ind.indikator_id || ind.id;
        if (id && !indikatorMeta.has(id)) {
          indikatorMeta.set(id, {
            indikator_id: id,
            topik: ind.topik || id,
            indikator: ind.indikator || '',
            level: ind.level || '-'
          });
        }
      });
    });

    const bucketByNomor = new Map();
    list.forEach((rec) => {
      (rec.details || []).forEach((d) => {
        const nomor = Number(d.nomor) || 0;
        if (!nomor) return;
        if (!bucketByNomor.has(nomor)) bucketByNomor.set(nomor, []);
        bucketByNomor.get(nomor).push(d);
      });
    });

    const sortedNomors = Array.from(bucketByNomor.keys()).sort((a, b) => a - b);
    const items = [];
    const indicatorBuckets = new Map();

    sortedNomors.forEach((nomor) => {
      const rows = bucketByNomor.get(nomor);
      const sampleRow = rows[0] || {};
      const pkgQ = pkgQuestionsById.get(sampleRow.id) || pkgQuestionsByNomor.get(nomor) || null;
      const tipe = getQuestionType(pkgQ || sampleRow);
      const labelKategori = (pkgQ && pkgQ.label_kategori) || sampleRow.label_kategori || 'Benar|Salah';
      const qMeta = {
        tipe_soal: tipe,
        label_kategori: labelKategori,
        opsi: (pkgQ && pkgQ.opsi) || sampleRow.opsi || null,
        pernyataan: (pkgQ && pkgQ.pernyataan) || null,
        kunci: (pkgQ && pkgQ.kunci !== undefined) ? pkgQ.kunci : sampleRow.kunci
      };

      const indikatorId = (pkgQ && pkgQ.indikator_id) || sampleRow.indikator_id || '-';
      const level = (pkgQ && pkgQ.level) || sampleRow.level || '-';
      const qId = (pkgQ && pkgQ.id) || sampleRow.id || ('Q' + nomor);
      const pertanyaan = (pkgQ && pkgQ.pertanyaan) || '';
      const kunciNorm = normalizeKeyByType(tipe, qMeta.kunci, qMeta);

      const totalResp = rows.length;
      const correctCount = rows.filter((r) => r.status === 'benar').length;
      const partialCount = rows.filter((r) => r.status === 'sebagian').length;
      const wrongCount = rows.filter((r) => r.status === 'salah').length;
      const blankCount = rows.filter((r) => r.status === 'kosong').length;
      const doubtfulCount = rows.filter((r) => r.ragu_ragu).length;
      const avgPoin = totalResp > 0
        ? round2(rows.reduce((s, r) => s + (Number(r.poin) || 0), 0) / totalResp)
        : 0;

      const pValue = totalResp > 0 ? round2(correctCount / totalResp) : 0;
      const blankPct = totalResp > 0 ? Math.round((blankCount / totalResp) * 100) : 0;
      const doubtPct = totalResp > 0 ? Math.round((doubtfulCount / totalResp) * 100) : 0;

      let difficultyLabel = 'Sedang';
      let difficultyClass = 'is-mid';
      if (pValue > 0.7) {
        difficultyLabel = 'Mudah';
        difficultyClass = 'is-good';
      } else if (pValue < 0.3) {
        difficultyLabel = 'Sukar';
        difficultyClass = 'is-low';
      }

      const revisionReasons = [];
      if (pValue < 0.25) {
        revisionReasons.push('Terlalu sukar (benar penuh p=' + pValue.toFixed(2) + ') — cek redaksi/kunci.');
      } else if (pValue > 0.9 && totalResp >= 3) {
        revisionReasons.push('Terlalu mudah (p=' + pValue.toFixed(2) + ') — daya beda berpotensi rendah.');
      }
      if (blankPct >= 30) {
        revisionReasons.push('Tingkat kosong tinggi (' + blankPct + '%).');
      }
      if (doubtPct >= 40) {
        revisionReasons.push('Banyak siswa ragu-ragu (' + doubtPct + '%).');
      }

      let itemObj;

      if (tipe === 'pg_kompleks') {
        const optionKeys = detectOptionKeys(pkgQ, rows, 'pg_kompleks');
        const keySet = new Set(kunciNorm);
        const counts = {};
        optionKeys.forEach((k) => { counts[k] = 0; });

        rows.forEach((r) => {
          const chosenArr = normalizeAnswerByType('pg_kompleks', r.jawaban, qMeta);
          chosenArr.forEach((opt) => {
            if (counts[opt] === undefined) {
              counts[opt] = 0;
              optionKeys.push(opt);
            }
            counts[opt] += 1;
          });
        });

        const finalOptionKeys = sortOptionKeys(optionKeys);
        const distribution = {};
        finalOptionKeys.forEach((key) => {
          const count = counts[key] || 0;
          const pct = totalResp > 0 ? Math.round((count / totalResp) * 100) : 0;
          const isKey = keySet.has(key);
          const isDominantWrong = !isKey && pct >= 50 && totalResp >= 2;
          if (isDominantWrong) {
            revisionReasons.push('Pengecoh "' + key + '" dipilih ' + pct + '% siswa.');
          }
          distribution[key] = {
            key,
            count,
            pct,
            isKey,
            isDead: !isKey && ((totalResp >= 3 && pct < 5) || count === 0),
            isDominantWrong
          };
        });
        distribution.blank = { key: 'Kosong', count: blankCount, pct: blankPct };

        itemObj = {
          nomor,
          id: qId,
          indikator_id: indikatorId,
          level,
          tipe_soal: tipe,
          pertanyaan,
          kunci: kunciNorm,
          kunciDisplay: formatAnswerForCsv(tipe, kunciNorm),
          optionKeys: finalOptionKeys,
          totalResponses: totalResp,
          correctCount,
          partialCount,
          wrongCount,
          blankCount,
          doubtfulCount,
          avgPoin,
          pValue,
          pPercent: Math.round(pValue * 100),
          blankPct,
          doubtPct,
          difficultyLabel,
          difficultyClass,
          distribution,
          needsRevision: revisionReasons.length > 0,
          revisionReasons
        };
      } else if (tipe === 'pg_kategori') {
        const categories = parseCategoryLabels(labelKategori);
        const stmts = getCategoryStatements(qMeta);
        const rowCount = Math.max(stmts.length, kunciNorm.length);
        const statementAnalysis = [];

        for (let rIdx = 0; rIdx < rowCount; rIdx += 1) {
          const expectedCode = kunciNorm[rIdx] || '';
          const catMatch = categories.find((c) => c.code === expectedCode);
          const countsByCode = {};
          categories.forEach((c) => { countsByCode[c.code] = { code: c.code, label: c.label, count: 0, pct: 0 }; });
          let rowCorrect = 0;
          let rowBlank = 0;

          rows.forEach((r) => {
            const ansArr = normalizeAnswerByType('pg_kategori', r.jawaban, qMeta);
            const picked = ansArr[rIdx] || '';
            if (!picked) {
              rowBlank += 1;
            } else {
              if (!countsByCode[picked]) {
                countsByCode[picked] = { code: picked, label: picked, count: 0, pct: 0 };
              }
              countsByCode[picked].count += 1;
              if (expectedCode && picked === expectedCode) rowCorrect += 1;
            }
          });

          Object.values(countsByCode).forEach((entry) => {
            entry.pct = totalResp > 0 ? Math.round((entry.count / totalResp) * 100) : 0;
          });
          const rowCorrectPct = totalResp > 0 ? Math.round((rowCorrect / totalResp) * 100) : 0;
          if (rowCorrectPct < 30 && totalResp >= 2) {
            revisionReasons.push('Pernyataan P' + (rIdx + 1) + ' hanya tepat ' + rowCorrectPct + '% siswa.');
          }

          statementAnalysis.push({
            rowNum: rIdx + 1,
            label: 'P' + (rIdx + 1),
            text: stmts[rIdx] ? stmts[rIdx].text : ('Pernyataan ' + (rIdx + 1)),
            expectedCode,
            expectedLabel: catMatch ? catMatch.label : expectedCode,
            correctCount: rowCorrect,
            correctPct: rowCorrectPct,
            blankCount: rowBlank,
            blankPct: totalResp > 0 ? Math.round((rowBlank / totalResp) * 100) : 0,
            countsByCode
          });
        }

        itemObj = {
          nomor,
          id: qId,
          indikator_id: indikatorId,
          level,
          tipe_soal: tipe,
          label_kategori: labelKategori,
          categories,
          pertanyaan,
          kunci: kunciNorm,
          kunciDisplay: formatAnswerForCsv(tipe, kunciNorm),
          optionKeys: [],
          statementAnalysis,
          totalResponses: totalResp,
          correctCount,
          partialCount,
          wrongCount,
          blankCount,
          doubtfulCount,
          avgPoin,
          pValue,
          pPercent: Math.round(pValue * 100),
          blankPct,
          doubtPct,
          difficultyLabel,
          difficultyClass,
          distribution: {},
          needsRevision: revisionReasons.length > 0,
          revisionReasons
        };
      } else {
        // pg_sederhana (default, Fase A & B compatible)
        const optionKeys = detectOptionKeys(pkgQ, rows, 'pg_sederhana');
        const distCounts = {};
        optionKeys.forEach((k) => { distCounts[k] = 0; });

        rows.forEach((r) => {
          const ans = normalizeOptionKey(r.jawaban);
          if (ans) {
            if (distCounts[ans] === undefined) {
              distCounts[ans] = 0;
              optionKeys.push(ans);
            }
            distCounts[ans] += 1;
          }
        });

        const finalOptionKeys = sortOptionKeys(optionKeys);
        let maxDistractorCount = 0;
        let maxDistractorKey = '';
        const deadDistractors = [];
        const distribution = {};

        finalOptionKeys.forEach((key) => {
          const count = distCounts[key] || 0;
          const pct = totalResp > 0 ? Math.round((count / totalResp) * 100) : 0;
          const isKey = key === kunciNorm;
          const isDead = !isKey && ((totalResp >= 3 && pct < 5) || count === 0);
          if (!isKey && count > maxDistractorCount) {
            maxDistractorCount = count;
            maxDistractorKey = key;
          }
          if (isDead) deadDistractors.push(key);

          distribution[key] = {
            key,
            count,
            pct,
            isKey,
            isDead,
            isDominantWrong: !isKey && count >= correctCount && count > 0 && totalResp >= 2
          };
        });
        distribution.blank = { key: 'Kosong', count: blankCount, pct: blankPct };

        if (maxDistractorCount >= correctCount && maxDistractorCount > 0 && totalResp >= 2) {
          revisionReasons.push('Pengecoh "' + maxDistractorKey + '" dipilih ' + maxDistractorCount + ' siswa (≥ kunci ' + correctCount + ').');
        }

        itemObj = {
          nomor,
          id: qId,
          indikator_id: indikatorId,
          level,
          tipe_soal: 'pg_sederhana',
          pertanyaan,
          kunci: kunciNorm,
          kunciDisplay: kunciNorm || '-',
          optionKeys: finalOptionKeys,
          totalResponses: totalResp,
          correctCount,
          partialCount,
          wrongCount,
          blankCount,
          doubtfulCount,
          avgPoin,
          pValue,
          pPercent: Math.round(pValue * 100),
          blankPct,
          doubtPct,
          difficultyLabel,
          difficultyClass,
          distribution,
          deadDistractors,
          needsRevision: revisionReasons.length > 0,
          revisionReasons
        };
      }

      items.push(itemObj);

      if (!indicatorBuckets.has(indikatorId)) {
        const meta = indikatorMeta.get(indikatorId) || {
          indikator_id: indikatorId,
          topik: indikatorId,
          indikator: '',
          level: level
        };
        indicatorBuckets.set(indikatorId, {
          ...meta,
          itemCount: 0,
          revisionCount: 0,
          sumPoin: 0,
          totalResponses: 0
        });
      }
      const ib = indicatorBuckets.get(indikatorId);
      ib.itemCount += 1;
      if (itemObj.needsRevision) ib.revisionCount += 1;
      ib.sumPoin += correctCount;
      ib.totalResponses += totalResp;
    });

    const indicatorSummary = Array.from(indicatorBuckets.values())
      .map((ib) => {
        const avgPct = ib.totalResponses > 0 ? Math.round((ib.sumPoin / ib.totalResponses) * 100) : 0;
        return {
          indikator_id: ib.indikator_id,
          topik: ib.topik,
          indikator: ib.indikator,
          level: ib.level,
          itemCount: ib.itemCount,
          revisionCount: ib.revisionCount,
          avgPercent: avgPct,
          statusClass: avgPct >= 75 ? 'is-good' : avgPct >= 50 ? 'is-mid' : 'is-low',
          statusLabel: avgPct >= 75 ? 'Tuntas' : avgPct >= 50 ? 'Cukup' : 'Perlu Review'
        };
      })
      .sort((a, b) => a.indikator_id.localeCompare(b.indikator_id));

    const avgP = items.length > 0
      ? round2(items.reduce((sum, it) => sum + it.pValue, 0) / items.length)
      : 0;

    return {
      totalStudents: n,
      totalItems: items.length,
      averagePValue: avgP,
      revisionCount: items.filter((it) => it.needsRevision).length,
      items,
      indicatorSummary
    };
  }

  function buildRecapCsv(recap, pkgMeta) {
    const headers = [
      'Peringkat',
      'Nama Siswa',
      'Kelas',
      'Package ID',
      'Mapel',
      'Paket',
      'Skor',
      'Total Poin',
      'Status Ketuntasan',
      'Benar',
      'Sebagian',
      'Salah',
      'Kosong',
      'Total Soal',
      'Jumlah Ragu-ragu',
      'Durasi (Detik)',
      'Durasi (Format)',
      'Alasan Kumpul',
      'Waktu Kumpul'
    ];

    const rows = (recap.students || []).map((s, idx) => [
      idx + 1,
      s.nama,
      s.kelas,
      s.package_id || (pkgMeta && pkgMeta.package_id) || '',
      s.mapel || (pkgMeta && pkgMeta.mapel) || '',
      s.paket || (pkgMeta && pkgMeta.paket) || '',
      s.score,
      s.total_poin,
      s.tuntas ? 'TUNTAS' : 'BELUM TUNTAS',
      s.benar,
      s.sebagian || 0,
      s.salah,
      s.kosong,
      s.total,
      s.ragu_count,
      s.duration_seconds,
      formatDurationShort(s.duration_seconds),
      s.submit_reason === 'waktu_habis' ? 'Auto-submit' : 'Manual',
      s.submitted_at
    ]);

    return toCsv(headers, rows);
  }

  function buildItemAnalysisCsv(analysis, pkgMeta) {
    const maxOpts = new Set(['A', 'B', 'C', 'D']);
    (analysis.items || []).forEach((it) => {
      (it.optionKeys || []).forEach((k) => maxOpts.add(k));
    });
    const optCols = sortOptionKeys(Array.from(maxOpts));

    const headers = [
      'Package ID',
      'No',
      'ID Soal',
      'Tipe Soal',
      'Indikator',
      'Level',
      'Kunci',
      'N Siswa',
      'Benar Penuh',
      'Sebagian',
      'Salah',
      'Kosong',
      'Rata-rata Poin',
      'Ragu-ragu (%)',
      'Proporsi Benar Penuh (p)',
      'Kategori Kesukaran',
      ...optCols.map((k) => 'Opsi ' + k + ' (jml / %)'),
      'Ringkasan Pernyataan (PG Kategori)',
      'Prioritas Revisi',
      'Catatan Revisi'
    ];

    const rows = (analysis.items || []).map((it) => {
      const optValues = optCols.map((k) => {
        if (!it.distribution || !it.distribution[k]) return '-';
        return it.distribution[k].count + ' (' + it.distribution[k].pct + '%)';
      });
      const stmtSummary = it.statementAnalysis
        ? it.statementAnalysis.map((s) => s.label + ':' + s.correctPct + '%(kunci ' + s.expectedCode + ')').join('|')
        : '-';
      return [
        (pkgMeta && pkgMeta.package_id) || '',
        it.nomor,
        it.id,
        it.tipe_soal,
        it.indikator_id,
        it.level,
        it.kunciDisplay || formatAnswerForCsv(it.tipe_soal, it.kunci),
        it.totalResponses,
        it.correctCount,
        it.partialCount || 0,
        it.wrongCount,
        it.blankCount,
        it.avgPoin,
        it.doubtPct + '%',
        it.pValue.toFixed(2),
        it.difficultyLabel,
        ...optValues,
        stmtSummary,
        it.needsRevision ? 'YA' : 'TIDAK',
        it.revisionReasons.join(' | ')
      ];
    });

    return toCsv(headers, rows);
  }

  global.TKAAnalytics = {
    getQuestionType,
    getQuestionTypeLabel,
    getScoreMode,
    parseCategoryLabels,
    getCategoryStatements,
    normalizeAnswerByType,
    normalizeKeyByType,
    getAnswerCompletion,
    evaluateQuestion,
    formatAnswerForCsv,
    normalizeResultRecord,
    validateResultFile,
    groupByPackage,
    computeClassRecap,
    computeItemAnalysis,
    buildRecapCsv,
    buildItemAnalysisCsv,
    formatDurationShort,
    round1,
    round2
  };
})(window);
