"""
Generates the fictional sample documents in public/samples/ and their ground truth.

Every document is rendered from the same Python dict that becomes its
ground-truth JSON, so the label can never drift from what is printed.
Messy variants are made from the clean render with Pillow: perspective skew,
uneven lighting, blur, JPEG artefacts, stamps, handwriting-style fields.

    python scripts/make_samples.py [fonts_dir]

Needs PyMuPDF and Pillow. fonts_dir defaults to C:/Windows/Fonts; it must
contain Inkfree.ttf (handwriting) — any handwriting-style TTF renamed to that works.
All companies, people, addresses, tax ids and plates are invented.
"""
import io
import json
import math
import random
import sys
from pathlib import Path

import pymupdf
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "samples"
FONTS = Path(sys.argv[1] if len(sys.argv) > 1 else "C:/Windows/Fonts")
ARCHIVE = pymupdf.Archive(str(FONTS))
A4 = (595, 842)
random.seed(7)

ID_MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"]
EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

# --- Fictional parties ------------------------------------------------------
KALIMAYA = {"name": "PT Kalimaya Teknik Presisi", "address": "Jl. Industri Selatan Blok C-7, Cikarang, Bekasi 17530", "tax_id": "01.234.567.8-431.000"}
ARUNIKA = {"name": "CV Arunika Kemasan", "address": "Jl. Raya Narogong Km 9 No. 21, Bantar Gebang, Bekasi 17151", "tax_id": "02.468.135.7-432.000"}
LARKSPUR = {"name": "Larkspur Industrial Supply Pte. Ltd.", "address": "18 Tuas Loop #04-11, Singapore 638912", "tax_id": "201912345K"}
BENGAWAN = {"name": "PT Bengawan Mur Baut", "address": "Jl. Kawasan Industri Candi Blok 5A No. 3, Semarang 50184", "tax_id": "03.579.246.8-511.000"}
SELARAS = {"name": "PT Selaras Hidrolik Mandiri", "address": "Ruko Galaxy Blok B No. 12, Jl. Pahlawan, Sidoarjo 61213", "tax_id": "04.111.222.3-643.000"}
TIRTA = {"name": "Koperasi Karyawan Tirtamas", "address": "Jl. Mawar Merah No. 4, Karawang 41361", "tax_id": None}
OAKRIDGE = {"name": "Oakridge Bearing Co.", "address": "Unit 7, 220 Harbour Road, Penang 11600, Malaysia", "tax_id": None}


def line(desc, qty, unit, price=None):
    amount = None if price is None else round(qty * price, 2)
    return {"description": desc, "quantity": qty, "unit": unit, "unit_price": price, "amount": amount}


def totals(items, tax_rate, decimals):
    sub = round(sum(i["amount"] for i in items), decimals)
    tax = round(sub * tax_rate, decimals)
    return sub, tax, round(sub + tax, decimals)


def num(v, style, decimals):
    """1234567.5 -> '1,234,567.50' (en) or '1.234.567,50' (id)."""
    if v is None:
        return ""
    s = f"{v:,.{decimals}f}"
    if style == "id":
        s = s.replace(",", "_").replace(".", ",").replace("_", ".")
    return s


def qty_str(q, style):
    return num(q, style, 0) if float(q).is_integer() else num(q, style, 2)


def date_str(iso, fmt):
    y, m, d = (int(p) for p in iso.split("-"))
    if fmt == "id_long":
        return f"{d} {ID_MONTHS[m - 1]} {y}"
    if fmt == "en_long":
        return f"{EN_MONTHS[m - 1]} {d}, {y}"
    if fmt == "dmy_slash":
        return f"{d:02d}/{m:02d}/{y}"
    if fmt == "dmy_dot":
        return f"{d:02d}.{m:02d}.{y}"
    if fmt == "d_mon_y":
        return f"{d:02d}-{EN_MONTHS[m - 1][:3]}-{y}"
    raise ValueError(fmt)


# --- HTML rendering ---------------------------------------------------------
CSS = """
@font-face { font-family: hand; src: url(Inkfree.ttf); }
@font-face { font-family: mono; src: url(consola.ttf); }
body { font-family: sans-serif; font-size: 9.5pt; color: #111; }
h1 { font-size: 20pt; margin: 0 0 2px 0; letter-spacing: 1px; }
.co { font-size: 13pt; font-weight: bold; }
.muted { color: #555; font-size: 8.5pt; }
table { border-collapse: collapse; width: 97%; }
th { background: #e8e8e8; border: 1px solid #555; padding: 4px; font-size: 8.5pt; text-align: left; }
td { border: 1px solid #777; padding: 4px; vertical-align: top; }
td.r, th.r { text-align: right; }
table.meta td { border: none; padding: 1px 4px; }
table.tot td { border: none; padding: 2px 4px; }
.hand { font-family: hand; font-size: 14pt; color: #1b3d94; }
.box { border: 1px solid #777; padding: 6px; }
"""


