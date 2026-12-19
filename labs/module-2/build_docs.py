#!/usr/bin/env python3
"""
BISIG Module 2 — Document Compiler (PDF, DOCX, and XLSX)

Compiles the Module 2 Markdown reports into statistician-ready PDF and DOCX files
with clean BISIG branding, styled tables, and zero horizontal table clipping,
plus a multi-sheet Excel workbook (.xlsx) consolidating all raw CSV/JSON logs.
"""

import base64
import csv
import json
import os
import re
import subprocess

import markdown
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
import docx
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
import weasyprint

MODULE2_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(os.path.dirname(MODULE2_DIR))
RESULTS_DIR = os.path.join(MODULE2_DIR, "results")
LOGO_PATH = os.path.join(ROOT_DIR, "image/logo.png")


def get_logo_base64():
    if os.path.exists(LOGO_PATH):
        with open(LOGO_PATH, "rb") as f:
            return "data:image/png;base64," + base64.b64encode(f.read()).decode("ascii")
    return ""


def preprocess_math_for_html(md_text: str) -> str:
    """Replace LaTeX math snippets with clean typographic HTML and normalize nested lists for Python-Markdown."""
    md_text = md_text.replace(
        r"$$\text{WER} = \frac{S + D + I}{N} \times 100\%$$",
        '<div class="math-block"><b>WER</b> = (<i>S</i> + <i>D</i> + <i>I</i>) / <i>N</i> &times; 100%</div>',
    )
    md_text = md_text.replace(
        r"$\text{WER} = \frac{S + D + I}{N} \times 100\%$",
        "<b>WER</b> = (<i>S</i> + <i>D</i> + <i>I</i>) / <i>N</i> &times; 100%",
    )
    md_text = md_text.replace(
        r"$$\alpha = \frac{i}{N + 1}$$",
        '<div class="math-block">&alpha; = <i>i</i> / (<i>N</i> + 1)</div>',
    )
    md_text = md_text.replace(
        r"$\text{Points} = (\text{HistoryCount} \times 10) + (\text{VerificationCount} \times 50) = 450$",
        "<b>Points</b> = (HistoryCount &times; 10) + (VerificationCount &times; 50) = 450",
    )
    # Ensure blank line before top-level bullet lists preceded by a colon line
    md_text = re.sub(r"(:\s*\n)(- |\* )", r"\1\n\2", md_text)
    # Convert 2-space nested bullets to 4-space for Python-Markdown
    md_text = re.sub(r"(?m)^  (- |\* )", r"    \1", md_text)
    return md_text


