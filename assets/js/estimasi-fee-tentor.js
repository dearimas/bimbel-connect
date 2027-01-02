"use strict";

const ESTIMASI_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const ESTIMASI_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const estimasiDb = window.supabase.createClient(ESTIMASI_URL, ESTIMASI_KEY);
const moneyFormat = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const monthInput = document.getElementById("month");
const yearInput = document.getElementById("year");
const reportContainer = document.getElementById("reportContainer");
const grandTotal = document.getElementById("grandTotal");
const periodLabel = document.getElementById("periodLabel");
const pageMessage = document.getElementById("pageMessage");
const printButton = document.getElementById("printReport");
const resetButton = document.getElementById("resetPeriod");
let currentLevel = null;
let defaultPeriod = null;
let currentReport = [];
let currentPeriod = null;

function escapeHtml(value) {
    return String(value ?? "-").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function rangeForSelection() {
    const month = Number(monthInput.value);
    const year = Number(yearInput.value);
    const start = `${year}-${String(month).padStart(2, "0")}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const end = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    return { start, end, month, year };
}

function formatDate(value) {
    if (!value) return "-";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00+07:00`);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(date);
}

function categoryOf(row) {
    if (String(row.tipe_data || row.tipe || "").toLowerCase().includes("bonus")) return "Bonus";
    return row.jenis_bimbingan || "KBM";
}

function normalizeTentors(data) {
    if (currentLevel === 4) {
        if (!Array.isArray(data)) throw new Error("RPC estimasi owner mengembalikan format yang tidak sesuai.");
        return data;
    }
    if (!data || !Array.isArray(data.items)) throw new Error("RPC estimasi tentor mengembalikan format yang tidak sesuai.");
    return [{ tentor: data.tentor, tentor_kode: data.tentor_kode, items: data.items, total_estimasi_fee: data.total_estimasi_fee }];
}

function render(tentors, period) {
    currentReport = tentors;
    currentPeriod = { ...period };
    if (currentLevel === 4) printButton.disabled = false;
    let allTotal = 0;
    const cards = tentors.map((teacher) => {
        const grouped = new Map();
        for (const row of teacher.items || []) {
            const category = categoryOf(row);
            if (!grouped.has(category)) grouped.set(category, []);
            grouped.get(category).push(row);
        }
        const total = Number(teacher.total_estimasi_fee ?? [...grouped.values()].flat().reduce((sum, row) => sum + Number(row.estimasi_fee || 0), 0));
        allTotal += total;
        const categoryRows = [...grouped.entries()].map(([category, rows]) => {
            rows.sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || String(a.kode).localeCompare(String(b.kode)));
            const subtotal = rows.reduce((sum, row) => sum + Number(row.estimasi_fee || 0), 0);
            return `<section class="estimate-category"><h4>${escapeHtml(category)}</h4><div class="estimate-table-wrap"><table><thead><tr><th>Tanggal</th><th>Kategori</th><th>Referensi</th><th>Keterangan</th><th class="amount">Nominal estimasi</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml(formatDate(row.tanggal))}</td><td>${escapeHtml(category)}</td><td>${escapeHtml(row.kode || row.kbm_kode || "-")}</td><td>${escapeHtml(row.catatan || row.keterangan || row.materi || row.kelompok_belajar || "-")}</td><td class="amount">${moneyFormat.format(Number(row.estimasi_fee || 0))}</td></tr>`).join("")}<tr class="subtotal"><th colspan="4">Subtotal ${escapeHtml(category)}</th><th class="amount">${moneyFormat.format(subtotal)}</th></tr></tbody></table></div></section>`;
        }).join("");
        return `<article class="estimasi-tentor"><header class="estimasi-tentor-header"><div><p class="estimate-label">Estimasi per tentor</p><h3>${escapeHtml(teacher.tentor || teacher.nama || "Tentor")}</h3><p>${escapeHtml(teacher.tentor_kode || teacher.kode || "")}</p></div><div class="tentor-estimate-total"><span>Total estimasi</span><strong>${moneyFormat.format(total)}</strong></div></header>${categoryRows || '<div class="estimate-empty">Belum ada transaksi pada periode ini.</div>'}</article>`;
    }).join("");
    grandTotal.textContent = moneyFormat.format(allTotal);
    periodLabel.textContent = `Periode ${new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric" }).format(new Date(period.year, period.month - 1, 1))}`;
    reportContainer.innerHTML = cards
        ? `<div class="estimasi-reports">${cards}</div>`
        : '<div class="estimate-empty">Belum ada data estimasi pada periode ini.</div>';
}

function periodName(period) {
    return new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "Asia/Jakarta" })
        .format(new Date(period.year, period.month - 1, 1));
}