def esc(s):
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def party_html(label, p):
    tax = f"<br/><span class='muted'>{esc(p['tax_tag'])}: {esc(p['tax_id'])}</span>" if p.get("tax_id") else ""
    return f"<b>{esc(label)}</b><br/>{esc(p['name'])}<br/><span class='muted'>{esc(p['address'])}</span>{tax}"


def header_html(title, issuer):
    tax = f"<br/><span class='muted'>{issuer['tax_tag']}: {esc(issuer['tax_id'])}</span>" if issuer.get("tax_id") else ""
    return (f"<h1 style='text-align:right'>{title}</h1><p><span class='co'>{esc(issuer['name'])}</span><br/>"
            f"<span class='muted'>{esc(issuer['address'])}</span>{tax}</p>")


def render_pdf(pages_html, path=None, size=A4):
    doc = pymupdf.open()
    for html in pages_html:
        page = doc.new_page(width=size[0], height=size[1])
        _, scale = page.insert_htmlbox(pymupdf.Rect(36, 36, size[0] - 36, size[1] - 30), html, css=CSS, archive=ARCHIVE)
        if scale < 1:
            raise RuntimeError(f"content did not fit on the page (scale {scale:.2f})")
    data = doc.tobytes(garbage=3, deflate=True)
    if path:
        path.write_bytes(data)
    return data


def raster(pdf_bytes, dpi=150, page=0):
    doc = pymupdf.open("pdf", pdf_bytes)
    pix = doc[page].get_pixmap(dpi=dpi)
    return Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")


def crop_blank(img, pad=40):
    """Trim the empty bottom part of an A4 page so the image is mostly document."""
    gray = ImageOps.invert(img.convert("L")).point(lambda v: 255 if v > 25 else 0)
    box = gray.getbbox()
    if not box:
        return img
    return img.crop((0, 0, img.width, min(img.height, box[3] + pad)))


# --- "Messy" effects --------------------------------------------------------
def stamp(img, text, xy, color=(200, 30, 40), angle=-14, size=46):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    font = ImageFont.truetype(str(FONTS / "arialbd.ttf"), size)
    w = d.textlength(text, font=font)
    x, y = xy
    d.rounded_rectangle((x - 14, y - 10, x + w + 14, y + size + 14), radius=12, outline=color + (170,), width=5)
    d.text((x, y), text, font=font, fill=color + (150,))
    layer = layer.rotate(angle, center=(x + w / 2, y + size / 2), resample=Image.BICUBIC)
    return Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")


def photo(img, angle=5.0, persp=0.04, blur=0.8, quality=62, bg=(96, 84, 70), shadow=True, max_w=1400):
    """Simulates a phone photo of a printed page on a desk."""
    w, h = img.size
    pad = int(w * 0.12)
    canvas = Image.new("RGB", (w + 2 * pad, h + 2 * pad), bg)
    # desk texture
    px = canvas.load()
    for _ in range(6000):
        x, y = random.randrange(canvas.width), random.randrange(canvas.height)
        c = tuple(max(0, min(255, v + random.randint(-18, 18))) for v in bg)
        px[x, y] = c
    canvas = canvas.filter(ImageFilter.GaussianBlur(2))
    canvas.paste(img, (pad, pad))
    canvas = canvas.rotate(angle, resample=Image.BICUBIC, fillcolor=bg, expand=False)
    # perspective: top edge narrower than the bottom (camera tilted)
    W, H = canvas.size
    dx = W * persp
    coeffs = find_coeffs([(dx, 0), (W - dx * 0.4, dx * 0.3), (W, H), (0, H - dx * 0.2)], [(0, 0), (W, 0), (W, H), (0, H)])
    canvas = canvas.transform((W, H), Image.PERSPECTIVE, coeffs, Image.BICUBIC, fillcolor=bg)
    if shadow:  # uneven lighting: darker towards one corner
        grad = Image.new("L", (W, H))
        g = grad.load()
        for y in range(0, H, 4):
            for x in range(0, W, 4):
                v = int(255 - 95 * (x / W) * (y / H) - 25 * (1 - y / H))
                for yy in range(y, min(y + 4, H)):
                    for xx in range(x, min(x + 4, W)):
                        g[xx, yy] = v
        canvas = Image.composite(canvas, Image.new("RGB", (W, H), (0, 0, 0)), grad)
        canvas = Image.blend(canvas, Image.new("RGB", (W, H), (255, 236, 200)), 0.06)  # warm indoor light
    if blur:
        canvas = canvas.filter(ImageFilter.GaussianBlur(blur))
    if canvas.width > max_w:
        canvas = canvas.resize((max_w, int(canvas.height * max_w / canvas.width)), Image.LANCZOS)
    return jpeg(canvas, quality)