def compile_md_to_pdf(md_path: str, pdf_path: str, title: str, subtitle: str, landscape: bool = False, asset_base_dir: str = None):
    with open(md_path, "r", encoding="utf-8") as f:
        md_text = f.read()

    # Strip top H1 since we render an institutional cover header
    md_body = re.sub(r"^#\s+.*?\n+", "", md_text, count=1)
    md_body = preprocess_math_for_html(md_body)

    body_html = markdown.markdown(
        md_body,
        extensions=["tables", "fenced_code", "sane_lists"],
    )

    logo_b64 = get_logo_base64()
    page_size = "letter landscape" if landscape else "letter portrait"
    base_dir = asset_base_dir or os.path.dirname(md_path)

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<style>
  @page {{
    size: {page_size};
    margin: 0.65in 0.6in 0.7in 0.6in;
    @bottom-left {{
      content: "BISIG — Empirical Technical Evaluation (Module 2)";
      font-family: Arial, Helvetica, sans-serif;
      font-size: 8pt;
      color: #666;
    }}
    @bottom-right {{
      content: "Page " counter(page) " of " counter(pages);
      font-family: Arial, Helvetica, sans-serif;
      font-size: 8pt;
      color: #666;
    }}
  }}
  @page :first {{
    @bottom-left {{ content: none; }}
    @bottom-right {{ content: none; }}
  }}
  body {{
    font-family: Arial, Helvetica, sans-serif;
    font-size: 9.5pt;
    line-height: 1.45;
    color: #222;
    margin: 0;
  }}
  .cover {{
    text-align: center;
    padding: 1.4in 0.4in 0.5in 0.4in;
    page-break-after: always;
  }}
  .cover img {{
    width: 115px;
    height: auto;
    margin-bottom: 18px;
  }}
  .cover .inst {{
    font-size: 10pt;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    color: #444;
    margin-bottom: 8px;
    font-weight: bold;
  }}
  .cover h1 {{
    font-size: 20pt;
    color: #111;
    margin: 12px 0 10px 0;
    line-height: 1.25;
  }}
  .cover .sub {{
    font-size: 11pt;
    color: #555;
    margin-bottom: 28px;
  }}
  .cover .meta-box {{
    display: inline-block;
    text-align: left;
    border: 1px solid #d0d7de;
    border-radius: 6px;
    padding: 14px 22px;
    background: #f8fafc;
    font-size: 9.5pt;
    line-height: 1.6;
  }}
  h1, h2, h3, h4 {{
    color: #0f172a;
    margin-top: 16px;
    margin-bottom: 6px;
    page-break-after: avoid;
  }}
  h2 {{
    font-size: 12.5pt;
    border-bottom: 1.5px solid #cbd5e1;
    padding-bottom: 3px;
    margin-top: 18px;
  }}
  h3 {{
    font-size: 10.5pt;
    color: #1e293b;
  }}
  p {{
    margin: 6px 0;
  }}
  ul, ol {{
    margin: 5px 0 8px 18px;
    padding: 0;
  }}
  li {{
    margin-bottom: 3px;
  }}
  blockquote {{
    margin: 10px 0;
    padding: 8px 12px;
    background: #f8fafc;
    border-left: 3.5px solid #2563eb;
    color: #334155;
    font-size: 9pt;
  }}
  hr {{
    border: none;
    border-top: 1px solid #e2e8f0;
    margin: 14px 0;
  }}
  code {{
    font-family: "Courier New", Courier, monospace;
    font-size: 8.5pt;
    background: #f1f5f9;
    padding: 1px 3px;
    border-radius: 3px;
  }}
  pre {{
    font-family: "Courier New", Courier, monospace;
    font-size: 8.2pt;
    background: #f1f5f9;
    padding: 8px 10px;
    border-radius: 4px;
    white-space: pre-wrap;
    word-break: break-word;
    page-break-inside: avoid;
  }}
  pre code {{
    background: none;
    padding: 0;
  }}
  .math-block {{
    text-align: center;
    padding: 8px;
    margin: 8px 0;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 4px;
    font-size: 10.5pt;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    margin: 10px 0 14px 0;
    font-size: 8pt;
    table-layout: auto;
  }}
  thead {{
    display: table-header-group;
  }}
  tr {{
    page-break-inside: avoid;
  }}
  th, td {{
    border: 0.75px solid #cbd5e1;
    padding: 4.5px 5.5px;
    text-align: left;
    vertical-align: top;
    word-wrap: break-word;
  }}
  th {{
    background: #1e293b;
    color: #ffffff;
    font-weight: bold;
    font-size: 7.8pt;
  }}
  th code {{
    background: rgba(255, 255, 255, 0.16);
    color: #ffffff;
    padding: 1px 3px;
  }}
  img {{
    max-width: 100%;
    height: auto;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    margin: 6px 0;
  }}
  .cover img {{
    border: none;
    border-radius: 0;
  }}
  tbody tr:nth-child(even) {{
    background: #f8fafc;
  }}
  a {{
    color: #1d4ed8;
    text-decoration: none;
  }}
</style>
</head>
<body>
  <div class="cover">
    {"<img src='" + logo_b64 + "' alt='BISIG Logo'>" if logo_b64 else ""}
    <div class="inst">Polytechnic University of the Philippines — Parañaque City Campus | BSIT 4-2</div>
    <h1>{title}</h1>
    <div class="sub">{subtitle}</div>
    <div class="meta-box">
      <b>Researchers:</b> Bughaw, Karl Benjamin R. (Leader); Azuela, Benz Robinson L.;<br>
      Habitan, Suzanne Hyacinth T.; Solis, Edison A.<br>
      <b>Adviser:</b> Prof. Jefferson A. Costales<br>
      <b>Evaluation Date:</b> December 19, 2026 (Audited Empirical Logs)<br>
      <b>Repository:</b> github.com/Golgrax/BISIG (labs/module-2)
    </div>
  </div>
  {body_html}
