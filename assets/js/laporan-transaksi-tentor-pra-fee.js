"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const CATEGORY_LABELS = new Map([[2, "Transport"], [4, "Bonus"], [6, "Reimbursement"], [7, "Honorarium"]]);
const CATEGORY_ORDER = ["KBM", "Transport", "Bonus", "Reimbursement", "Honorarium"];
const PAGE_SIZE = 1000;
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const state = { staff: null, rows: [] };

function escapeHtml(value) {
    return String(value ?? "-").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
}

function formatDate(value) {
    if (!value) return "-";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00+07:00`);
    return Number.isNaN(date.getTime()) ? String(value) : dateFormatter.format(date);
}

function amountText(amount) {
    return amount == null || amount === "" ? "Tarif belum tersedia" : rupiah.format(Number(amount));
}

function categoryForBonus(type) {
    return CATEGORY_LABELS.get(Number(type)) || `Lainnya (${type ?? "-"})`;
}

function categoryRank(category) {
    const index = CATEGORY_ORDER.indexOf(category);
    return index === -1 ? CATEGORY_ORDER.length : index;
}

function tariffKey(grade, type, level) {
    return [grade, type, level].map((value) => String(value ?? "")).join("\u001f");
}

function resolveHistoricalFee(kbm, tentor, group, tariffs) {
    const grade = tentor.grade_fee;
    const type = group.jenis_bimbingan_kode;
    const level = group.tingkat;
    if (grade == null || type == null || level == null) return null;
    const applicable = (tariffs.get(tariffKey(grade, type, level)) || []).filter((row) =>
        row.grade != null && row.jenis_bimbingan_kode != null && row.tingkat != null &&
        String(row.grade) === String(grade) &&
        String(row.jenis_bimbingan_kode) === String(type) &&
        String(row.tingkat) === String(level));
    const tariff = applicable.find((row) => String(row.berlaku_mulai).slice(0, 10) <= String(kbm.tanggal).slice(0, 10));
    return tariff && tariff.fee != null ? Number(tariff.fee) : null;
}

function makeKbmRow(kbm, tentor, group, tariffs) {
    const start = kbm.jam_mulai ? String(kbm.jam_mulai).slice(0, 5) : null;
    const end = kbm.jam_selesai ? String(kbm.jam_selesai).slice(0, 5) : null;
    return {
        tentor_kode: kbm.tentor_kode,
        nama_tentor: tentor.nama,
        tanggal: String(kbm.tanggal).slice(0, 10),
        jam: start && end ? `${start} - ${end}` : "-",
        kelompok_keterangan: group.nama || "-",
        kategori: "KBM",
        referensi: kbm.kode,
        nominal: resolveHistoricalFee(kbm, tentor, group, tariffs),
        urutan: 1
    };
}

function makeBonusRow(transaction, tentor) {
    let description = transaction.catatan;
    if (description == null || description === "") {
        description = transaction.kbm_kode != null
            ? `Terkait KBM ${transaction.kbm_kode}`
            : "-";
    }
    return {
        tentor_kode: transaction.tentor_kode,
        nama_tentor: tentor.nama,
        tanggal: String(transaction.tanggal).slice(0, 10),
        jam: "-",
        kelompok_keterangan: description,
        kategori: categoryForBonus(transaction.jenis),
        referensi: transaction.kode,
        nominal: transaction.nominal == null ? null : Number(transaction.nominal),
        urutan: 2
    };
}

async function fetchAll(queryFactory) {
    const rows = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await queryFactory().range(offset, offset + PAGE_SIZE - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < PAGE_SIZE) return rows;
    }
}

function monthBounds(monthValue) {
    if (!/^\d{4}-\d{2}$/.test(monthValue || "")) throw new Error("Pilih bulan dan tahun laporan.");
    const [year, month] = monthValue.split("-").map(Number);
    if (month < 1 || month > 12) throw new Error("Bulan laporan tidak valid.");
    const start = `${year}-${String(month).padStart(2, "0")}-01`;
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    return { start, endExclusive: `${nextYear}-${String(nextMonth).padStart(2, "0")}-01` };
}

function displayPeriod(monthValue) {
    const [year, month] = monthValue.split("-").map(Number);
    return new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" })
        .format(new Date(Date.UTC(year, month - 1, 1)));
}

async function fetchReportRows(monthValue) {
    const { start, endExclusive } = monthBounds(monthValue);
    const [tentors, groups, kbms, manualTransactions, feeRows] = await Promise.all([
        fetchAll(() => db.from("master_tentor").select("kode,nama,grade_fee").order("kode", { ascending: true })),
        fetchAll(() => db.from("kelompok_belajar").select("kode,nama,jenis_bimbingan_kode,tingkat").order("kode", { ascending: true })),
        fetchAll(() => db.from("kbm").select("kode,tentor_kode,tanggal,jam_mulai,jam_selesai,kelompok_belajar_kode,batal").eq("batal", false).gte("tanggal", start).lt("tanggal", endExclusive).order("tanggal", { ascending: true }).order("kode", { ascending: true })),
        fetchAll(() => db.from("tentor_bonus").select("kode,tentor_kode,tanggal,jenis,nominal,catatan,kbm_kode,batal").eq("batal", false).gte("tanggal", start).lt("tanggal", endExclusive).order("tanggal", { ascending: true }).order("kode", { ascending: true })),
        fetchAll(() => db.from("master_fee").select("grade,jenis_bimbingan_kode,tingkat,fee,berlaku_mulai,aktif").eq("aktif", true).lt("berlaku_mulai", endExclusive).order("berlaku_mulai", { ascending: false }))
    ]);

    const tentorByCode = new Map(tentors.map((row) => [String(row.kode), row]));
    const groupByCode = new Map(groups.map((row) => [String(row.kode), row]));
    const tariffsByKey = new Map();
    for (const tariff of feeRows) {
        const key = tariffKey(tariff.grade, tariff.jenis_bimbingan_kode, tariff.tingkat);
        if (!tariffsByKey.has(key)) tariffsByKey.set(key, []);
        tariffsByKey.get(key).push(tariff);
    }

    const rows = [];
    for (const kbm of kbms) {
        if (kbm.tentor_kode == null || kbm.kelompok_belajar_kode == null) continue;
        const tentor = tentorByCode.get(String(kbm.tentor_kode));
        const group = groupByCode.get(String(kbm.kelompok_belajar_kode));
        // Sama dengan INNER JOIN pada query acuan: tanpa kedua relasi, baris tidak masuk.
        if (tentor && group) rows.push(makeKbmRow(kbm, tentor, group, tariffsByKey));
    }
    for (const transaction of manualTransactions) {
        if (transaction.tentor_kode == null) continue;
        const tentor = tentorByCode.get(String(transaction.tentor_kode));
        // Sama dengan INNER JOIN master_tentor pada query acuan.
        if (tentor) rows.push(makeBonusRow(transaction, tentor));
    }

    return rows.sort((a, b) => a.nama_tentor.localeCompare(b.nama_tentor, "id") ||
        a.tanggal.localeCompare(b.tanggal) || a.urutan - b.urutan ||
        String(a.referensi ?? "").localeCompare(String(b.referensi ?? "")));
}

function sumKnown(rows) {
    return rows.reduce((sum, row) => sum + (row.nominal == null || !Number.isFinite(Number(row.nominal)) ? 0 : Number(row.nominal)), 0);
}

function missingAmountCount(rows) {
    return rows.filter((row) => row.nominal == null || !Number.isFinite(Number(row.nominal))).length;
}

function totalLabel(rows) {
    const missing = missingAmountCount(rows);
    return missing ? `${rupiah.format(sumKnown(rows))} · ${missing} nominal belum tersedia` : rupiah.format(sumKnown(rows));
}

function groupByTentor(rows) {
    const map = new Map();
    for (const row of rows) {
        const code = String(row.tentor_kode);
        if (!map.has(code)) map.set(code, { kode: code, nama: row.nama_tentor, rows: [] });
        map.get(code).rows.push(row);
    }
    return [...map.values()].sort((a, b) => a.nama.localeCompare(b.nama, "id"));
}

function groupByCategory(rows) {
    const map = new Map();
    for (const row of rows) {
        if (!map.has(row.kategori)) map.set(row.kategori, []);
        map.get(row.kategori).push(row);
    }
    return [...map.entries()].sort(([a], [b]) => categoryRank(a) - categoryRank(b) || a.localeCompare(b, "id"));
}

function renderCategory(category, rows) {
    return `<section class="prafee-category"><h4>${escapeHtml(category)}</h4><div class="prafee-table-wrap"><table><thead><tr><th>Tanggal</th><th>Jam</th><th>Kategori</th><th>Keterangan</th><th>Referensi</th><th>Nominal</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml(formatDate(row.tanggal))}</td><td>${escapeHtml(row.jam)}</td><td>${escapeHtml(row.kategori)}</td><td>${escapeHtml(row.kelompok_keterangan)}</td><td>${escapeHtml(row.referensi)}</td><td class="prafee-amount">${escapeHtml(amountText(row.nominal))}</td></tr>`).join("")}<tr class="prafee-subtotal"><th colspan="5">Subtotal ${escapeHtml(category)}</th><th class="prafee-amount">${escapeHtml(totalLabel(rows))}</th></tr></tbody></table></div></section>`;
}