def find_coeffs(pa, pb):
    """Perspective coefficients mapping output points pb to input points pa (PIL convention)."""
    import numpy as np  # noqa: PLC0415 — only needed here

    m = []
    for (x, y), (u, v) in zip(pa, pb):
        m.append([u, v, 1, 0, 0, 0, -x * u, -x * v])
        m.append([0, 0, 0, u, v, 1, -y * u, -y * v])
    a = np.array(m, dtype=float)
    b = np.array(pa, dtype=float).reshape(8)
    return np.linalg.solve(a, b).tolist()


def jpeg(img, quality):
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality)
    return Image.open(io.BytesIO(buf.getvalue())).convert("RGB")


# --- Document templates -----------------------------------------------------
def invoice_html(d, s, page_items=None, show_header=True, show_totals=True, page_label=""):
    lang = d["lang"]
    L = {
        "en": dict(title="INVOICE", no="Invoice No.", date="Invoice Date", due="Due Date", po="PO No.", bill="Bill To", desc="Description", qty="Qty", unit="Unit", price="Unit Price", amt="Amount", sub="Subtotal", tax=d.get("tax_label", "Tax"), total="TOTAL", cur="Currency", bank="Payment: bank transfer within terms stated above."),
        "id": dict(title="FAKTUR", no="No. Faktur", date="Tanggal", due="Jatuh Tempo", po="No. PO", bill="Kepada", desc="Uraian", qty="Jml", unit="Sat", price="Harga Satuan", amt="Jumlah", sub="Subtotal", tax=d.get("tax_label", "PPN 11%"), total="TOTAL", cur="Mata Uang", bank="Pembayaran melalui transfer bank sesuai jatuh tempo."),
    }[lang]
    t = d["truth"]
    st, dec = d["num_style"], d["decimals"]
    items = t["line_items"] if page_items is None else page_items
    issuer = dict(t["issuer"], tax_tag=d.get("tax_tag", "NPWP" if lang == "id" else "Tax ID"))
    recip = dict(t["recipient"], tax_tag=d.get("tax_tag", "NPWP" if lang == "id" else "Tax ID"))
    h = ""
    if show_header:
        hand = lambda key, text: f"<span class='hand'>{esc(text)}</span>" if key in d.get("handwritten", []) else esc(text)  # noqa: E731
        h += header_html(L['title'], issuer) + f"""
        <table class='meta'><tr><td style='width:55%' class='box'>{party_html(L['bill'], recip)}</td><td>
        <table class='meta'>
        <tr><td>{L['no']}</td><td><b>{esc(t['doc_number'])}</b></td></tr>
        <tr><td>{L['date']}</td><td>{hand('doc_date', date_str(t['doc_date'], d['date_fmt']))}</td></tr>
        {f"<tr><td>{L['due']}</td><td>{date_str(t['due_date'], d['date_fmt'])}</td></tr>" if t.get('due_date') else ''}
        {f"<tr><td>{L['po']}</td><td>{esc(t['po_number'])}</td></tr>" if t.get('po_number') else ''}
        <tr><td>{L['cur']}</td><td>{t['currency']}</td></tr>
        </table></td></tr></table><br/>"""
    rows = "".join(
        f"<tr><td class='r'>{d['line_no'][id(i)]}</td><td>{esc(i['description'])}</td><td class='r'>{qty_str(i['quantity'], st)}</td><td>{esc(i['unit'])}</td>"
        f"<td class='r'>{num(i['unit_price'], st, dec)}</td><td class='r'>{num(i['amount'], st, dec)}</td></tr>"
        for i in items
    )
    h += f"""<table><tr><th class='r' style='width:5%'>#</th><th>{L['desc']}</th><th class='r' style='width:8%'>{L['qty']}</th><th style='width:8%'>{L['unit']}</th>
    <th class='r' style='width:16%'>{L['price']}</th><th class='r' style='width:17%'>{L['amt']}</th></tr>{rows}</table>"""
    if show_totals:
        printed = d.get("printed", {})
        sub = printed.get("subtotal", t["subtotal"])
        sym = d.get("symbol", "")
        h += f"""<br/><table class='tot'><tr><td style='width:62%'><span class='muted'>{L['bank']}</span></td><td>
        <table class='tot'><tr><td>{L['sub']}</td><td class='r'>{sym}{num(sub, st, dec)}</td></tr>
        <tr><td>{L['tax']}</td><td class='r'>{sym}{num(t['tax_amount'], st, dec)}</td></tr>
        <tr><td><b>{L['total']}</b></td><td class='r'><b>{sym}{num(t['total'], st, dec)}</b></td></tr></table></td></tr></table>"""
    if page_label:
        h += f"<p class='muted' style='text-align:right'>{page_label}</p>"
    return h


