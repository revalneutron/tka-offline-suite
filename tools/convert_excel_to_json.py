#!/usr/bin/env python3
"""
Konverter Excel (.xlsx) -> JSON Paket Soal TKA Offline Suite.

Mendukung 3 variasi bentuk soal:
  - pg_sederhana (default jika kolom tipe_soal kosong): kunci 1 huruf tunggal, mis. "B"
  - pg_kompleks (MCMA / checkbox): kunci multi-huruf dipisah koma/pipe/titik koma, mis. "A,C" atau "A|C"
  - pg_kategori (matriks Benar/Salah atau label kustom lewat label_kategori):
    kolom opsi_A..opsi_E non-kosong dipetakan berurutan sebagai daftar pernyataan,
    kunci wajib berjumlah sama dengan jumlah pernyataan, mis. "B,S,B" atau "Y|T|Y"

Mendukung openpyxl (bila terpasang) maupun fallback pembaca .xlsx bawaan
menggunakan standard library (zipfile + xml.etree.ElementTree).

Pemakaian:
  python tools/convert_excel_to_json.py tools/template_paket_tka.xlsx data/sample_paket_variasi_01.json
"""

from __future__ import annotations

import base64
import json
import mimetypes
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Tuple, Any, Optional

OPTION_COLS = ["A", "B", "C", "D", "E"]
VALID_TYPES = {"pg_sederhana", "pg_kompleks", "pg_kategori"}
VALID_SCORE_MODES = {"dikotomi", "parsial"}


# ---------------------------------------------------------------------------
# Pembaca .xlsx (openpyxl + fallback pure Python)
# ---------------------------------------------------------------------------