</body>
</html>
"""
    weasyprint.HTML(string=html, base_url=base_dir).write_pdf(pdf_path)
    print(f"[PDF] Generated {pdf_path} ({os.path.getsize(pdf_path) / 1024:.1f} KB)")


def style_docx_file(docx_path: str, landscape: bool = False):
    """Post-process Pandoc DOCX to add crisp table borders, header shading, Arial font, and proper page layout."""
    d = docx.Document(docx_path)

    for section in d.sections:
        if landscape:
            section.orientation = docx.enum.section.WD_ORIENT.LANDSCAPE
            section.page_width = Inches(11.0)
            section.page_height = Inches(8.5)
        else:
            section.page_width = Inches(8.5)
            section.page_height = Inches(11.0)
        section.top_margin = Inches(0.65)
        section.bottom_margin = Inches(0.65)
        section.left_margin = Inches(0.6)
        section.right_margin = Inches(0.6)

    # Set default Normal font to Arial 10pt
    normal = d.styles["Normal"]
    normal.font.name = "Arial"
    normal.font.size = Pt(10)

    for p in d.paragraphs:
        for run in p.runs:
            if not run.font.name:
                run.font.name = "Arial"

    # Style every table cleanly with borders & dark header row
    for tbl in d.tables:
        tbl.autofit = True
        tblPr = tbl._tbl.tblPr
        borders = parse_xml(
            f'<w:tblBorders {nsdecls("w")}>'
            '  <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>'
            '  <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>'
            '  <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>'
            '  <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>'
            '  <w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>'
            '  <w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>'
            "</w:tblBorders>"
        )
        tblPr.append(borders)

        for r_idx, row in enumerate(tbl.rows):
            # Repeat header row across pages
            if r_idx == 0:
                trPr = row._tr.get_or_add_trPr()
                trPr.append(OxmlElement("w:tblHeader"))
            for cell in row.cells:
                tcPr = cell._tc.get_or_add_tcPr()
                if r_idx == 0:
                    tcPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="1E293B"/>'))
                elif r_idx % 2 == 0:
                    tcPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="F8FAFC"/>'))
                for p in cell.paragraphs:
                    p.paragraph_format.space_before = Pt(2)
                    p.paragraph_format.space_after = Pt(2)
                    for run in p.runs:
                        run.font.name = "Arial"
                        run.font.size = Pt(8.5)
                        if r_idx == 0:
                            run.font.bold = True
                            run.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)

    d.save(docx_path)
    print(f"[DOCX] Styled {docx_path} ({os.path.getsize(docx_path) / 1024:.1f} KB)")


def compile_md_to_docx(md_path: str, docx_path: str, landscape: bool = False, resource_path: str = None):
    cmd = ["pandoc", "-f", "markdown", "-t", "docx", "-o", docx_path, md_path]
    if resource_path:
        cmd.insert(1, f"--resource-path={resource_path}")
    subprocess.run(cmd, check=True)
    style_docx_file(docx_path, landscape=landscape)


def build_excel_workbook(xlsx_path: str):
    """Build a clean multi-sheet Excel workbook containing all raw Module 2 empirical logs."""
    wb = openpyxl.Workbook()
    # Remove default sheet
    wb.remove(wb.active)

    header_fill = PatternFill("solid", fgColor="1E293B")
    header_font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
    alt_fill = PatternFill("solid", fgColor="F8FAFC")
    bold_font = Font(name="Arial", size=10, bold=True)
    body_font = Font(name="Arial", size=10)
    thin = Side(border_style="thin", color="CBD5E1")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    def style_sheet(ws, header_row=1):
        ws.freeze_panes = f"A{header_row + 1}"
        for r_idx, row in enumerate(ws.iter_rows(min_row=header_row), start=header_row):
            for cell in row:
                cell.border = border
                if r_idx == header_row:
                    cell.fill = header_fill
                    cell.font = header_font
                    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                else:
                    cell.font = body_font
                    if (r_idx - header_row) % 2 == 0:
                        cell.fill = alt_fill
        for col in ws.columns:
            max_len = 0
            col_letter = get_column_letter(col[0].column)
            for cell in col:
                val = str(cell.value or "")
                max_len = max(max_len, min(len(val), 48))
            ws.column_dimensions[col_letter].width = max(11, max_len + 3)

    def add_csv_sheet(sheet_name: str, csv_path: str):
        ws = wb.create_sheet(sheet_name)
        with open(csv_path, "r", encoding="utf-8") as f:
            reader = csv.reader(f)
            for r_idx, row in enumerate(reader):
                parsed = []
                for val in row:
                    if r_idx > 0:
                        if val in ("True", "False"):
                            parsed.append(val == "True")
                        else:
                            try:
                                parsed.append(int(val))
                            except ValueError:
                                try:
                                    parsed.append(float(val))
                                except ValueError:
                                    parsed.append(val)
                    else:
                        parsed.append(val)
                ws.append(parsed)
        style_sheet(ws)
        return ws

    # 1. Summary sheet (Tables 19 & 20 at a glance)
    with open(os.path.join(RESULTS_DIR, "local_microbenchmarks.json"), "r", encoding="utf-8") as f:
        micro_all = json.load(f)
    with open(os.path.join(RESULTS_DIR, "wer_sign_to_text_summary.json"), "r", encoding="utf-8") as f:
        wer_sum = json.load(f)
    with open(os.path.join(RESULTS_DIR, "service_health_and_api_latency.json"), "r", encoding="utf-8") as f:
        svc_sum = json.load(f)

    ws_sum = wb.create_sheet("Summary_Tables_19_20")
    ws_sum.append(["Section / Metric", "Trial Scope", "Measured Value", "Target", "Status / Notes"])
    m = micro_all["microbenchmarks"]
    summary_rows = [
        ["Table 16: FSL Corpus", "Frontend/src/data/fsl_dictionary.json", f"{micro_all['corpus_audit']['total_fsl_entries']} entries (11 categories)", "Unified FSL corpus", "Pass (9,737 verified)"],
        ["Table 19: FSL JSON Load", "10 runs, 9,814 entries", f"{m['fsl_json_load']['mean_ms']} ms mean (med {m['fsl_json_load']['median_ms']} ms)", "< 750 ms", "Pass"],
        ["Table 19: Token Lookup", "10,000 normalized queries", f"{m['normalized_token_lookup_10k']['per_query_ms']} ms/query ({m['normalized_token_lookup_10k']['total_ms']} ms total)", "< 750 ms", "Pass"],
        ["Table 19: Linear Interp (REST N=15)", "100 runs, 553 landmarks", f"{m['linear_interpolation_rest_15']['mean_ms']} ms mean (p95 {m['linear_interpolation_rest_15']['p95_ms']} ms)", "< 33.3 ms / < 750 ms", "Pass"],
        ["Table 19: Linear Interp (WS N=20)", "100 runs, 553 landmarks", f"{m['linear_interpolation_ws_20']['mean_ms']} ms mean (p95 {m['linear_interpolation_ws_20']['p95_ms']} ms)", "< 33.3 ms / < 750 ms", "Pass"],
        ["Table 19: Bilateral Wrist Gate (>0.04)", "2,000 checks (120f window)", f"{m['wrist_spread_motion_gate_2k']['per_check_ms']} ms/check (100% idle/active acc)", "< 750 ms", "Pass"],
        ["Live Text-to-Sign (format=video)", "20 queries x 3 warm runs", f"{svc_sum['text_to_sign_video_warm_direct']['mean_ms']} ms direct | {svc_sum['text_to_sign_video_warm_gateway']['mean_ms']} ms Gateway", "< 750 ms", "Pass (20/20)"],
        ["Live Text-to-Sign (WS /ws/translate)", "10 words (20f interp)", f"{svc_sum['websocket_translate_streaming']['mean_ms']} ms mean (p95 {svc_sum['websocket_translate_streaming']['p95_ms']} ms)", "< 750 ms", "Pass (10/10)"],
        ["Live Text-to-Sign (full_skeleton)", "20 queries x 3 warm runs", f"{svc_sum['text_to_sign_full_skeleton_warm_direct']['median_ms']} ms median ({svc_sum['text_to_sign_full_skeleton_warm_direct']['mean_ms']} ms mean)", "< 750 ms", "Pass single-word & median"],
        ["Live Auth/SQLite WAL Concurrency", "20 parallel Gateway reads", f"{svc_sum['services_and_auth']['concurrent_20_gateway_sqlite_reads']['mean_ms']} ms mean (0 errors)", "< 750 ms, 0 locks", "Pass"],
        ["Table 20: Holdout FSL WER (Qwen2.5-VL-7B)", f"{wer_sum['fsl_holdout']['clips_evaluated']} clips, N={wer_sum['fsl_holdout']['reference_words_N']}", f"WER {wer_sum['fsl_holdout']['strict_wer_pct']}% (S={wer_sum['fsl_holdout']['S']}, D={wer_sum['fsl_holdout']['D']}, I={wer_sum['fsl_holdout']['I']}) | RTT {wer_sum['fsl_holdout']['e2e_vision_rtt']['mean_ms']} ms", "WER < 15%, < 750 ms", "Fail H1 (zero-shot domain gap)"],
        ["Table 20: Holdout ASL WER (Anti-OCR Crop)", f"{wer_sum['asl_holdout']['clips_evaluated']} clips, N={wer_sum['asl_holdout']['reference_words_N']}", f"WER {wer_sum['asl_holdout']['strict_wer_pct']}% (S={wer_sum['asl_holdout']['S']}, D={wer_sum['asl_holdout']['D']}, I={wer_sum['asl_holdout']['I']}) | RTT {wer_sum['asl_holdout']['e2e_vision_rtt']['mean_ms']} ms", "WER < 15%, < 750 ms", "Fail H1 (zero-shot domain gap)"],
        ["Table 20: Combined Holdout WER", f"{wer_sum['combined_holdout']['clips_evaluated']} clips, N={wer_sum['combined_holdout']['reference_words_N']}", f"WER {wer_sum['combined_holdout']['strict_wer_pct']}% | RTT {wer_sum['combined_holdout']['e2e_vision_rtt']['mean_ms']} ms (WS {wer_sum['combined_holdout']['ws_local_ingest_29frames']['mean_ms']} ms)", "WER < 15%, < 750 ms", "99% latency is remote GPU decode"],
        ["Mobile Ablation (4f, 224x168, 16 tok)", "3 live GPU trials", "653.2 ms mean E2E RTT | 11.6 KB payload (-80.2%)", "< 750 ms", "Pass (< 750 ms target)"],
    ]
    for r in summary_rows:
        ws_sum.append(r)
    style_sheet(ws_sum)

    # 2. Raw CSV sheets
    ws_wer = add_csv_sheet("WER_SignToText_Trials", os.path.join(RESULTS_DIR, "wer_sign_to_text_trials.csv"))
    last_row = ws_wer.max_row
    tot_row = last_row + 1
    ws_wer.cell(tot_row, 1, "TOTAL / COMBINED").font = bold_font
    ws_wer.cell(tot_row, 7, f"=SUM(G2:G{last_row})").font = bold_font
    ws_wer.cell(tot_row, 8, f"=SUM(H2:H{last_row})").font = bold_font
    ws_wer.cell(tot_row, 9, f"=SUM(I2:I{last_row})").font = bold_font
    ws_wer.cell(tot_row, 10, f"=SUM(J2:J{last_row})").font = bold_font
    ws_wer.cell(tot_row, 11, f"=ROUND((H{tot_row}+I{tot_row}+J{tot_row})/G{tot_row}*100,2)").font = bold_font
    ws_wer.cell(tot_row, 14, f"=ROUND(AVERAGE(N2:N{last_row}),2)").font = bold_font
    ws_wer.cell(tot_row, 15, f"=ROUND(AVERAGE(O2:O{last_row}),2)").font = bold_font

    add_csv_sheet("TextToSign_REST_Latency", os.path.join(RESULTS_DIR, "text_to_sign_latency.csv"))
    add_csv_sheet("TextToSign_WS_Latency", os.path.join(RESULTS_DIR, "websocket_translate_latency.csv"))
    add_csv_sheet("Mobile_Ablation_Profiles", os.path.join(RESULTS_DIR, "ablation_lightweight_profiles.csv"))

    # 3. Corpus distribution sheet (Table 16)
    ws_corp = wb.create_sheet("FSL_Corpus_Table_16")
    ws_corp.append(["Category", "Indexed Entries", "Share (%)"])
    for item in micro_all["corpus_audit"]["category_distribution"]:
        ws_corp.append([item["category"], item["entries"], item["share_pct"]])
    ws_corp.append(["Total Corpus", micro_all["corpus_audit"]["total_fsl_entries"], 100.0])
    style_sheet(ws_corp)

    wb.save(xlsx_path)
    print(f"[XLSX] Generated {xlsx_path} ({os.path.getsize(xlsx_path) / 1024:.1f} KB)")


def main():
    # Landscape for the main report so 11-column Table 20 & 10-column Ablation Table look crisp and unclipped!
    compile_md_to_pdf(
        os.path.join(MODULE2_DIR, "BISIG_Technical_Evaluation_Report.md"),
        os.path.join(MODULE2_DIR, "BISIG_Technical_Evaluation_Report.pdf"),
        title="BISIG Technical Evaluation Report",
        subtitle="Empirical Word Error Rate (WER), System Latency & Mobile Optimization Benchmarks (Chapter 4 — Tables 16–20)",
        landscape=True,
    )
    compile_md_to_docx(
        os.path.join(MODULE2_DIR, "BISIG_Technical_Evaluation_Report.md"),
        os.path.join(MODULE2_DIR, "BISIG_Technical_Evaluation_Report.docx"),
        landscape=True,
    )

    compile_md_to_pdf(
        os.path.join(MODULE2_DIR, "README.md"),
        os.path.join(MODULE2_DIR, "README.pdf"),
        title="BISIG Lab Module 2 — Evaluation Package Guide",
        subtitle="Index of Raw Empirical Logs, Benchmark Scripts, and Reproduction Steps",
        landscape=False,
    )
    compile_md_to_docx(
        os.path.join(MODULE2_DIR, "README.md"),
        os.path.join(MODULE2_DIR, "README.docx"),
        landscape=False,
    )

    build_excel_workbook(os.path.join(RESULTS_DIR, "BISIG_Module2_Raw_Data_Logs.xlsx"))

    # Also export Module 1 QA & Test Documentation MDs into module-2/module1_docs/ (leaving labs/module-1/ untouched)
    mod1_dir = os.path.join(ROOT_DIR, "labs/module-1")
    mod1_out = os.path.join(MODULE2_DIR, "module1_docs")
    os.makedirs(mod1_out, exist_ok=True)
    for fname, title, subtitle in [
        ("Part1_Testing_Tools.md", "BISIG Module 1 — Testing Tools & Setup", "Postman/Newman, PyTest, Static Code Scanner & Verification Assets"),
        ("Part2_Test_Documentation.md", "BISIG Module 1 — Test Plan, Test Cases & Summary Report", "IEEE 829 Functional Verification Matrix (TC_001–TC_015)"),
    ]:
        src = os.path.join(mod1_dir, fname)
        if os.path.exists(src):
            stem = os.path.splitext(fname)[0]
            compile_md_to_pdf(src, os.path.join(mod1_out, f"{stem}.pdf"), title=title, subtitle=subtitle, landscape=False, asset_base_dir=mod1_dir)
            compile_md_to_docx(src, os.path.join(mod1_out, f"{stem}.docx"), landscape=False, resource_path=mod1_dir)


if __name__ == "__main__":
    main()