def delivery_html(d, s):
    lang = d["lang"]
    t = d["truth"]
    L = {
        "en": dict(title="DELIVERY NOTE", no="DN No.", date="Date", po="Customer PO", to="Deliver To", desc="Description", qty="Qty", unit="Unit", veh="Vehicle", drv="Driver", recv="Received by", sent="Issued by", rem="Goods received in good condition unless noted."),
        "id": dict(title="SURAT JALAN", no="No. SJ", date="Tanggal", po="No. PO", to="Dikirim ke", desc="Nama Barang", qty="Jumlah", unit="Satuan", veh="No. Kendaraan", drv="Pengemudi", recv="Diterima oleh", sent="Hormat kami", rem="Barang telah diterima dalam keadaan baik dan cukup."),
    }[lang]
    hw = set(d.get("handwritten", []))
    hand = lambda key, text: f"<span class='hand'>{esc(text)}</span>" if key in hw else esc(text)  # noqa: E731
    st = d["num_style"]
    issuer = dict(t["issuer"], tax_tag="NPWP")
    recip = dict(t["recipient"], tax_tag="NPWP")
    dl = t["delivery"]
    corrections = d.get("corrections", {})  # line index -> quantity printed before the handwritten correction

    def qty_cell(idx, i):
        if idx in corrections:
            return (f"<span style='text-decoration: line-through'>{qty_str(corrections[idx], st)}</span> "
                    f"<span class='hand'>{qty_str(i['quantity'], st)}</span>")
        return hand('quantity', qty_str(i['quantity'], st))
    rows = "".join(
        f"<tr><td class='r'>{n}</td><td>{esc(i['description'])}</td><td class='r'>{qty_cell(n - 1, i)}</td><td>{esc(i['unit'])}</td></tr>"
        for n, i in enumerate(t["line_items"], 1)
    )
    return header_html(L['title'], issuer) + f"""
    <table class='meta'><tr><td style='width:55%' class='box'>{party_html(L['to'], recip)}</td><td><table class='meta'>
    <tr><td>{L['no']}</td><td><b>{esc(t['doc_number'])}</b></td></tr>
    <tr><td>{L['date']}</td><td>{hand('doc_date', date_str(t['doc_date'], d['date_fmt']))}</td></tr>
    <tr><td>{L['po']}</td><td>{esc(t['po_number'])}</td></tr>
    <tr><td>{L['veh']}</td><td>{hand('vehicle_plate', dl['vehicle_plate'])}</td></tr>
    <tr><td>{L['drv']}</td><td>{hand('driver_name', dl['driver_name'])}</td></tr>
    </table></td></tr></table><br/>
    <table><tr><th class='r' style='width:6%'>No</th><th>{L['desc']}</th><th class='r' style='width:20%'>{L['qty']}</th><th style='width:12%'>{L['unit']}</th></tr>{rows}</table>
    <p class='muted'>{L['rem']}</p><br/>
    <table class='meta'><tr><td style='width:50%;text-align:center'>{L['recv']}<br/><br/>{hand('received_by', dl['received_by'] or '')}<br/>_____________________</td>
    <td style='text-align:center'>{L['sent']}<br/><br/><br/>_____________________</td></tr></table>"""


def po_html(d, s):
    lang = d["lang"]
    t = d["truth"]
    L = {
        "en": dict(title="PURCHASE ORDER", no="PO No.", date="PO Date", vendor="Vendor", ship="Ship To", desc="Description", qty="Qty", unit="Unit", price="Unit Price", amt="Amount", sub="Subtotal", tax=d.get("tax_label", "Tax"), total="TOTAL", cur="Currency", terms="Terms: Net 30. Please quote the PO number on all invoices and delivery notes.", appr="Approved by"),
        "id": dict(title="PESANAN PEMBELIAN", no="No. PO", date="Tanggal PO", vendor="Kepada Pemasok", ship="Kirim ke", desc="Uraian Barang", qty="Jml", unit="Sat", price="Harga Satuan", amt="Jumlah", sub="Subtotal", tax=d.get("tax_label", "PPN 11%"), total="TOTAL", cur="Mata Uang", terms="Syarat: pembayaran 30 hari. Cantumkan No. PO pada faktur dan surat jalan.", appr="Disetujui oleh"),
    }[lang]
    hw = set(d.get("handwritten", []))
    hand = lambda key, text: f"<span class='hand'>{esc(text)}</span>" if key in hw else esc(text)  # noqa: E731
    st, dec = d["num_style"], d["decimals"]
    issuer = dict(t["issuer"], tax_tag="NPWP" if lang == "id" else "Tax ID")
    recip = dict(t["recipient"], tax_tag="NPWP" if lang == "id" else "Tax ID")
    rows = "".join(
        f"<tr><td class='r'>{n}</td><td>{esc(i['description'])}</td><td class='r'>{hand('quantity', qty_str(i['quantity'], st))}</td><td>{esc(i['unit'])}</td>"
        f"<td class='r'>{num(i['unit_price'], st, dec)}</td><td class='r'>{num(i['amount'], st, dec)}</td></tr>"
        for n, i in enumerate(t["line_items"], 1)
    )
    return header_html(L['title'], issuer) + f"""
    <table class='meta'><tr><td style='width:55%' class='box'>{party_html(L['vendor'], recip)}</td><td><table class='meta'>
    <tr><td>{L['no']}</td><td><b>{esc(t['doc_number'])}</b></td></tr>
    <tr><td>{L['date']}</td><td>{hand('doc_date', date_str(t['doc_date'], d['date_fmt']))}</td></tr>
    <tr><td>{L['cur']}</td><td>{t['currency']}</td></tr>
    <tr><td>{L['ship']}</td><td><span class='muted'>{esc(issuer['address'])}</span></td></tr>
    </table></td></tr></table><br/>
    <table><tr><th class='r' style='width:5%'>#</th><th>{L['desc']}</th><th class='r' style='width:8%'>{L['qty']}</th><th style='width:8%'>{L['unit']}</th>
    <th class='r' style='width:16%'>{L['price']}</th><th class='r' style='width:17%'>{L['amt']}</th></tr>{rows}</table><br/>
    <table class='tot'><tr><td style='width:62%'><span class='muted'>{L['terms']}</span></td><td><table class='tot'>
    <tr><td>{L['sub']}</td><td class='r'>{num(t['subtotal'], st, dec)}</td></tr>
    <tr><td>{L['tax']}</td><td class='r'>{num(t['tax_amount'], st, dec)}</td></tr>
    <tr><td><b>{L['total']}</b></td><td class='r'><b>{num(t['total'], st, dec)}</b></td></tr></table></td></tr></table><br/>
    <p>{L['appr']}: {hand('approval', d.get('approval', ''))}</p>"""