function render(rows) {
    state.rows = rows;
    $("printPeriod").textContent = `Periode: ${displayPeriod($("reportMonth").value)}`;
    const teachers = groupByTentor(rows);
    $("resultSummary").textContent = `${rows.length} transaksi · ${teachers.length} tentor`;
    $("grandTotal").textContent = totalLabel(rows);
    $("resultState").hidden = teachers.length > 0;
    $("resultState").textContent = teachers.length ? "" : "Tidak ada transaksi sumber pada periode ini.";
    $("printReport").disabled = teachers.length === 0;

    const missing = missingAmountCount(rows);
    $("tariffNote").hidden = missing === 0;
    $("tariffNote").textContent = missing
        ? `${missing} transaksi KBM tidak memiliki tarif aktif yang berlaku pada tanggal transaksi. Baris tersebut tetap ditampilkan dengan nominal “Tarif belum tersedia” dan tidak dijumlahkan ke subtotal/total nominal.`
        : "";

    $("tentorReports").innerHTML = teachers.map((teacher) => {
        const categoryGroups = groupByCategory(teacher.rows);
        return `<article class="prafee-tentor"><header class="prafee-tentor-heading"><div><p class="prafee-eyebrow">Tentor</p><h3>${escapeHtml(teacher.nama || teacher.kode)}</h3><span>${escapeHtml(teacher.kode)}</span></div><div class="prafee-teacher-total"><span>Total nominal tentor</span><strong>${escapeHtml(totalLabel(teacher.rows))}</strong></div></header>${categoryGroups.map(([category, categoryRows]) => renderCategory(category, categoryRows)).join("")}</article>`;
    }).join("");
}

