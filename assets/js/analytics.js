(function (global) {
  'use strict';

  const DEFAULT_OPTION_ORDER = ['A', 'B', 'C', 'D', 'E', 'F'];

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

  function normalizeOptionKey(val) {
    if (val === null || val === undefined) return '';
    const cleaned = String(val).trim().toUpperCase();
    if (!cleaned || cleaned === '-' || cleaned === 'KOSONG' || cleaned === 'NULL') return '';
    return cleaned;
  }

  /**
   * Normalizes a Fase A student result JSON (exported file or IndexedDB attempt)
   * into a consistent structure for analytics.
   */
  function normalizeResultRecord(raw, sourceLabel) {
    if (!raw || typeof raw !== 'object') return null;

    const studentObj = raw.student && typeof raw.student === 'object' ? raw.student : {};
    const nama = String(studentObj.nama || raw.nama || raw.student_name || '').trim();
    const kelas = String(studentObj.kelas || raw.kelas || raw.student_class || '-').trim() || '-';

    const packageId = String(raw.package_id || raw.paket_id || '').trim();
    const mapel = String(raw.mapel || 'Tanpa Mapel').trim();
    const paket = String(raw.paket || packageId || 'Paket Ujian').trim();

    if (!packageId || !nama) return null;

    const rawDetails = Array.isArray(raw.details)
      ? raw.details
      : (Array.isArray(raw.answers_detail) ? raw.answers_detail : []);

    if (rawDetails.length === 0) return null;

    const details = rawDetails.map((d, idx) => {
      const kunci = normalizeOptionKey(d.kunci || d.correct_answer || d.key);
      const jawaban = normalizeOptionKey(d.jawaban || d.student_answer || d.answer);
      let status = String(d.status || '').trim().toLowerCase();
      if (status !== 'benar' && status !== 'salah' && status !== 'kosong') {
        if (!jawaban) status = 'kosong';
        else if (kunci && jawaban === kunci) status = 'benar';
        else status = 'salah';
      }

      const rawRagu = d.ragu_ragu !== undefined ? d.ragu_ragu : d.doubtful;
      const ragu = rawRagu === true || rawRagu === 'true' || rawRagu === 'Ya' || rawRagu === 1;

      const nomorNum = Number(d.nomor);
      return {
        nomor: Number.isFinite(nomorNum) && nomorNum > 0 ? nomorNum : idx + 1,
        id: String(d.id || d.question_id || ('Q' + String(idx + 1).padStart(2, '0'))),
        indikator_id: String(d.indikator_id || d.indikator || '-').trim() || '-',
        level: String(d.level || '-').trim() || '-',
        kunci: kunci,
        jawaban: jawaban,
        status: status,
        ragu_ragu: ragu,
        opsi: d.opsi && typeof d.opsi === 'object' ? d.opsi : null
      };
    }).sort((a, b) => a.nomor - b.nomor);

    const total = details.length;
    const benar = details.filter((d) => d.status === 'benar').length;
    const salah = details.filter((d) => d.status === 'salah').length;
    const kosong = details.filter((d) => d.status === 'kosong').length;
    const raguCount = details.filter((d) => d.ragu_ragu).length;

    const rawSummary = raw.summary && typeof raw.summary === 'object' ? raw.summary : {};
    const score = typeof rawSummary.score === 'number' && Number.isFinite(rawSummary.score)
      ? round2(rawSummary.score)
      : (total > 0 ? round2((benar / total) * 100) : 0);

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
      schema_version: String(raw.schema_version || '1.0'),
      attempt_id: attemptId,
      package_id: packageId,
      mapel: mapel,
      paket: paket,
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
        salah: r.summary.salah,
        kosong: r.summary.kosong,
        ragu_count: raguCount,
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

  function detectOptionKeys(pkgQuestion, detailRows) {
    // 1. Prefer authoritative option keys from the loaded package definition.
    if (pkgQuestion && pkgQuestion.opsi && typeof pkgQuestion.opsi === 'object') {
      const pkgKeys = Object.keys(pkgQuestion.opsi)
        .map((k) => k.trim().toUpperCase())
        .filter(Boolean);
      if (pkgKeys.length > 0) {
        return sortOptionKeys(pkgKeys);
      }
    }

    // 2. Check if any student attempt carries the full opsi object.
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

    // 3. Fallback: inspect all seen keys & answers. If E appears, use A-E; else A-D.
    const seen = new Set();
    detailRows.forEach((d) => {
      if (d.kunci) seen.add(d.kunci);
      if (d.jawaban) seen.add(d.jawaban);
    });

    const hasF = seen.has('F');
    const hasE = seen.has('E');
    if (hasF) return ['A', 'B', 'C', 'D', 'E', 'F'];
    if (hasE) return ['A', 'B', 'C', 'D', 'E'];
    return ['A', 'B', 'C', 'D'];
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

  /**
   * Computes per-item difficulty (p-value), distractor distribution (A-D/A-E + blank),
   * indicator summary, and flags priority items for revision.
   */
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

    // Collect indicator descriptions from imported results when package isn't loaded locally.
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

    // Group student answers by question nomor
    const bucketByNomor = new Map();
    list.forEach((rec) => {
      (rec.details || []).forEach((d) => {
        const nomor = Number(d.nomor) || 0;
        if (!nomor) return;
        if (!bucketByNomor.has(nomor)) {
          bucketByNomor.set(nomor, []);
        }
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
      const optionKeys = detectOptionKeys(pkgQ, rows);
      const kunci = normalizeOptionKey((pkgQ && pkgQ.kunci) || sampleRow.kunci);
      const indikatorId = (pkgQ && pkgQ.indikator_id) || sampleRow.indikator_id || '-';
      const level = (pkgQ && pkgQ.level) || sampleRow.level || '-';
      const qId = (pkgQ && pkgQ.id) || sampleRow.id || ('Q' + nomor);
      const pertanyaan = (pkgQ && pkgQ.pertanyaan) || '';

      let correctCount = 0;
      let wrongCount = 0;
      let blankCount = 0;
      let doubtfulCount = 0;

      const distCounts = {};
      optionKeys.forEach((k) => { distCounts[k] = 0; });

      rows.forEach((r) => {
        if (r.ragu_ragu) doubtfulCount += 1;
        if (r.status === 'benar') correctCount += 1;
        else if (r.status === 'salah') wrongCount += 1;
        else blankCount += 1;

        if (r.jawaban) {
          if (distCounts[r.jawaban] === undefined) {
            // Unexpected option key (e.g., mismatch between files)
            distCounts[r.jawaban] = 0;
            optionKeys.push(r.jawaban);
          }
          distCounts[r.jawaban] += 1;
        }
      });

      const finalOptionKeys = sortOptionKeys(optionKeys);
      const totalResp = rows.length;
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

      let maxDistractorCount = 0;
      let maxDistractorKey = '';
      const deadDistractors = [];
      const distribution = {};

      finalOptionKeys.forEach((key) => {
        const count = distCounts[key] || 0;
        const pct = totalResp > 0 ? Math.round((count / totalResp) * 100) : 0;
        const isKey = key === kunci;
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

      distribution.blank = {
        key: 'Kosong',
        count: blankCount,
        pct: blankPct
      };

      const revisionReasons = [];
      if (pValue < 0.25) {
        revisionReasons.push('Terlalu sukar (p=' + pValue.toFixed(2) + ') — cek kejelasan redaksi/kunci.');
      } else if (pValue > 0.9 && totalResp >= 3) {
        revisionReasons.push('Terlalu mudah (p=' + pValue.toFixed(2) + ') — daya beda berpotensi rendah.');
      }
      if (maxDistractorCount >= correctCount && maxDistractorCount > 0 && totalResp >= 2) {
        revisionReasons.push('Pengecoh "' + maxDistractorKey + '" dipilih ' + maxDistractorCount + ' siswa (≥ kunci ' + correctCount + ').');
      }
      if (blankPct >= 30) {
        revisionReasons.push('Tingkat kosong tinggi (' + blankPct + '%).');
      }
      if (doubtPct >= 40) {
        revisionReasons.push('Banyak siswa ragu-ragu (' + doubtPct + '%).');
      }

      const itemObj = {
        nomor,
        id: qId,
        indikator_id: indikatorId,
        level,
        pertanyaan,
        kunci,
        optionKeys: finalOptionKeys,
        totalResponses: totalResp,
        correctCount,
        wrongCount,
        blankCount,
        doubtfulCount,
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
          sumP: 0,
          revisionCount: 0,
          totalCorrect: 0,
          totalResponses: 0
        });
      }
      const ib = indicatorBuckets.get(indikatorId);
      ib.itemCount += 1;
      ib.sumP += pValue;
      if (itemObj.needsRevision) ib.revisionCount += 1;
      ib.totalCorrect += correctCount;
      ib.totalResponses += totalResp;
    });

    const indicatorSummary = Array.from(indicatorBuckets.values())
      .map((ib) => {
        const avgPct = ib.totalResponses > 0 ? Math.round((ib.totalCorrect / ib.totalResponses) * 100) : 0;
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
      'Status Ketuntasan',
      'Benar',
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
      s.tuntas ? 'TUNTAS' : 'BELUM TUNTAS',
      s.benar,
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
      it.optionKeys.forEach((k) => maxOpts.add(k));
    });
    const optCols = sortOptionKeys(Array.from(maxOpts));

    const headers = [
      'Package ID',
      'No',
      'ID Soal',
      'Indikator',
      'Level',
      'Kunci',
      'N Siswa',
      'Benar',
      'Salah',
      'Kosong',
      'Ragu-ragu (%)',
      'Proporsi Benar (p)',
      'Kategori Kesukaran',
      ...optCols.map((k) => 'Opsi ' + k + ' (jml / %)'),
      'Prioritas Revisi',
      'Catatan Revisi'
    ];

    const rows = (analysis.items || []).map((it) => {
      const optValues = optCols.map((k) => {
        if (!it.distribution[k]) return '-';
        return it.distribution[k].count + ' (' + it.distribution[k].pct + '%)';
      });
      return [
        (pkgMeta && pkgMeta.package_id) || '',
        it.nomor,
        it.id,
        it.indikator_id,
        it.level,
        it.kunci,
        it.totalResponses,
        it.correctCount,
        it.wrongCount,
        it.blankCount,
        it.doubtPct + '%',
        it.pValue.toFixed(2),
        it.difficultyLabel,
        ...optValues,
        it.needsRevision ? 'YA' : 'TIDAK',
        it.revisionReasons.join(' | ')
      ];
    });

    return toCsv(headers, rows);
  }

  global.TKAAnalytics = {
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