function printDescription(row, category) {
    if (String(category).toLowerCase() === "bonus") {
        return row.catatan || row.keterangan || row.materi || row.kelompok_belajar || "-";
    }
    const group = String(row.kelompok_belajar ?? "").trim();
    const material = String(row.materi ?? "").trim();
    if (group && material) return `${group} - ${material}`;
    return group || material || "-";
}

function createPrintDocument() {
    const total = currentReport.reduce((sum, teacher) => sum + Number(teacher.total_estimasi_fee ?? (teacher.items || []).reduce((itemSum, row) => itemSum + Number(row.estimasi_fee || 0), 0)), 0);
    const teacherSections = currentReport.map((teacher) => {
        const groups = new Map();
        (teacher.items || []).forEach((row) => {
            const category = categoryOf(row);
            if (!groups.has(category)) groups.set(category, []);
            groups.get(category).push(row);
        });
        const teacherTotal = Number(teacher.total_estimasi_fee ?? [...groups.values()].flat().reduce((sum, row) => sum + Number(row.estimasi_fee || 0), 0));
        const detailRows = [...groups.entries()].flatMap(([category, rows]) => {
            rows.sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || String(a.kode).localeCompare(String(b.kode)));
            const items = rows.map((row) => `<tr><td>${escapeHtml(formatDate(row.tanggal))}</td><td>${escapeHtml(category)}</td><td>${escapeHtml(printDescription(row, category))}</td><td>${escapeHtml(row.kode || row.kbm_kode || "-")}</td><td class="money">${moneyFormat.format(Number(row.estimasi_fee || 0))}</td></tr>`);
            const subtotal = rows.reduce((sum, row) => sum + Number(row.estimasi_fee || 0), 0);
            items.push(`<tr class="subtotal"><th colspan="4">Subtotal ${escapeHtml(category)}</th><th class="money">${moneyFormat.format(subtotal)}</th></tr>`);
            return items;
        }).join("");
        return `<section class="teacher"><div class="teacher-head"><div><h2>${escapeHtml(teacher.tentor || teacher.nama || "Tentor")}</h2><p>Kode tentor: ${escapeHtml(teacher.tentor_kode || teacher.kode || "-")}</p></div><div class="teacher-total"><span>Total estimasi tentor</span><strong>${moneyFormat.format(teacherTotal)}</strong></div></div>${detailRows ? `<table><thead><tr><th>Tanggal</th><th>Kategori transaksi</th><th>Keterangan</th><th>Referensi</th><th class="money">Nominal estimasi</th></tr></thead><tbody>${detailRows}</tbody></table>` : '<p class="empty">Belum ada transaksi pada periode ini.</p>'}</section>`;
    }).join("") || '<p class="empty">Belum ada data estimasi pada periode ini.</p>';
    const printedAt = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date());
    return `<!doctype html><html lang="id"><head><meta charset="utf-8"><base href="${escapeHtml(new URL("./", window.location.href).href)}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Laporan Estimasi Fee Tentor - ${escapeHtml(periodName(currentPeriod))}</title><style>
      @page{size:A4 portrait;margin:13mm}*{box-sizing:border-box}body{font:10px/1.45 Arial,sans-serif;color:#252525;margin:0}.doc-head{display:flex;align-items:center;gap:12px;border-bottom:2px solid #444;padding-bottom:10px;margin-bottom:12px}.doc-head img{width:42px;height:42px;object-fit:contain}.doc-head h1{font-size:18px;letter-spacing:.03em;margin:0}.meta{margin-left:auto;text-align:right;color:#444}.meta p{margin:2px 0}.warning{border:1px solid #777;padding:8px 10px;margin:0 0 14px;break-inside:avoid}.warning strong{display:block;font-size:10px;margin-bottom:3px}.warning p{margin:3px 0}.teacher{margin:0 0 13px;border:1px solid #aaa;padding:8px;break-inside:auto;page-break-inside:auto}.teacher-head{display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:7px}.teacher h2{font-size:13px;margin:0}.teacher-head p{margin:2px 0;color:#444}.teacher-total{text-align:right}.teacher-total span{display:block;font-size:9px}.teacher-total strong{font-size:12px}.teacher table{width:100%;border-collapse:collapse;table-layout:fixed}.teacher thead{display:table-header-group}.teacher tr{break-inside:avoid;page-break-inside:avoid}.teacher th,.teacher td{border:1px solid #aaa;padding:5px;vertical-align:top;overflow-wrap:anywhere}.teacher th{background:#eee;text-align:left;font-size:9px}.teacher th:nth-child(1){width:16%}.teacher th:nth-child(2){width:17%}.teacher th:nth-child(3){width:29%}.teacher th:nth-child(4){width:17%}.teacher th:nth-child(5){width:21%}.money{text-align:right;white-space:nowrap}.subtotal th{background:#f4f4f4}.empty{margin:6px 0;color:#444}.grand{border-top:2px solid #333;padding-top:9px;margin-top:14px;display:flex;justify-content:space-between;font-weight:bold;font-size:13px} @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
      </style></head><body><header class="doc-head"><img src="icon.ico" alt="Bimbel Connect"><h1>LAPORAN ESTIMASI FEE TENTOR</h1><div class="meta"><p><strong>Periode:</strong> ${escapeHtml(periodName(currentPeriod))}</p><p><strong>Dicetak:</strong> ${escapeHtml(printedAt)} WIB</p></div></header><aside class="warning"><strong>PERHATIAN — ESTIMASI FEE</strong><p>Nominal yang ditampilkan merupakan angka estimasi atau acuan perhitungan berdasarkan data transaksi dan tarif yang tersedia. Nilai ini belum final dan dapat berubah setelah dilakukan pemeriksaan serta penyesuaian oleh pihak yang berwenang.</p><p>Laporan ini bukan bukti persetujuan fee dan bukan dasar pembayaran final.</p></aside>${teacherSections}<footer class="grand"><span>TOTAL ESTIMASI SELURUH TENTOR</span><span>${moneyFormat.format(total)}</span></footer></body></html>`;
}