def _col_letters_to_index(ref: str) -> int:
    match = re.match(r"([A-Za-z]+)", ref or "")
    if not match:
        return 0
    idx = 0
    for ch in match.group(1).upper():
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def _read_xlsx_stdlib(path: Path) -> Dict[str, List[List[str]]]:
    """Membaca seluruh sheet dari file .xlsx hanya memakai stdlib Python."""
    ns = {
        "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
        "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "pr": "http://schemas.openxmlformats.org/package/2006/relationships",
    }
    sheets: Dict[str, List[List[str]]] = {}

    with zipfile.ZipFile(path, "r") as zf:
        # Shared strings (opsional)
        shared_strings: List[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", ns):
                parts = [t.text or "" for t in si.findall(".//m:t", ns)]
                shared_strings.append("".join(parts))

        # Pemetaan rId -> target path
        rels: Dict[str, str] = {}
        rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        for rel in rels_root.findall("pr:Relationship", ns):
            rid = rel.attrib.get("Id", "")
            target = rel.attrib.get("Target", "").lstrip("/")
            if not target.startswith("xl/"):
                target = "xl/" + target
            rels[rid] = target

        # Daftar sheet
        wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
        for sheet_el in wb_root.findall(".//m:sheet", ns):
            name = sheet_el.attrib.get("name", "")
            rid = sheet_el.attrib.get(f"{{{ns['r']}}}id", "")
            target = rels.get(rid)
            if not target or target not in zf.namelist():
                continue

            ws_root = ET.fromstring(zf.read(target))
            rows_out: List[List[str]] = []
            for row_el in ws_root.findall(".//m:sheetData/m:row", ns):
                cell_map: Dict[int, str] = {}
                max_col = -1
                for c_el in row_el.findall("m:c", ns):
                    col_idx = _col_letters_to_index(c_el.attrib.get("r", "A1"))
                    c_type = c_el.attrib.get("t", "")
                    val = ""
                    if c_type == "inlineStr":
                        parts = [t.text or "" for t in c_el.findall(".//m:t", ns)]
                        val = "".join(parts)
                    else:
                        v_el = c_el.find("m:v", ns)
                        raw_v = v_el.text if (v_el is not None and v_el.text is not None) else ""
                        if c_type == "s":
                            try:
                                val = shared_strings[int(raw_v)]
                            except (ValueError, IndexError):
                                val = raw_v
                        else:
                            val = raw_v
                    cell_map[col_idx] = val
                    if col_idx > max_col:
                        max_col = col_idx
                if max_col >= 0:
                    row_vals = [cell_map.get(i, "") for i in range(max_col + 1)]
                    rows_out.append(row_vals)
            sheets[name] = rows_out

    return sheets


def read_xlsx(path: Path) -> Dict[str, List[List[str]]]:
    try:
        import openpyxl  # type: ignore
    except ImportError:
        return _read_xlsx_stdlib(path)

    wb = openpyxl.load_workbook(path, data_only=True)
    result: Dict[str, List[List[str]]] = {}
    for name in wb.sheetnames:
        ws = wb[name]
        rows: List[List[str]] = []
        for row in ws.iter_rows(values_only=True):
            rows.append(["" if v is None else str(v) for v in row])
        result[name] = rows
    return result


# ---------------------------------------------------------------------------
# Utilitas & Validasi Ketat
# ---------------------------------------------------------------------------

def rows_to_dicts(rows: List[List[str]]) -> List[Dict[str, str]]:
    if not rows:
        return []
    headers = [str(h).strip() for h in rows[0]]
    items: List[Dict[str, str]] = []
    for row in rows[1:]:
        if not any(str(cell).strip() for cell in row):
            continue
        rec: Dict[str, str] = {}
        for i, h in enumerate(headers):
            if not h:
                continue
            rec[h] = str(row[i]).strip() if i < len(row) else ""
        items.append(rec)
    return items


def parse_category_labels(label_str: str) -> List[Tuple[str, str]]:
    raw = [p.strip() for p in (label_str or "").split("|") if p.strip()]
    labels = raw if len(raw) >= 2 else ["Benar", "Salah"]
    used = set()
    out: List[Tuple[str, str]] = []
    for idx, lbl in enumerate(labels):
        code = lbl[0].upper()
        if not code or code in used:
            code = lbl[:2].upper()
        if not code or code in used:
            code = f"K{idx + 1}"
        used.add(code)
        out.append((code, lbl))
    return out


def split_tokens(val: str) -> List[str]:
    return [t.strip() for t in re.split(r"[|,;\s]+", val or "") if t.strip()]


def parse_int(val: str, default: int = 0) -> int:
    try:
        return int(float(val))
    except (ValueError, TypeError):
        return default


def embed_image_if_local(raw_src: str, base_dir: Optional[Path]) -> str:
    """Jika path gambar lokal ditemukan relatif terhadap workbook, embed sebagai data URI base64."""
    src = (raw_src or "").strip()
    if not src or src.startswith("data:") or src.startswith("http://") or src.startswith("https://"):
        return src
    if base_dir is None:
        return src
    candidate = (base_dir / src).resolve()
    if candidate.is_file():
        mime, _ = mimetypes.guess_type(str(candidate))
        mime = mime or "image/png"
        b64 = base64.b64encode(candidate.read_bytes()).decode("ascii")
        return f"data:{mime};base64,{b64}"
    return src


def validate_latex_balance(text: str) -> List[str]:
    """Memvalidasi keseimbangan delimiter LaTeX ($, $$, \\(\\), \\[\\], dan kurung kurawal)."""
    issues: List[str] = []
    if not text:
        return issues
    # Abaikan tanda $ yang di-escape (\$)
    cleaned = re.sub(r"\\\$", "", text)
    if cleaned.count("$$") % 2 != 0:
        issues.append("delimiter '$$' tidak berpasangan")
    no_display = cleaned.replace("$$", "")
    if no_display.count("$") % 2 != 0:
        issues.append("delimiter '$' tidak berpasangan")
    if len(re.findall(r"\\\(", text)) != len(re.findall(r"\\\)", text)):
        issues.append("delimiter '\\(' / '\\)' tidak berpasangan")
    if len(re.findall(r"\\\[", text)) != len(re.findall(r"\\\]", text)):
        issues.append("delimiter '\\[' / '\\]' tidak berpasangan")
    # Periksa keseimbangan { } hanya di dalam segmen math
    for expr in re.findall(r"\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)", text):
        seg = next((g for g in expr if g), "")
        if seg.count("{") != seg.count("}"):
            issues.append(f"kurung kurawal LaTeX tidak seimbang pada '{seg[:24]}'")
    return issues


def convert_workbook_to_package(
    sheets: Dict[str, List[List[str]]],
    base_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    errors: List[str] = []

    # 1. Metadata
    meta_rows = rows_to_dicts(sheets.get("Metadata", []))
    meta: Dict[str, str] = {}
    for row in meta_rows:
        k = (row.get("field") or row.get("key") or "").strip()
        v = (row.get("value") or row.get("nilai") or "").strip()
        if k:
            meta[k] = v

    for req in ("package_id", "mapel", "paket"):
        if not meta.get(req):
            errors.append(f"[Metadata] Field wajib '{req}' kosong.")

    # Aturan penskoran aplikasi: dikotomi murni (1 atau 0, all-or-nothing)
    raw_mode = (meta.get("mode_skor_kompleks") or "dikotomi").strip().lower()
    if raw_mode and raw_mode not in VALID_SCORE_MODES:
        errors.append(
            f"[Metadata] mode_skor_kompleks '{raw_mode}' tidak valid. "
            f"Gunakan 'dikotomi'."
        )
    mode_skor = "dikotomi"

    durasi = parse_int(meta.get("durasi_menit", "75"), 75)
    if durasi <= 0:
        errors.append("[Metadata] durasi_menit harus lebih dari 0.")

    # 2. KisiKisi
    kisi_rows = rows_to_dicts(sheets.get("KisiKisi", []))
    kisi_kisi: List[Dict[str, Any]] = []
    for idx, row in enumerate(kisi_rows, start=2):
        kid = (row.get("id") or "").strip()
        if not kid:
            errors.append(f"[KisiKisi baris {idx}] Kolom 'id' wajib diisi.")
            continue
        kisi_kisi.append({
            "id": kid,
            "topik": (row.get("topik") or kid).strip(),
            "indikator": (row.get("indikator") or "").strip(),
            "level": (row.get("level") or "L2").strip(),
            "jumlah_soal": parse_int(row.get("jumlah_soal", "0"), 0),
        })

    # 3. Soal
    soal_rows = rows_to_dicts(sheets.get("Soal", []))
    if not soal_rows:
        errors.append("[Soal] Tidak ditemukan baris soal.")

    questions: List[Dict[str, Any]] = []
    for idx, row in enumerate(soal_rows, start=2):
        nomor = parse_int(row.get("nomor", str(idx - 1)), idx - 1)
        qid = (row.get("id") or f"Q{nomor:02d}").strip()
        ind_id = (row.get("indikator_id") or "").strip()
        level = (row.get("level") or "L2").strip()
        pertanyaan = (row.get("pertanyaan") or "").strip()
        stimulus = (row.get("stimulus") or "").strip()
        pembahasan = (row.get("pembahasan") or "").strip()
        raw_gambar = (row.get("gambar") or "").strip()
        gambar = embed_image_if_local(raw_gambar, base_dir)
        raw_kunci = (row.get("kunci") or "").strip()

        for field_name, field_val in [("stimulus", stimulus), ("pertanyaan", pertanyaan), ("pembahasan", pembahasan)]:
            for issue in validate_latex_balance(field_val):
                errors.append(f"[Soal baris {idx} / {qid}] LaTeX {field_name}: {issue}.")

        tipe = (row.get("tipe_soal") or "pg_sederhana").strip().lower()
        if tipe not in VALID_TYPES:
            errors.append(
                f"[Soal baris {idx} / {qid}] tipe_soal '{tipe}' tidak valid "
                f"(pilih: pg_sederhana, pg_kompleks, pg_kategori)."
            )
            continue

        if not pertanyaan:
            errors.append(f"[Soal baris {idx} / {qid}] Pertanyaan kosong.")

        # Opsi A..E non-kosong secara berurutan
        opsi: Dict[str, str] = {}
        for key in OPTION_COLS:
            val = (row.get(f"opsi_{key}") or "").strip()
            if val:
                opsi[key] = val

        if not opsi:
            errors.append(f"[Soal baris {idx} / {qid}] Tidak ada opsi/pernyataan pada kolom opsi_A..opsi_E.")
            continue

        q_obj: Dict[str, Any] = {
            "id": qid,
            "nomor": nomor,
            "indikator_id": ind_id,
            "level": level,
            "tipe_soal": tipe,
            "pertanyaan": pertanyaan,
            "opsi": opsi,
            "pembahasan": pembahasan,
        }
        if stimulus:
            q_obj["stimulus"] = stimulus
        if gambar:
            q_obj["gambar"] = gambar

        # Embed [img:...] lokal jika ada pada stimulus/pertanyaan/opsi
        for ok, ov in list(opsi.items()):
            for issue in validate_latex_balance(ov):
                errors.append(f"[Soal baris {idx} / {qid}] LaTeX opsi_{ok}: {issue}.")
            opsi[ok] = re.sub(
                r"\[img:([^\]]+)\]",
                lambda m: f"[img:{embed_image_if_local(m.group(1), base_dir)}]",
                ov,
                flags=re.IGNORECASE,
            )
        if stimulus:
            q_obj["stimulus"] = re.sub(
                r"\[img:([^\]]+)\]",
                lambda m: f"[img:{embed_image_if_local(m.group(1), base_dir)}]",
                stimulus,
                flags=re.IGNORECASE,
            )
        q_obj["pertanyaan"] = re.sub(
            r"\[img:([^\]]+)\]",
            lambda m: f"[img:{embed_image_if_local(m.group(1), base_dir)}]",
            pertanyaan,
            flags=re.IGNORECASE,
        )

        if tipe == "pg_sederhana":
            kunci = raw_kunci.upper()
            if len(kunci) != 1 or kunci not in opsi:
                errors.append(
                    f"[Soal baris {idx} / {qid}] pg_sederhana wajib memiliki kunci 1 huruf "
                    f"di rentang opsi {list(opsi.keys())}, ditemukan '{raw_kunci}'."
                )
                continue
            q_obj["kunci"] = kunci

        elif tipe == "pg_kompleks":
            tokens = [t.upper() for t in split_tokens(raw_kunci)]
            if not tokens:
                errors.append(f"[Soal baris {idx} / {qid}] pg_kompleks wajib memiliki minimal 1 kunci jawaban.")
                continue
            if len(tokens) != len(set(tokens)):
                errors.append(
                    f"[Soal baris {idx} / {qid}] kunci pg_kompleks mengandung duplikat: {tokens}."
                )
                continue
            invalid_keys = [t for t in tokens if t not in opsi]
            if invalid_keys:
                errors.append(
                    f"[Soal baris {idx} / {qid}] kunci pg_kompleks {invalid_keys} berada di luar "
                    f"opsi tersedia {list(opsi.keys())}."
                )
                continue
            q_obj["kunci"] = sorted(tokens, key=lambda k: OPTION_COLS.index(k))

        elif tipe == "pg_kategori":
            label_kategori = (row.get("label_kategori") or "Benar|Salah").strip()
            categories = parse_category_labels(label_kategori)
            if len(categories) < 2:
                errors.append(
                    f"[Soal baris {idx} / {qid}] label_kategori harus berisi minimal 2 label dipisah '|'."
                )
                continue
            stmt_count = len(opsi)
            tokens = [t.strip() for t in re.split(r"[|,;]+", raw_kunci) if t.strip()]
            if len(tokens) != stmt_count:
                errors.append(
                    f"[Soal baris {idx} / {qid}] jumlah kunci pg_kategori ({len(tokens)}) "
                    f"harus sama dengan jumlah pernyataan ({stmt_count})."
                )
                continue

            code_map: Dict[str, str] = {}
            for code, lbl in categories:
                code_map[code.upper()] = code
                code_map[lbl.upper()] = code

            norm_kunci: List[str] = []
            bad_tokens: List[str] = []
            for tok in tokens:
                mapped = code_map.get(tok.upper())
                if not mapped:
                    bad_tokens.append(tok)
                else:
                    norm_kunci.append(mapped)

            if bad_tokens:
                valid_hint = ", ".join(f"{c} ({l})" for c, l in categories)
                errors.append(
                    f"[Soal baris {idx} / {qid}] nilai kunci pg_kategori {bad_tokens} tidak cocok "
                    f"dengan label_kategori [{valid_hint}]."
                )
                continue

            q_obj["label_kategori"] = "|".join(lbl for _, lbl in categories)
            q_obj["kunci"] = norm_kunci

        questions.append(q_obj)

    if errors:
        raise ValueError("Validasi gagal:\n- " + "\n- ".join(errors))

    return {
        "package_id": meta["package_id"],
        "mapel": meta["mapel"],
        "paket": meta["paket"],
        "jenjang": meta.get("jenjang") or "SMA/SMK",
        "versi": meta.get("versi") or "1.0.0",
        "durasi_menit": durasi,
        "kode_akses": meta.get("kode_akses") or "",
        "mode_skor_kompleks": mode_skor,
        "deskripsi": meta.get("deskripsi") or "",
        "kisi_kisi": kisi_kisi,
        "questions": questions,
    }


def main(argv: List[str]) -> int:
    if len(argv) < 2:
        print("Pemakaian: python tools/convert_excel_to_json.py <input.xlsx> [output.json]")
        return 1

    input_path = Path(argv[1])
    if not input_path.exists():
        print(f"File tidak ditemukan: {input_path}")
        return 1

    output_path = Path(argv[2]) if len(argv) >= 3 else input_path.with_suffix(".json")

    try:
        sheets = read_xlsx(input_path)
        pkg = convert_workbook_to_package(sheets, base_dir=input_path.parent)
    except Exception as exc:
        print(f"ERROR: {exc}")
        return 1

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(pkg, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"Sukses mengonversi {len(pkg['questions'])} soal "
        f"({pkg['package_id']} - {pkg['mapel']}, mode={pkg['mode_skor_kompleks']}) -> {output_path}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
