"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const REPORT_START = "2026-12-01";
const REPORT_END = "2026-12-31";
const CATEGORIES = new Map([[2, "Transport"], [4, "Bonus"], [6, "Reimbursement"], [7, "Honorarium"]]);
const CATEGORY_ORDER = ["KBM", "Transport", "Bonus", "Reimbursement", "Honorarium"];
const money = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const state = { rows: [], tentors: [] };

function esc(value) {
    return String(value ?? "-").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function formatDate(value) {
    if (!value) return "-";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00+07:00`);
    return Number.isNaN(date.getTime()) ? String(value) : dateFormat.format(date);
}

function categoryFor(row) {
    const type = row.jenis ?? row.jenis_transaksi ?? row.jenis_kode ?? row.p_jenis;
    return CATEGORIES.get(Number(type)) || `Kategori lain (Jenis ${type ?? "tidak diketahui"})`;
}

function categoryRank(category) {
    const index = CATEGORY_ORDER.indexOf(category);
    return index < 0 ? CATEGORY_ORDER.length : index;
}

function normalizeRows(rows) {
    return rows.filter((row) => row && row.batal !== true).map((row) => {
        const type = row.jenis ?? row.jenis_transaksi ?? row.jenis_kode ?? row.p_jenis;
        const category = categoryFor(row);
        const nominal = Number(row.nominal);
        if (!row.tanggal || !Number.isFinite(nominal)) return null;
        return {
            tentor_kode: String(row.tentor_kode ?? ""),
            tentor: state.tentors.find((teacher) => String(teacher.kode) === String(row.tentor_kode))?.nama || String(row.tentor_kode || "Tentor tanpa nama"),
            tanggal: String(row.tanggal).slice(0, 10),
            category,
            kode: row.kode ?? row.kode_transaksi ?? row.referensi ?? "-",
            keterangan: row.catatan ?? row.keterangan ?? "-",
            nominal,
            nominal_fee: category === "Transport" ? 0 : nominal,
            nominal_transport: category === "Transport" ? nominal : 0,
            total: nominal
        };
    }).filter((row) => row && row.tanggal >= REPORT_START && row.tanggal <= REPORT_END);
}

function groupRows(rows) {
    const teachers = new Map();
    for (const row of rows) {
        if (!teachers.has(row.tentor_kode)) teachers.set(row.tentor_kode, { kode: row.tentor_kode, nama: row.tentor, categories: new Map(), total: 0 });
        const teacher = teachers.get(row.tentor_kode);
        if (!teacher.categories.has(row.category)) teacher.categories.set(row.category, []);
        teacher.categories.get(row.category).push(row);
        teacher.total += row.total;
    }
    return [...teachers.values()].sort((a, b) => a.nama.localeCompare(b.nama, "id"))
        .map((teacher) => {
            for (const group of teacher.categories.values()) group.sort((a, b) => a.tanggal.localeCompare(b.tanggal) || String(a.kode).localeCompare(String(b.kode)));
            return teacher;
        });
}

function transactionTable(rows) {
    const subtotal = rows.reduce((sum, row) => sum + row.total, 0);
    return `<div class="fee-category-block"><h4>${esc(rows[0].category)}</h4><div class="fee-table-wrap"><table><thead><tr><th>Tanggal</th><th>Kategori</th><th>Kode referensi/sumber</th><th>Keterangan</th><th>Nominal fee</th><th>Nominal transport</th><th>Total transaksi</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${esc(formatDate(row.tanggal))}</td><td>${esc(row.category)}</td><td>${esc(row.kode)}</td><td>${esc(row.keterangan)}</td><td class="currency">${money.format(row.nominal_fee)}</td><td class="currency">${money.format(row.nominal_transport)}</td><td class="currency">${money.format(row.total)}</td></tr>`).join("")}<tr class="subtotal-row"><th colspan="6">Subtotal ${esc(rows[0].category)}</th><th class="currency">${money.format(subtotal)}</th></tr></tbody></table></div></div>`;
}

function render() {
    const teachers = groupRows(state.rows);
    const grand = state.rows.reduce((sum, row) => sum + row.total, 0);
    $("grandTotal").textContent = money.format(grand);
    $("resultSummary").textContent = `${teachers.length} tentor · ${state.rows.length} transaksi · Periode Desember 2026`;
    $("exportPdf").disabled = teachers.length === 0;
    $("resultState").hidden = teachers.length > 0;
    $("resultState").textContent = teachers.length ? "" : "Belum ada transaksi manual yang tercatat pada Desember 2026.";
    $("tentorReports").innerHTML = teachers.map((teacher) => {
        const categories = [...teacher.categories.entries()].sort(([a], [b]) => categoryRank(a) - categoryRank(b) || a.localeCompare(b, "id"));
        return `<article class="tentor-report"><header class="tentor-report-header"><div><p class="fee-eyebrow">Laporan tentor</p><h3>${esc(teacher.nama)}</h3><span>${esc(teacher.kode)}</span></div><div class="tentor-total"><span>Total fee tentor</span><strong>${money.format(teacher.total)}</strong></div></header>${categories.map(([, rows]) => transactionTable(rows)).join("")}</article>`;
    }).join("");
}

function buildPrintDocument() {
    const clone = $("tentorReports").cloneNode(true);
    const grand = $("grandTotal").textContent;
    return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Laporan Fee Tentor — Desember 2026</title><style>
      @page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{font:10px Arial,sans-serif;color:#29252a;margin:0}h1{font-size:21px;margin:0 0 5px}h2{font-size:13px;margin:0}.period{color:#665e66;margin:0 0 18px}.print-grand{display:flex;justify-content:space-between;border-top:2px solid #555;padding-top:9px;margin-top:20px;font-size:14px;font-weight:bold}.tentor-report{border:1px solid #cfc8cc;border-radius:7px;padding:12px;margin:0 0 14px;break-inside:auto;page-break-inside:auto}.tentor-report-header{display:flex;justify-content:space-between;align-items:start;border-bottom:1px solid #ddd;padding-bottom:8px;margin-bottom:10px;break-after:avoid}.tentor-report-header h3{font-size:15px;margin:2px 0}.tentor-report-header span,.fee-eyebrow{color:#655d65;font-size:9px;margin:0}.tentor-total{text-align:right}.tentor-total span{display:block;font-size:9px;color:#655d65}.tentor-total strong{font-size:13px}.fee-category-block{margin:9px 0 13px;break-inside:auto}.fee-category-block h4{font-size:11px;margin:0 0 5px;break-after:avoid}.fee-table-wrap{width:100%}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #d8d2d6;padding:5px;vertical-align:top;text-align:left;overflow-wrap:anywhere}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}th{background:#f2eff1;font-size:8px}td{font-size:8px}.currency{text-align:right;white-space:nowrap}.subtotal-row th{background:#eee9ec}.subtotal-row{break-before:avoid;page-break-before:avoid}.print-grand{break-inside:avoid}
      </style></head><body><h1>Laporan Fee Tentor</h1><p class="period">Periode laporan: 1–31 Desember 2026 · Grand total mencakup data transaksi yang tersedia pada laporan.</p>${clone.innerHTML}<div class="print-grand"><span>Grand total data tersedia</span><strong>${esc(grand)}</strong></div><script>window.addEventListener('load',()=>window.print());</script></body></html>`;
}

function exportPdf() {
    if (!state.rows.length) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
        $("pageMessage").textContent = "Jendela ekspor diblokir browser. Izinkan pop-up untuk halaman ini lalu coba lagi.";
        return;
    }
    printWindow.document.open();
    printWindow.document.write(buildPrintDocument());
    printWindow.document.close();
}

async function initialize() {
    const { data: { session }, error: sessionError } = await db.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.href = "index.html"; return; }
    const { data: staff, error: staffError } = await db.from("staff").select("kode,nama,level").eq("email", session.user.email).maybeSingle();
    if (staffError) throw staffError;
    if (!staff || Number(staff.level) !== 4) { window.location.replace("dashboard.html"); return; }
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    const [{ data: tentors, error: tentorError }, transactions] = await Promise.all([
        db.from("master_tentor").select("kode,nama"),
        fetchTransactions()
    ]);
    if (tentorError) throw tentorError;
    state.tentors = tentors || [];
    state.rows = normalizeRows(transactions || []);
    $("reportSection").hidden = false;
    $("loadingState").hidden = true;
    render();
    $("exportPdf").addEventListener("click", exportPdf);
}

async function fetchTransactions() {
    const pageSize = 1000;
    const rows = [];
    for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await db.from("tentor_bonus")
            .select("*")
            .gte("tanggal", REPORT_START).lte("tanggal", REPORT_END)
            .order("tanggal", { ascending: true }).order("kode", { ascending: true })
            .range(offset, offset + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return rows;
    }
}

initialize().catch((error) => {
    console.error("Laporan fee tentor gagal dimuat:", error?.code || "unknown");
    $("loadingState").hidden = true;
    $("pageMessage").textContent = error?.message || "Laporan gagal dimuat.";
});