def receipt_html(d, s):
    t = d["truth"]
    st = d["num_style"]
    rows = "".join(
        f"<tr><td colspan='3'>{esc(i['description'])}</td></tr><tr><td>{qty_str(i['quantity'], st)} {esc(i['unit'])} x</td><td class='r'>{num(i['unit_price'], st, 0)}</td><td class='r'>{num(i['amount'], st, 0)}</td></tr>"
        for i in t["line_items"]
    )
    return f"""<div style='font-family:mono;font-size:8.5pt'><p style='text-align:center'><b>{esc(t['issuer']['name'])}</b><br/>{esc(t['issuer']['address'])}</p>
    <p>NOTA / INVOICE<br/>No   : {esc(t['doc_number'])}<br/>Tgl  : {date_str(t['doc_date'], d['date_fmt'])}<br/>Kpd  : {esc(t['recipient']['name'])}</p>
    <p>--------------------------------</p><table class='tot' style='font-family:mono;font-size:8.5pt'>{rows}</table><p>--------------------------------</p>
    <table class='tot' style='font-family:mono;font-size:8.5pt'><tr><td>DPP</td><td class='r'>{num(t['subtotal'], st, 0)}</td></tr>
    <tr><td>PPN 11%</td><td class='r'>{num(t['tax_amount'], st, 0)}</td></tr><tr><td><b>TOTAL Rp</b></td><td class='r'><b>{num(t['total'], st, 0)}</b></td></tr></table>
    <p style='text-align:center'>Terima kasih</p></div>"""


# --- The dataset ------------------------------------------------------------
def make_truth(doc_type, number, date, issuer, recipient, items, currency, tax_rate, decimals, due=None, po=None, delivery=None):
    priced = items and items[0]["unit_price"] is not None
    sub = tax = tot = None
    if priced:
        sub, tax, tot = totals(items, tax_rate, decimals)
    return {
        "doc_type": doc_type,
        "doc_number": number,
        "doc_date": date,
        "due_date": due,
        "po_number": po,
        "currency": currency,
        "issuer": dict(issuer),
        "recipient": dict(recipient),
        "line_items": items,
        "subtotal": sub,
        "tax_amount": tax,
        "total": tot,
        "delivery": delivery,
    }


DOCS = []


def add(doc_id, kind, fmt, truth, notes, **opts):
    DOCS.append(dict(id=doc_id, kind=kind, fmt=fmt, truth=truth, notes=notes, **opts))


add("inv-01-clean-en", "invoice", "pdf",
    make_truth("invoice", "LIS-INV-26-0418", "2026-11-04", LARKSPUR, KALIMAYA, [
        line("Deep groove ball bearing 6204-2RS", 200, "pcs", 3.85),
        line("Hex socket cap screw M8 x 30, grade 12.9", 1500, "pcs", 0.21),
        line("Linear guide rail 20 mm, 1000 mm length", 6, "pcs", 74.5),
        line("Freight & handling", 1, "lot", 120.0),
    ], "USD", 0.0, 2, due="2026-12-04", po="PO/KTP/2610/0087"),
    "Clean, text-based PDF. Export invoice, 0% tax.", lang="en", num_style="en", decimals=2, date_fmt="en_long", tax_label="GST 0% (export)", symbol="$ ")