function printCurrentReport() {
    if (currentLevel !== 4 || !currentPeriod) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
        pageMessage.textContent = "Jendela cetak diblokir browser. Izinkan pop-up untuk halaman ini lalu coba kembali.";
        return;
    }
    printWindow.document.open();
    printWindow.document.write(createPrintDocument());
    printWindow.document.close();
    const startPrint = async () => {
        try { if (printWindow.document.fonts?.ready) await printWindow.document.fonts.ready; } catch (_) { /* Font bawaan browser tetap dapat dicetak. */ }
        const logo = printWindow.document.querySelector(".doc-head img");
        if (logo && !logo.complete) await new Promise((resolve) => { logo.onload = resolve; logo.onerror = resolve; });
        printWindow.focus();
        printWindow.print();
    };
    if (printWindow.document.readyState === "complete") startPrint();
    else printWindow.addEventListener("load", startPrint, { once: true });
}

async function loadReport() {
    pageMessage.textContent = "";
    printButton.disabled = true;
    reportContainer.textContent = "Memuat laporan...";
    const period = rangeForSelection();
    const rpcName = currentLevel === 4 ? "estimasi_fee_tentor_semua" : "estimasi_fee_tentor";
    const { data, error } = await estimasiDb.rpc(rpcName, { p_tanggal_awal: period.start, p_tanggal_akhir: period.end });
    if (error) throw error;
    render(normalizeTentors(data), period);
}

async function initialize() {
    const { data: { session }, error: sessionError } = await estimasiDb.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.replace("index.html"); return; }
    const { data: staff, error } = await estimasiDb.from("staff").select("kode,nama,level").eq("email", session.user.email).maybeSingle();
    if (error) throw error;
    if (!staff) throw new Error("Profil staff untuk akun ini tidak ditemukan.");
    currentLevel = Number(staff.level);
    printButton.hidden = currentLevel !== 4;
    printButton.disabled = true;
    document.getElementById("profileDetail").textContent = `${staff.nama || staff.kode} - Level ${staff.level}`;
    const names = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    monthInput.innerHTML = names.map((name, index) => `<option value="${index + 1}">${name}</option>`).join("");
    const now = new Date();
    monthInput.value = String(now.getMonth() + 1);
    yearInput.value = String(now.getFullYear());
    defaultPeriod = { month: Number(monthInput.value), year: Number(yearInput.value) };
    await loadReport();
}

document.getElementById("filterForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await loadReport(); } catch (error) { reportContainer.textContent = "Estimasi gagal dimuat."; pageMessage.textContent = error.message || "Estimasi gagal dimuat."; }
});

resetButton.addEventListener("click", async () => {
    if (!defaultPeriod) return;
    monthInput.value = String(defaultPeriod.month);
    yearInput.value = String(defaultPeriod.year);
    try { await loadReport(); } catch (error) { reportContainer.textContent = "Estimasi gagal dimuat."; pageMessage.textContent = error.message || "Estimasi gagal dimuat."; }
});

printButton.addEventListener("click", printCurrentReport);

initialize().catch((error) => {
    reportContainer.textContent = "Estimasi gagal dimuat.";
    pageMessage.textContent = error.message || "Periksa sesi dan konfigurasi RPC estimasi.";
});
