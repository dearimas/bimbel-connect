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
let currentLevel = null;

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

async function loadReport() {
    pageMessage.textContent = "";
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
    document.getElementById("profileDetail").textContent = `${staff.nama || staff.kode} - Level ${staff.level}`;
    const names = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    monthInput.innerHTML = names.map((name, index) => `<option value="${index + 1}">${name}</option>`).join("");
    const now = new Date();
    monthInput.value = String(now.getMonth() + 1);
    yearInput.value = String(now.getFullYear());
    await loadReport();
}

document.getElementById("filterForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await loadReport(); } catch (error) { reportContainer.textContent = "Estimasi gagal dimuat."; pageMessage.textContent = error.message || "Estimasi gagal dimuat."; }
});

initialize().catch((error) => {
    reportContainer.textContent = "Estimasi gagal dimuat.";
    pageMessage.textContent = error.message || "Periksa sesi dan konfigurasi RPC estimasi.";
});
