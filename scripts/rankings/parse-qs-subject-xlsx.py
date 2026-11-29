#!/usr/bin/env python3
"""Parse official QS World University Rankings by Subject 2026 XLSX into SubjectRankingManifest JSON."""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[2]
XLSX_PATH = ROOT / "data/rankings/raw/qs/qs_subject_2026.xlsx"
OUT_PATH = ROOT / "data/rankings/subjects/qs_subject/2026.json"
TARGET_YEAR = 2026

MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"

SKIP_SHEETS = {"index", "methodology"}

# Map normalized sheet/title prefixes to (cip2, category).
SUBJECT_RULES: list[tuple[str, str, str]] = [
    ("computer science", "11", "OVERALL"),
    ("data science", "11", "DATA_SCIENCE_AI"),
    ("engineering & technology", "14", "OVERALL"),
    ("engineering - chemical", "14", "CHEMICAL_ENGINEERING"),
    ("engineering - civil", "14", "CIVIL_ENGINEERING"),
    ("engineering - electrical", "14", "ELECTRICAL_ENGINEERING"),
    ("engineering - mechanical", "14", "MECHANICAL_ENGINEERING"),
    ("engineering - mineral", "14", "MINERAL_MINING_ENGINEERING"),
    ("petroleum engineering", "14", "PETROLEUM_ENGINEERING"),
    ("business & management", "52", "OVERALL"),
    ("accounting & finance", "52", "ACCOUNTING_FINANCE"),
    ("marketing", "52", "MARKETING"),
    ("hospitality & leisure", "52", "HOSPITALITY_LEISURE"),
    ("economics & econometrics", "45", "OVERALL"),
    ("politics", "45", "POLITICS"),
    ("sociology", "45", "SOCIOLOGY"),
    ("anthropology", "45", "ANTHROPOLOGY"),
    ("development studies", "45", "DEVELOPMENT_STUDIES"),
    ("geography", "45", "GEOGRAPHY"),
    ("social sciences & management", "45", "SOCIAL_SCIENCES_MANAGEMENT"),
    ("biological sciences", "26", "OVERALL"),
    ("anatomy & physiology", "26", "ANATOMY_PHYSIOLOGY"),
    ("mathematics", "27", "OVERALL"),
    ("statistics & operational", "27", "STATISTICS_OR"),
    ("physics & astronomy", "40", "OVERALL"),
    ("chemistry", "40", "CHEMISTRY"),
    ("earth & marine", "40", "EARTH_MARINE_SCIENCES"),
    ("geology", "40", "GEOLOGY"),
    ("geophysics", "40", "GEOPHYSICS"),
    ("materials science", "40", "MATERIALS_SCIENCE"),
    ("natural sciences", "40", "NATURAL_SCIENCES"),
    ("psychology", "42", "OVERALL"),
    ("nursing", "51", "OVERALL"),
    ("medicine", "51", "MEDICINE"),
    ("pharmacy & pharmacology", "51", "PHARMACY"),
    ("dentistry", "51", "DENTISTRY"),
    ("veterinary science", "51", "VETERINARY"),
    ("life sciences & medicine", "51", "LIFE_SCIENCES_MEDICINE"),
    ("architecture", "04", "OVERALL"),
    ("art & design", "50", "OVERALL"),
    ("performing arts", "50", "PERFORMING_ARTS"),
    ("music", "50", "MUSIC"),
    ("history of art", "50", "HISTORY_OF_ART"),
    ("communication & media", "09", "OVERALL"),
    ("education", "13", "OVERALL"),
    ("english language", "23", "OVERALL"),
    ("history_subject", "54", "OVERALL"),
    ("history", "54", "OVERALL"),
    ("classics", "54", "CLASSICS"),
    ("archaeology", "54", "ARCHAEOLOGY"),
    ("philosophy", "38", "OVERALL"),
    ("theology", "38", "THEOLOGY"),
    ("linguistics", "16", "OVERALL"),
    ("modern languages", "16", "MODERN_LANGUAGES"),
    ("agriculture & forestry", "01", "OVERALL"),
    ("environmental sciences", "03", "OVERALL"),
    ("law", "22", "OVERALL"),
    ("social policy", "44", "OVERALL"),
    ("sports-related", "31", "OVERALL"),
    ("library & information", "25", "OVERALL"),
    ("arts & humanities", "24", "OVERALL"),
]


