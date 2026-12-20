(function (global) {
  'use strict';

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function shuffleWithKey(correctVal, distractors, keyIndex, keys) {
    const opsi = {};
    let dIdx = 0;
    for (let i = 0; i < keys.length; i += 1) {
      if (i === keyIndex) {
        opsi[keys[i]] = String(correctVal);
      } else {
        opsi[keys[i]] = String(distractors[dIdx % distractors.length]);
        dIdx += 1;
      }
    }
    return { opsi, kunci: keys[keyIndex] };
  }

  function buildMathKisi() {
    return [
      { id: 'IND-01', topik: 'Bilangan & Eksponen', indikator: 'Menerapkan sifat eksponen, bentuk akar, dan logaritma.', level: 'L1–L2', jumlah_soal: 5 },
      { id: 'IND-02', topik: 'Aljabar & Persamaan', indikator: 'Menyelesaikan persamaan linear, kuadrat, dan SPLDV.', level: 'L1–L3', jumlah_soal: 5 },
      { id: 'IND-03', topik: 'Fungsi & Barisan', indikator: 'Menentukan nilai fungsi, suku ke-n, dan jumlah deret.', level: 'L2–L3', jumlah_soal: 5 },
      { id: 'IND-04', topik: 'Geometri & Trigonometri', indikator: 'Menggunakan Pythagoras, luas, dan jarak titik.', level: 'L1–L2', jumlah_soal: 5 },
      { id: 'IND-05', topik: 'Kalkulus Dasar', indikator: 'Menghitung limit, turunan fungsi, dan integral tentu.', level: 'L2–L3', jumlah_soal: 5 },
      { id: 'IND-06', topik: 'Statistika & Peluang', indikator: 'Menghitung rata-rata, permutasi, dan peluang kejadian.', level: 'L1–L3', jumlah_soal: 5 }
    ];
  }

  function buildBindKisi() {
    return [
      { id: 'IND-01', topik: 'Ide Pokok & Tersurat', indikator: 'Menentukan ide pokok dan informasi tersurat pada bacaan.', level: 'L1–L2', jumlah_soal: 5 },
      { id: 'IND-02', topik: 'Inferensi & Tersirat', indikator: 'Menyimpulkan makna kata dan isi tersirat dalam teks.', level: 'L2–L3', jumlah_soal: 5 },
      { id: 'IND-03', topik: 'Struktur & Koherensi', indikator: 'Mengidentifikasi konjungsi dan kepaduan antar kalimat.', level: 'L2', jumlah_soal: 5 },
      { id: 'IND-04', topik: 'Kalimat Efektif', indikator: 'Memperbaiki kalimat tidak efektif dan penggunaan kata baku.', level: 'L1–L2', jumlah_soal: 5 },
      { id: 'IND-05', topik: 'EYD V & Tanda Baca', indikator: 'Menerapkan penulisan huruf kapital, di-, dan tanda baca.', level: 'L1–L2', jumlah_soal: 5 },
      { id: 'IND-06', topik: 'Sastra & Argumentasi', indikator: 'Menganalisis majas, amanat, serta fakta dan opini.', level: 'L2–L3', jumlah_soal: 5 }
    ];
  }

  function makeMathQuestion(pkgNum, qIdx) {
    const nomor = qIdx + 1;
    const indIdx = Math.floor(qIdx / 5);
    const indId = 'IND-0' + (indIdx + 1);
    const subIdx = qIdx % 5;
    const keys = ['A', 'B', 'C', 'D', 'E'];
    const keyIndex = (pkgNum + qIdx) % 5;
    const a = 2 + ((pkgNum + subIdx) % 6);
    const b = 2 + ((pkgNum * 2 + subIdx) % 5);
    const c = 1 + ((pkgNum + qIdx) % 4);
    const level = subIdx === 4 ? 'L3' : subIdx >= 2 ? 'L2' : 'L1';

    let pertanyaan = '';
    let ans = '';
    let wrongs = [];
    let pembahasan = '';

    if (indIdx === 0) {
      const m = a + 2;
      const n = b + 1;
      const p = c;
      const exp = m + n - p;
      const val = Math.pow(2, Math.min(exp, 8));
      const realExp = Math.min(exp, 8);
      const adjM = realExp + p - n;
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Nilai dari (2^' + adjM + ' × 2^' + n + ') ÷ 2^' + p + ' adalah …';
      ans = String(val);
      wrongs = [String(val / 2), String(val * 2), String(val + 2), String(Math.max(1, val - 4))];
      pembahasan = 'Gunakan sifat eksponen: 2^(' + adjM + ' + ' + n + ' − ' + p + ') = 2^' + realExp + ' = ' + val + '.';
    } else if (indIdx === 1) {
      const r1 = a;
      const r2 = a + c;
      const sum = r1 + r2;
      const prod = r1 * r2;
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Jumlah kedua akar persamaan kuadrat x² − ' + sum + 'x + ' + prod + ' = 0 ditambah hasil kalinya adalah …';
      const result = sum + prod;
      ans = String(result);
      wrongs = [String(result - 2), String(result + 2), String(sum), String(prod)];
      pembahasan = 'x₁ + x₂ = ' + sum + ' dan x₁·x₂ = ' + prod + ', sehingga jumlah keduanya = ' + result + '.';
    } else if (indIdx === 2) {
      const u1 = a + pkgNum % 4;
      const diff = b;
      const targetN = 5 + subIdx * 2;
      const un = u1 + (targetN - 1) * diff;
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Suku ke-' + targetN + ' dari barisan aritmetika dengan suku pertama ' + u1 + ' dan beda ' + diff + ' adalah …';
      ans = String(un);
      wrongs = [String(un - diff), String(un + diff), String(un - 1), String(un + 2 * diff)];
      pembahasan = 'Gunakan Uₙ = a + (n − 1)b = ' + u1 + ' + (' + targetN + ' − 1) × ' + diff + ' = ' + un + '.';
    } else if (indIdx === 3) {
      const k = 1 + ((pkgNum + subIdx) % 4);
      const s1 = 3 * k;
      const s2 = 4 * k;
      const s3 = 5 * k;
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Segitiga siku-siku memiliki dua sisi penyiku ' + s1 + ' cm dan ' + s2 + ' cm. Panjang sisi miringnya adalah …';
      ans = s3 + ' cm';
      wrongs = [(s3 - 1) + ' cm', (s3 + 1) + ' cm', (s3 + 2) + ' cm', (s1 + s2) + ' cm'];
      pembahasan = 'Dengan Pythagoras: √(' + s1 + '² + ' + s2 + '²) = √(' + (s1 * s1 + s2 * s2) + ') = ' + s3 + ' cm.';
    } else if (indIdx === 4) {
      const coeff = a;
      const lin = b + subIdx;
      const xVal = 1 + (subIdx % 3);
      const deriv = 2 * coeff * xVal + lin;
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Jika f(x) = ' + coeff + 'x² + ' + lin + 'x − ' + c + ', maka nilai turunan f\'(' + xVal + ') adalah …';
      ans = String(deriv);
      wrongs = [String(deriv - 2), String(deriv + 2), String(deriv + coeff), String(Math.max(1, deriv - coeff))];
      pembahasan = 'f\'(x) = ' + (2 * coeff) + 'x + ' + lin + '. Substitusi x = ' + xVal + ' menghasilkan ' + deriv + '.';
    } else {
      const base = a * 2 + (pkgNum % 5);
      const vals = [base - 2, base - 1, base, base + 1, base + 2];
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Rata-rata (mean) dari data ' + vals.join(', ') + ' adalah …';
      ans = String(base);
      wrongs = [String(base - 1), String(base + 1), String(base - 2), String(base + 2)];
      const total = vals.reduce((s, v) => s + v, 0);
      pembahasan = 'Jumlah data = ' + total + ' dibagi 5 data = ' + base + '.';
    }

    const { opsi, kunci } = shuffleWithKey(ans, wrongs, keyIndex, keys);
    return {
      id: 'MS' + pad2(pkgNum) + 'Q' + pad2(nomor),
      nomor,
      indikator_id: indId,
      level,
      tipe: 'pg',
      pertanyaan,
      opsi,
      kunci,
      pembahasan
    };
  }

  const BIND_THEMES = [
    { topic: 'literasi digital', benefit: 'meningkatkan kemampuan menyaring informasi', baku: 'kualitas', salah: 'kwalitas' },
    { topic: 'transportasi umum', benefit: 'mengurangi kemacetan dan emisi kota', baku: 'aktivitas', salah: 'aktifitas' },
    { topic: 'bank sampah', benefit: 'memilah limbah plastik bernilai guna', baku: 'risiko', salah: 'resiko' },
    { topic: 'kebun hidroponik', benefit: 'menghemat penggunaan air dan lahan', baku: 'praktik', salah: 'praktek' },
    { topic: 'perpustakaan keliling', benefit: 'memperluas akses baca bagi pelajar', baku: 'sistem', salah: 'sistim' }
  ];

  function makeBindQuestion(pkgNum, qIdx) {
    const nomor = qIdx + 1;
    const indIdx = Math.floor(qIdx / 5);
    const indId = 'IND-0' + (indIdx + 1);
    const subIdx = qIdx % 5;
    const keys = ['A', 'B', 'C', 'D'];
    const keyIndex = (pkgNum + qIdx) % 4;
    const theme = BIND_THEMES[(pkgNum + subIdx) % BIND_THEMES.length];
    const level = subIdx === 4 ? 'L3' : subIdx >= 2 ? 'L2' : 'L1';

    let pertanyaan = '';
    let ans = '';
    let wrongs = [];
    let pembahasan = '';

    if (indIdx === 0) {
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Bacalah kalimat berikut!\n"Program ' + theme.topic + ' di sekolah terbukti ' + theme.benefit + '."\nIde pokok pernyataan tersebut adalah …';
      ans = 'Manfaat program ' + theme.topic + ' di sekolah';
      wrongs = [
        'Anggaran tahunan untuk pengadaan gedung sekolah',
        'Jadwal libur semester bagi peserta didik',
        'Daftar lokasi wisata edukasi di luar daerah'
      ];
      pembahasan = 'Kalimat secara tersurat menyoroti manfaat utama dari pelaksanaan program ' + theme.topic + ' di sekolah.';
    } else if (indIdx === 1) {
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Jika partisipasi warga dalam ' + theme.topic + ' terus meningkat setiap tahun, simpulan yang paling logis adalah …';
      ans = 'Kesadaran kolektif masyarakat terhadap manfaat ' + theme.topic + ' semakin kuat';
      wrongs = [
        'Program ' + theme.topic + ' tidak lagi dibutuhkan pada masa mendatang',
        'Seluruh warga menolak mendukung kegiatan bersama',
        'Manfaat program menurun drastis seiring jumlah peserta'
      ];
      pembahasan = 'Peningkatan partisipasi secara konsisten menyiratkan tumbuhnya kesadaran masyarakat terhadap nilai manfaat program tersebut.';
    } else if (indIdx === 2) {
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] "(1) Pelaksanaan ' + theme.topic + ' berjalan teratur. (2) …, hasil yang dicapai melampaui target."\nKonjungsi antarkalimat yang tepat untuk kalimat (2) adalah …';
      ans = 'Oleh karena itu';
      wrongs = ['Sebaliknya', 'Namun', 'Meskipun demikian'];
      pembahasan = 'Hubungan antara kalimat (1) dan (2) bersifat sebab–akibat sehingga konjungsi yang tepat adalah "Oleh karena itu".';
    } else if (indIdx === 3) {
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Penulisan kata baku yang sesuai KBBI untuk melengkapi teks tentang ' + theme.topic + ' adalah …';
      ans = theme.baku;
      wrongs = [theme.salah, theme.baku + 'nyaa', theme.salah.toUpperCase()];
      pembahasan = 'Bentuk baku sesuai KBBI adalah "' + theme.baku + '", bukan "' + theme.salah + '".';
    } else if (indIdx === 4) {
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Manakah penulisan kata depan "di" yang tepat sesuai EYD V?';
      ans = 'Kegiatan ' + theme.topic + ' dilaksanakan di aula sekolah.';
      wrongs = [
        'Kegiatan ' + theme.topic + ' di laksanakan di aula sekolah.',
        'Kegiatan ' + theme.topic + ' dilaksanakan diaula sekolah.',
        'Kegiatan ' + theme.topic + ' di laksanakan diaula sekolah.'
      ];
      pembahasan = 'Imbuhan pasif "dilaksanakan" ditulis serangkai, sedangkan kata depan penunjuk tempat "di aula" ditulis terpisah.';
    } else {
      pertanyaan = '[Paket ' + pad2(pkgNum) + '] Manakah kalimat berikut yang termasuk kalimat FAKTA?';
      ans = 'Sebanyak ' + (20 + pkgNum) + ' sekolah mengikuti pelatihan ' + theme.topic + ' pada tahun 2025.';
      wrongs = [
        'Menurut saya, ' + theme.topic + ' adalah kegiatan paling seru sepanjang tahun.',
        'Pelatihan ' + theme.topic + ' seharusnya diwajibkan tanpa pengecualian.',
        'Sepertinya seluruh siswa akan langsung menyukai ' + theme.topic + '.'
      ];
      pembahasan = 'Kalimat dengan jumlah terukur dan waktu pasti dapat dibuktikan kebenarannya secara objektif sehingga termasuk fakta.';
    }

    const { opsi, kunci } = shuffleWithKey(ans, wrongs, keyIndex, keys);
    return {
      id: 'BS' + pad2(pkgNum) + 'Q' + pad2(nomor),
      nomor,
      indikator_id: indId,
      level,
      tipe: 'pg',
      pertanyaan,
      opsi,
      kunci,
      pembahasan
    };
  }

  /**
   * Generates deterministic seed packages: default 20 Matematika (A-E) + 20 Bahasa Indonesia (A-D)
   * = 40 packages, 30 questions each = 1,200 questions.
   */
  function generateSeedPackages(options) {
    const opts = options || {};
    const mtkCount = typeof opts.mtkCount === 'number' ? opts.mtkCount : 20;
    const bindCount = typeof opts.bindCount === 'number' ? opts.bindCount : 20;
    const questionsPerPkg = typeof opts.questionsPerPkg === 'number' ? opts.questionsPerPkg : 30;
    const packages = [];

    for (let i = 1; i <= mtkCount; i += 1) {
      const questions = [];
      for (let q = 0; q < questionsPerPkg; q += 1) {
        questions.push(makeMathQuestion(i, q));
      }
      packages.push({
        package_id: 'MTK-SEED-' + pad2(i),
        mapel: 'Matematika',
        paket: 'Uji Skala MTK #' + pad2(i),
        jenjang: 'SMA/SMK',
        versi: '1.0.0',
        durasi_menit: 75,
        kode_akses: '',
        is_builtin: false,
        is_seed: true,
        deskripsi: 'Paket uji skala otomatis Matematika #' + pad2(i) + ' (5 opsi A–E, ' + questionsPerPkg + ' soal).',
        kisi_kisi: buildMathKisi(),
        questions
      });
    }

    for (let i = 1; i <= bindCount; i += 1) {
      const questions = [];
      for (let q = 0; q < questionsPerPkg; q += 1) {
        questions.push(makeBindQuestion(i, q));
      }
      packages.push({
        package_id: 'BIND-SEED-' + pad2(i),
        mapel: 'Bahasa Indonesia',
        paket: 'Uji Skala BIND #' + pad2(i),
        jenjang: 'SMA/SMK',
        versi: '1.0.0',
        durasi_menit: 60,
        kode_akses: '',
        is_builtin: false,
        is_seed: true,
        deskripsi: 'Paket uji skala otomatis Bahasa Indonesia #' + pad2(i) + ' (4 opsi A–D, ' + questionsPerPkg + ' soal).',
        kisi_kisi: buildBindKisi(),
        questions
      });
    }

    return packages;
  }

  global.TKASeedGenerator = {
    generateSeedPackages
  };
})(window);