add("inv-02-faktur-id", "invoice", "png",
    make_truth("invoice", "AK/FKT/2611/0153", "2026-11-12", ARUNIKA, KALIMAYA, [
        line("Kardus double wall 60x40x40 cm", 800, "pcs", 9750),
        line("Pallet kayu 120x100 cm (heat treated)", 40, "pcs", 185000),
        line("Stretch film 50 cm x 300 m", 24, "roll", 98500),
    ], "IDR", 0.11, 0, due="2026-12-12", po="PO/KTP/2611/0102"),
    "Indonesian invoice, rendered to PNG. Indonesian number format (1.234.567) and month names.", lang="id", num_style="id", decimals=0, date_fmt="id_long", symbol="Rp ")

add("inv-03-photo-skewed", "invoice", "jpg",
    make_truth("invoice", "BMB-2611-0732", "2026-11-18", BENGAWAN, KALIMAYA, [
        line("Hex bolt M12 x 50 galvanized", 600, "pcs", 2350),
        line("Hex nut M12 galvanized", 600, "pcs", 650),
        line("Flat washer M12", 1200, "pcs", 180),
        line("Spring washer M12", 600, "pcs", 240),
    ], "IDR", 0.11, 0, due="2026-12-18", po="PO/KTP/2611/0111"),
    "Phone photo: 6° rotation, perspective, uneven light, blur, JPEG q60, a red 'PAID' stamp. Dates as DD/MM/YYYY.",
    lang="en", num_style="en", decimals=0, date_fmt="dmy_slash", tax_label="VAT 11%", symbol="Rp ", photo=dict(angle=6, persp=0.05), stamp=("PAID", (0.55, 0.62)))

two_page_items = [
    line("Hydraulic hose 1/2\" SAE 100R2, per metre", 50, "m", 4.2),
    line("Hose fitting JIC 1/2\" female swivel", 40, "pcs", 3.1),
    line("O-ring kit NBR, 382 pcs assortment", 2, "box", 38.0),
    line("Pressure gauge 0-250 bar, glycerin filled", 6, "pcs", 18.75),
    line("Ball valve 1/2\" BSP, 350 bar", 8, "pcs", 22.4),
    line("Quick coupler ISO-A 1/2\"", 12, "pcs", 9.6),
    line("Hydraulic oil ISO VG 46, 20 L pail", 10, "pail", 64.0),
    line("Return filter element 10 micron", 12, "pcs", 14.3),
    line("Suction strainer 1\" BSP", 4, "pcs", 11.9),
    line("Solenoid valve 4/3 CETOP 3, 24 VDC", 3, "pcs", 96.0),
    line("Gear pump 8 cc/rev", 2, "pcs", 145.0),
    line("Flow control valve 1/2\"", 4, "pcs", 27.5),
    line("Check valve inline 1/2\" BSP", 6, "pcs", 12.8),
    line("Pipe clamp twin 15 mm", 40, "pcs", 1.45),
    line("Thread sealant 50 ml", 6, "pcs", 7.9),
    line("Service labour, on-site commissioning", 6, "hr", 45.0),
]
add("inv-04-two-page", "invoice", "pdf",
    make_truth("invoice", "SHM-INV-0915", "2026-11-21", SELARAS, KALIMAYA, two_page_items, "USD", 0.11, 2, due="2026-12-21", po="PO/KTP/2611/0119"),
    "Two-page PDF: 16 line items, items 13–16 and the totals are on page 2.", lang="en", num_style="en", decimals=2, date_fmt="d_mon_y", tax_label="VAT 11%", symbol="USD ", split=12)

math_items = [
    line("Plastic crate 60x40x30, blue", 120, "pcs", 64500),
    line("Label sticker roll 100x150 mm", 30, "roll", 42000),
    line("Strapping band PP 15 mm", 10, "roll", 175000),
]
math_truth = make_truth("invoice", "AK/FKT/2611/0171", "2026-11-25", ARUNIKA, KALIMAYA, math_items, "IDR", 0.11, 0, due="2026-12-25", po="PO/KTP/2611/0125")
# The printed document has an arithmetic error: the subtotal is 100,000 too high,
# and tax and total were computed from the wrong subtotal. Ground truth = what is printed.
math_truth["subtotal"] = math_truth["subtotal"] + 100_000
math_truth["tax_amount"] = round(math_truth["subtotal"] * 0.11)
math_truth["total"] = math_truth["subtotal"] + math_truth["tax_amount"]
add("inv-05-math-error", "invoice", "png", math_truth,
    "Printed subtotal is 100.000 higher than the sum of the lines. Extraction must copy what is printed; validation must flag it.",
    lang="id", num_style="id", decimals=0, date_fmt="dmy_dot", symbol="Rp ", expect_flags=["subtotal_mismatch"])