def col_ref_to_idx(ref: str) -> int:
    letters = "".join(ch for ch in ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def load_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in zf.namelist():
        return []
    root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
    strings: list[str] = []
    for si in root.findall(f"{{{MAIN_NS}}}si"):
        parts = [t.text or "" for t in si.iter(f"{{{MAIN_NS}}}t")]
        strings.append("".join(parts))
    return strings


def read_sheet_rows(zf: zipfile.ZipFile, target_path: str, shared: list[str]) -> list[dict[int, str]]:
    root = ET.fromstring(zf.read(target_path))
    rows: list[dict[int, str]] = []
    for row_el in root.findall(f".//{{{MAIN_NS}}}sheetData/{{{MAIN_NS}}}row"):
        row_dict: dict[int, str] = {}
        for cell in row_el.findall(f"{{{MAIN_NS}}}c"):
            ref = cell.attrib.get("r", "")
            if not ref:
                continue
            col_idx = col_ref_to_idx(ref)
            cell_type = cell.attrib.get("t", "")
            val = ""
            if cell_type == "s":
                v_el = cell.find(f"{{{MAIN_NS}}}v")
                if v_el is not None and v_el.text is not None:
                    s_idx = int(v_el.text)
                    if 0 <= s_idx < len(shared):
                        val = shared[s_idx]
            elif cell_type == "inlineStr":
                parts = [t.text or "" for t in cell.iter(f"{{{MAIN_NS}}}t")]
                val = "".join(parts)
            else:
                v_el = cell.find(f"{{{MAIN_NS}}}v")
                if v_el is not None and v_el.text is not None:
                    val = v_el.text
            cleaned = val.strip()
            if cleaned:
                row_dict[col_idx] = cleaned
        if row_dict:
            rows.append(row_dict)
    return rows


def map_subject(sheet_name: str, title_text: str) -> tuple[str, str]:
    candidates = [title_text.lower().strip(), sheet_name.lower().strip()]
    for cand in candidates:
        for prefix, cip2, category in SUBJECT_RULES:
            if cand.startswith(prefix):
                return cip2, category
    slug = re.sub(r"[^A-Z0-9]+", "_", (title_text or sheet_name).upper()).strip("_")
    return "99", slug or "OTHER"


def clean_qs_institution_name(raw_name: str) -> str:
    name = raw_name.strip()
    # Strip trailing QS acronym/short alias like "(MIT)", "(UCB)", "(UT Austin)", "(NYU)".
    name = re.sub(r"\s*\([A-Za-z0-9 &.\-/]{2,24}\)\s*$", "", name).strip()
    return name


def parse_qs_rank(raw_rank: str) -> tuple[int, int | None, bool, str] | None:
    text = raw_rank.replace(",", "").replace("–", "-").replace("—", "-").strip()
    if not text:
        return None

    band = re.match(r"^(\d{1,4})\s*-\s*(\d{1,4})$", text)
    if band:
        low, high = int(band.group(1)), int(band.group(2))
        if low > 0 and high >= low:
            return (low, high, False, f"#{low}-{high}")

    plus = re.match(r"^(\d{1,4})\+$", text)
    if plus:
        low = int(plus.group(1))
        if low > 0:
            return (low, None, False, f"#{low}+")

    tied_prefix = text.startswith("=")
    num_match = re.match(r"^=?(\d{1,4})$", text)
    if num_match:
        rank = int(num_match.group(1))
        if rank > 0:
            return (rank, None, tied_prefix, f"#{rank}")

    return None


def main() -> None:
    if not XLSX_PATH.exists():
        raise FileNotFoundError(f"Missing workbook: {XLSX_PATH}")

    with zipfile.ZipFile(XLSX_PATH) as zf:
        shared = load_shared_strings(zf)
        wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
        rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))

        rel_map: dict[str, str] = {}
        for rel in rels_root.findall(f"{{{PKG_REL_NS}}}Relationship"):
            rid = rel.attrib["Id"]
            target = rel.attrib["Target"].lstrip("/")
            if not target.startswith("xl/"):
                target = f"xl/{target}"
            rel_map[rid] = target

        sheets = [
            (s.attrib["name"], rel_map[s.attrib[f"{{{REL_NS}}}id"]])
            for s in wb_root.findall(f".//{{{MAIN_NS}}}sheet")
        ]

        entries: list[dict] = []
        seq = 0
        sheets_parsed = 0
        unique_us_names: set[str] = set()

        for sheet_name, target_path in sheets:
            if sheet_name.lower().strip() in SKIP_SHEETS:
                continue

            rows = read_sheet_rows(zf, target_path, shared)
            if len(rows) < 3:
                continue

            subject_title = (
                rows[1].get(0, "").strip()
                if len(rows) > 1 and rows[1].get(0, "").strip()
                else rows[0].get(0, "").strip()
            ) or sheet_name.strip()
            # Clean occasional sheet title suffix like "QS World University Rankings by Subject 2026: ..."
            subject_title = re.sub(
                r"^QS World University Rankings by Subject\s*\d{4}\s*[:\-–]\s*",
                "",
                subject_title,
                flags=re.IGNORECASE,
            ).strip() or sheet_name.strip()

            header_idx = None
            rank_col = None
            inst_col = None
            country_col = None

            for idx, row in enumerate(rows[:10]):
                norm_cols = {c: v.upper().strip() for c, v in row.items()}
                inst_hits = [c for c, v in norm_cols.items() if "INSTITUTION" in v]
                country_hits = [c for c, v in norm_cols.items() if "COUNTRY" in v or "TERRITORY" in v]
                if inst_hits and country_hits:
                    header_idx = idx
                    inst_col = inst_hits[0]
                    country_col = country_hits[0]
                    rank_hits = [c for c, v in norm_cols.items() if "2026" in v or v == "RANK"]
                    rank_col = rank_hits[0] if rank_hits else 0
                    break

            if header_idx is None or inst_col is None or country_col is None or rank_col is None:
                print(f"[QS Subject] Skipping sheet without recognizable header: {sheet_name}")
                continue

            cip2, category = map_subject(sheet_name, subject_title)
            sheets_parsed += 1

            # First pass: parse all global rows on this sheet to get true global totalRanked & tie counts.
            parsed_rows: list[tuple[tuple[int, int | None, bool, str], str, str]] = []
            global_single_rank_counts: Counter[int] = Counter()

            for row in rows[header_idx + 1 :]:
                raw_rank = row.get(rank_col, "")
                raw_inst = row.get(inst_col, "")
                raw_country = row.get(country_col, "")
                if not raw_rank or not raw_inst:
                    continue
                parsed = parse_qs_rank(raw_rank)
                if parsed is None:
                    continue
                rank_int, rank_upper, _, _ = parsed
                if rank_upper is None and not parsed[3].endswith("+"):
                    global_single_rank_counts[rank_int] += 1
                parsed_rows.append((parsed, raw_inst, raw_country))

            total_ranked = len(parsed_rows)
            seen_in_sheet: set[str] = set()

            us_country_names = {
                "United States of America".lower(),
                "United States".lower(),
                "usa",
            }
            for parsed, raw_inst, raw_country in parsed_rows:
                country_norm = raw_country.lower().strip()
                if country_norm not in us_country_names:
                    continue

                cleaned_name = clean_qs_institution_name(raw_inst)
                dedupe_key = cleaned_name.lower()
                if not cleaned_name or dedupe_key in seen_in_sheet:
                    continue
                seen_in_sheet.add(dedupe_key)
                unique_us_names.add(cleaned_name)

                rank_int, rank_upper, tied_prefix, base_display = parsed
                if rank_upper is not None or base_display.endswith("+"):
                    tie_count = 0
                    rank_display = base_display
                else:
                    global_freq = global_single_rank_counts[rank_int]
                    is_tied = tied_prefix or global_freq > 1
                    tie_count = max(global_freq, 2) if is_tied else 0
                    rank_display = f"#{rank_int} (Tied)" if is_tied else f"#{rank_int}"

                seq += 1
                entries.append(
                    {
                        "source": "QS_SUBJECT",
                        "year": TARGET_YEAR,
                        "category": category,
                        "sourceSubjectName": subject_title,
                        "degreeScope": "GLOBAL_SUBJECT",
                        "cip2": cip2,
                        "nameEn": cleaned_name,
                        "rankInteger": rank_int,
                        "rankUpper": rank_upper,
                        "rankDisplay": rank_display,
                        "tieCount": tie_count,
                        "totalRanked": total_ranked,
                        "verificationId": f"QS-{TARGET_YEAR}-SUBJ-{seq:05d}",
                        "sourceUrl": "https://www.topuniversities.com/subject-rankings",
                    }
                )

        manifest = {
            "kind": "SUBJECT",
            "source": "QS_SUBJECT",
            "year": TARGET_YEAR,
            "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "sourceUrl": "https://www.topuniversities.com/subject-rankings",
            "entries": entries,
        }

        OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        OUT_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        print(
            f"[QS Subject] Parsed {sheets_parsed} sheets -> {len(entries)} U.S. entries "
            f"across {len(unique_us_names)} distinct U.S. institutions -> {OUT_PATH.relative_to(ROOT)}"
        )


if __name__ == "__main__":
    main()