async function loadReport() {
    $("resultState").hidden = false;
    $("resultState").textContent = "Memuat transaksi...";
    $("tentorReports").innerHTML = "";
    $("printReport").disabled = true;
    $("tariffNote").hidden = true;
    $("pageMessage").textContent = "";
    try {
        const rows = await fetchReportRows($("reportMonth").value);
        render(rows);
    } catch (error) {
        console.error("Laporan transaksi tentor pra-fee gagal dimuat:", error?.code || "unknown");
        $("resultState").textContent = error?.message || "Laporan gagal dimuat.";
        $("resultSummary").textContent = "Data belum tersedia.";
        $("grandTotal").textContent = rupiah.format(0);
    }
}

async function initialize() {
    const { data: { session }, error: sessionError } = await db.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.href = "index.html"; return; }
    const { data: staff, error: staffError } = await db.from("staff")
        .select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (staffError) throw staffError;
    if (!staff || Number(staff.level) !== 4) { window.location.replace("dashboard.html"); return; }

    state.staff = staff;
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    $("reportSection").hidden = false;
    $("loadingState").hidden = true;
    $("filterForm").addEventListener("submit", (event) => { event.preventDefault(); void loadReport(); });
    $("printReport").addEventListener("click", () => window.print());
    await loadReport();
}

initialize().catch((error) => {
    console.error("Laporan transaksi tentor pra-fee gagal dibuka:", error?.code || "unknown");
    $("loadingState").hidden = true;
    $("pageMessage").textContent = error?.message || "Halaman laporan gagal dimuat.";
});