add("dn-01-surat-jalan", "delivery_note", "png",
    make_truth("delivery_note", "SJ/AK/2611/0098", "2026-11-11", ARUNIKA, KALIMAYA, [
        line("Kardus double wall 60x40x40 cm", 800, "pcs"),
        line("Pallet kayu 120x100 cm (heat treated)", 40, "pcs"),
        line("Stretch film 50 cm x 300 m", 24, "roll"),
    ], None, 0, 0, po="PO/KTP/2611/0102",
        delivery={"vehicle_plate": "B 9417 KXT", "driver_name": "Sutarman", "received_by": None}),
    "Clean Indonesian delivery note (surat jalan) without prices. Empty receiver signature.", lang="id", num_style="id", decimals=0, date_fmt="id_long")

add("dn-02-handwritten-photo", "delivery_note", "jpg",
    make_truth("delivery_note", "SJ/BMB/2611/0415", "2026-11-17", BENGAWAN, KALIMAYA, [
        line("Hex bolt M12 x 50 galvanized", 600, "pcs"),
        line("Hex nut M12 galvanized", 600, "pcs"),
        line("Flat washer M12", 1150, "pcs"),
        line("Spring washer M12", 600, "pcs"),
    ], None, 0, 0, po="PO/KTP/2611/0111",
        delivery={"vehicle_plate": "H 8823 QA", "driver_name": "Joko Purnomo", "received_by": "Dewi Anggraini"}),
    "Photo; quantities, date, plate, driver and receiver are handwriting-style. Flat washer quantity (1150) differs from the invoice (1200): a partial delivery.",
    lang="id", num_style="id", decimals=0, date_fmt="dmy_slash",
    handwritten=["quantity", "doc_date", "vehicle_plate", "driver_name", "received_by"], photo=dict(angle=-4, persp=0.06, blur=1.0))

add("dn-03-lowres-en", "delivery_note", "jpg",
    make_truth("delivery_note", "OBC-DN-55172", "2026-11-26", OAKRIDGE, KALIMAYA, [
        line("Tapered roller bearing 30205", 80, "pcs"),
        line("Pillow block bearing UCP 205", 24, "pcs"),
        line("Lithium grease EP2, 400 g cartridge", 36, "pcs"),
    ], None, 0, 0, po="PO/KTP/2611/0131",
        delivery={"vehicle_plate": "PKN 4418", "driver_name": "Lim Wei Jie", "received_by": None}),
    "Low resolution (700 px wide) and heavy JPEG compression (q35).", lang="en", num_style="en", decimals=0, date_fmt="en_long", lowres=700)

add("dn-04-handwritten-correction", "delivery_note", "jpg",
    make_truth("delivery_note", "SJ/SHM/2611/0207", "2026-11-20", SELARAS, KALIMAYA, [
        line("Hydraulic hose 1/2\" SAE 100R2, per metre", 48, "m"),
        line("Hose fitting JIC 1/2\" female swivel", 40, "pcs"),
        line("Pressure gauge 0-250 bar, glycerin filled", 5, "pcs"),
        line("Ball valve 1/2\" BSP, 350 bar", 8, "pcs"),
    ], None, 0, 0, po="PO/KTP/2611/0119",
        delivery={"vehicle_plate": "W 1290 NC", "driver_name": "Agus Salim", "received_by": "Rina"}),
    "Photo; two printed quantities are struck through and corrected by hand (50 -> 48 m, 6 -> 5 pcs). Truth = the corrected values.",
    lang="en", num_style="en", decimals=0, date_fmt="dmy_slash", handwritten=["received_by"], corrections={0: 50, 2: 6},
    photo=dict(angle=3, persp=0.04, blur=0.9))

add("inv-07-extreme-lowres", "invoice", "jpg",
    make_truth("invoice", "AK/FKT/2611/0188", "2026-11-27", ARUNIKA, KALIMAYA, [
        line("Kardus single wall 40x30x30 cm", 1200, "pcs", 4850),
        line("Lakban coklat 48 mm x 90 m", 72, "roll", 13250),
        line("Bubble wrap 125 cm x 50 m", 6, "roll", 162500),
        line("Sudut karton (edge protector) 1 m", 300, "pcs", 2150),
    ], "IDR", 0.11, 0, due="2026-12-27", po="PO/KTP/2611/0133"),
    "Stress test: 480 px wide, JPEG q25 — the small digits are at the edge of legibility. Expected to fail some fields.",
    lang="id", num_style="id", decimals=0, date_fmt="id_long", symbol="Rp ", lowres=480)

add("po-01-clean-en", "purchase_order", "pdf",
    make_truth("purchase_order", "PO/KTP/2611/0131", "2026-11-09", KALIMAYA, OAKRIDGE, [
        line("Tapered roller bearing 30205", 80, "pcs", 6.4),
        line("Pillow block bearing UCP 205", 24, "pcs", 15.25),
        line("Lithium grease EP2, 400 g cartridge", 36, "pcs", 4.1),
    ], "USD", 0.0, 2),
    "Clean PDF purchase order. Here the issuer is the buyer.", lang="en", num_style="en", decimals=2, date_fmt="en_long", tax_label="Tax 0%", approval="R. Hartono, Purchasing Manager")

add("po-02-id-handwritten", "purchase_order", "png",
    make_truth("purchase_order", "PO/KTP/2611/0125", "2026-11-14", KALIMAYA, ARUNIKA, [
        line("Plastic crate 60x40x30, blue", 120, "pcs", 64500),
        line("Label sticker roll 100x150 mm", 30, "roll", 42000),
        line("Strapping band PP 15 mm", 10, "roll", 175000),
    ], "IDR", 0.11, 0),
    "Indonesian PO; the date and the approval are handwriting-style.", lang="id", num_style="id", decimals=0, date_fmt="dmy_slash",
    handwritten=["doc_date", "approval"], approval="OK - Budi S.")

add("po-03-photo-rotated", "purchase_order", "jpg",
    make_truth("purchase_order", "PO/KTP/2611/0119", "2026-11-03", KALIMAYA, SELARAS, [
        line("Hydraulic hose 1/2\" SAE 100R2, per metre", 50, "m", 4.2),
        line("Solenoid valve 4/3 CETOP 3, 24 VDC", 3, "pcs", 96.0),
        line("Gear pump 8 cc/rev", 2, "pcs", 145.0),
        line("Service labour, on-site commissioning", 6, "hr", 45.0),
    ], "USD", 0.11, 2),
    "Phone photo rotated -9° with strong perspective and shadow.", lang="en", num_style="en", decimals=2, date_fmt="dmy_dot", tax_label="VAT 11%",
    approval="R. Hartono", photo=dict(angle=-9, persp=0.07, blur=0.7, quality=55))

add("inv-06-receipt", "invoice", "png",
    make_truth("invoice", "NT-0004781", "2026-11-28", TIRTA, {"name": "PT Kalimaya Teknik Presisi", "address": None, "tax_id": None}, [
        line("Air mineral galon 19 L", 12, "gln", 21000),
        line("Kopi sachet 3in1 (isi 30)", 4, "pak", 46500),
        line("Gula pasir 1 kg", 5, "kg", 17500),
        line("Tisu wajah 250 lembar", 10, "pak", 14000),
    ], "IDR", 0.11, 0),
    "Narrow thermal-receipt style in a monospace font; recipient has no address.", lang="id", num_style="id", decimals=0, date_fmt="dmy_slash", receipt=True)


# --- Build ------------------------------------------------------------------
def build():
    OUT.mkdir(exist_ok=True)
    manifest = []
    for d in DOCS:
        t = d["truth"]
        d["line_no"] = {id(i): n for n, i in enumerate(t["line_items"], 1)}
        if d["kind"] == "invoice" and d.get("receipt"):
            pages = [receipt_html(d, None)]
            size = (230, 560)
        elif d["kind"] == "invoice" and d.get("split"):
            k = d["split"]
            pages = [
                invoice_html(d, None, page_items=t["line_items"][:k], show_totals=False, page_label="Page 1 of 2 — continued on next page"),
                invoice_html(d, None, page_items=t["line_items"][k:], show_header=False, page_label="Page 2 of 2")
                .replace("<table>", f"<p><b>{esc(t['issuer']['name'])}</b> — Invoice {esc(t['doc_number'])} (continued)</p><table>", 1),
            ]
            size = A4
        elif d["kind"] == "invoice":
            pages, size = [invoice_html(d, None)], A4
        elif d["kind"] == "delivery_note":
            pages, size = [delivery_html(d, None)], A4
        else:
            pages, size = [po_html(d, None)], A4

        ext = d["fmt"]
        path = OUT / f"{d['id']}.{ext}"
        pdf = render_pdf(pages, path if ext == "pdf" else None, size)
        if ext != "pdf":
            img = crop_blank(raster(pdf, dpi=300 if d.get("receipt") else 150))
            if d.get("stamp"):
                text, (fx, fy) = d["stamp"]
                img = stamp(img, text, (int(img.width * fx), int(img.height * fy)))
            if d.get("photo"):
                img = photo(img, **d["photo"])
            if d.get("lowres"):
                w = d["lowres"]
                img = jpeg(img.resize((w, int(img.height * w / img.width)), Image.LANCZOS), 25 if w < 600 else 35)
            if ext == "jpg":
                img.save(path, "JPEG", quality=d.get("photo", {}).get("quality", 70) if not d.get("lowres") else (25 if d["lowres"] < 600 else 35))
            else:
                img.save(path, "PNG", optimize=True)

        truth_path = OUT / f"{d['id']}.json"
        truth_path.write_text(json.dumps(t, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        manifest.append({"id": d["id"], "file": path.name, "truth": truth_path.name, "doc_type": d["kind"], "notes": d["notes"],
                         "expect_flags": d.get("expect_flags", []), "bytes": path.stat().st_size})
        print(f"{path.name:32} {path.stat().st_size / 1024:7.0f} KB  {d['notes'][:70]}")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    build()
