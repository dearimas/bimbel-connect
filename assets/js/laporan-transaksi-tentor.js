"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const TYPES = { 2: "Transport", 4: "Bonus", 6: "Reimbursement", 7: "Honorarium" };
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const state = { staff: null, rows: [], tentors: [], target: null };
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const isKasbon = (row) => row._source === "kasbon";
const isCancelled = (row) => row.batal === true || row.batal === 1 || String(row.batal).toLowerCase() === "true";

function todayJakarta() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function sameJakartaDay(timestamp) {
    if (!timestamp) return false;
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(timestamp)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}` === todayJakarta();
}

function canEdit(row) {
    return Number(state.staff.level) === 4 || (Number(state.staff.level) === 3 && sameJakartaDay(row.created_at));
}

function dateText(value) {
    if (!value) return "—";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00+07:00`);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Jakarta" }).format(date);
}

function setMessage(message, type = "") {
    $("pageMessage").textContent = message;
    $("pageMessage").className = `page-message${type ? ` ${type}` : ""}`;
}

function typeLabel(value) {
    return Number(value) === 8 ? "Kas Bon" : TYPES[Number(value)] || `Jenis ${esc(value ?? "—")}`;
}

function actions(row) {
    if (isCancelled(row)) return '<span class="report-status">Dibatalkan</span>';
    if (isKasbon(row)) return row._paid ? '<span class="report-status">Sudah masuk pembayaran</span>' : "—";
    if (row._paid) return '<span class="report-status">Sudah masuk pembayaran</span>';
    let buttons = canEdit(row) ? `<button type="button" data-edit="${esc(row.kode)}">Edit</button>` : "";
    if (Number(state.staff.level) === 4) buttons += `<button type="button" class="danger-button" data-cancel="${esc(row.kode)}">Batalkan</button>`;
    return buttons ? `<div class="report-actions">${buttons}</div>` : "—";
}

function render() {
    const rows = state.rows;
    const hasRows = rows.length > 0;
    $("resultState").hidden = hasRows;
    $("resultState").textContent = hasRows ? "" : "Tidak ada transaksi pada filter ini.";
    $("tableWrap").hidden = !hasRows;
    $("reportCards").hidden = !hasRows;
    $("resultSummary").textContent = `${rows.length} transaksi`;
    $("totalAmount").textContent = rupiah.format(rows.filter((row) => !isCancelled(row)).reduce((sum, row) => sum + (Number(row.nominal) || 0), 0));
    $("reportRows").innerHTML = rows.map((row) => `<tr><td>${dateText(row.tanggal)}</td><td>${esc(row.kode || "—")}</td><td>${esc(row.tentor_nama || row.tentor_kode || "—")}</td><td>${typeLabel(row.jenis)}</td><td>${rupiah.format(Number(row.nominal) || 0)}</td><td>${esc(row.catatan || "—")}</td><td>${actions(row)}</td></tr>`).join("");
    $("reportCards").innerHTML = rows.map((row) => `<article class="report-card"><h3>${esc(row.kode || "Transaksi")}${isCancelled(row) ? ' <span class="report-status">Dibatalkan</span>' : ""}</h3><dl><dt>Tanggal</dt><dd>${dateText(row.tanggal)}</dd><dt>Tentor</dt><dd>${esc(row.tentor_nama || row.tentor_kode || "—")}</dd><dt>Jenis transaksi</dt><dd>${typeLabel(row.jenis)}</dd><dt>Nominal</dt><dd>${rupiah.format(Number(row.nominal) || 0)}</dd><dt>Catatan</dt><dd>${esc(row.catatan || "—")}</dd></dl>${actions(row)}</article>`).join("");
}

function parseRpcRows(value) {
    let rows = value;
    if (typeof rows === "string") rows = JSON.parse(rows);
    if (Array.isArray(rows)) return rows;
    if (rows && typeof rows === "object") {
        for (const key of ["items", "tentor", "rows", "data"]) if (Array.isArray(rows[key])) return rows[key];
    }
    if (rows == null) return [];
    throw new Error("Format respons pembayaran_tentor_rekap tidak dikenali.");
}

function queryKasbon(from, to, teacher, includeBatal) {
    const columns = "kode,tentor_kode,periode,tanggal,nominal,catatan,created_at" + (includeBatal ? ",batal" : "");
    let query = db.from("tentor_kasbon").select(columns).gte("tanggal", from).lte("tanggal", to);
    if (teacher) query = query.eq("tentor_kode", teacher);
    return query;
}

function isMissingBatalColumn(error) {
    return error?.code === "42703" || error?.code === "PGRST204" || /column .*batal.*(does not exist|not found)|could not find the .*batal/i.test(String(error?.message || ""));
}

function sortRows(rows) {
    return rows.sort((a, b) => String(b.tanggal || "").localeCompare(String(a.tanggal || "")) || String(b.kode || "").localeCompare(String(a.kode || ""), "id", { numeric: true, sensitivity: "base" }));
}

function reportLoadError(bonusError, kasbonError) {
    const details = [bonusError && `transaksi lama: ${bonusError.message || "gagal dimuat"}`, kasbonError && `kas bon: ${kasbonError.message || "gagal dimuat"}`].filter(Boolean).join("; ");
    state.rows = [];
    render();
    $("resultState").hidden = false;
    $("resultState").textContent = `Laporan gagal dimuat lengkap (${details}). Periksa akses tabel lalu coba lagi.`;
}

async function loadRows() {
    const from = $("dateFrom").value;
    const to = $("dateTo").value;
    const teacher = $("teacherFilter").value;
    if (!from || !to || from > to) {
        setMessage("Periksa rentang tanggal: tanggal awal harus sebelum atau sama dengan tanggal akhir.", "error");
        return;
    }
    $("resultState").hidden = false;
    $("resultState").textContent = "Memuat transaksi…";
    $("tableWrap").hidden = true;
    $("reportCards").hidden = true;
    $("reportRows").replaceChildren();
    $("reportCards").replaceChildren();
    $("resultSummary").textContent = "";
    $("totalAmount").textContent = rupiah.format(0);
    setMessage("");

    let bonusResponse;
    let kasbonResponse;
    try {
        let bonusQuery = db.from("tentor_bonus").select("*").gte("tanggal", from).lte("tanggal", to).order("tanggal", { ascending: false }).order("kode", { ascending: false });
        if (teacher) bonusQuery = bonusQuery.eq("tentor_kode", teacher);
        [bonusResponse, kasbonResponse] = await Promise.all([bonusQuery, queryKasbon(from, to, teacher, true)]);
        if (kasbonResponse.error && isMissingBatalColumn(kasbonResponse.error)) kasbonResponse = await queryKasbon(from, to, teacher, false);
    } catch (error) {
        state.rows = [];
        render();
        $("resultState").hidden = false;
        $("resultState").textContent = `Laporan gagal dimuat lengkap (salah satu sumber data: ${error.message || "kesalahan koneksi"}). Coba lagi.`;
        return;
    }
    if (bonusResponse.error || kasbonResponse.error) {
        reportLoadError(bonusResponse.error, kasbonResponse.error);
        return;
    }

    const tentorName = (code) => state.tentors.find((tentor) => String(tentor.kode) === String(code))?.nama;
    const bonusRows = (bonusResponse.data || []).map((row) => ({ ...row, jenis: row.jenis ?? row.jenis_transaksi ?? row.jenis_kode ?? row.p_jenis, tentor_nama: tentorName(row.tentor_kode), _paid: false }));
    const uniqueRows = new Map();
    bonusRows.forEach((row) => uniqueRows.set(`bonus|${String(row.kode)}`, row));
    (kasbonResponse.data || []).forEach((row) => {
        const mapped = { ...row, jenis: 8, tentor_nama: tentorName(row.tentor_kode), _source: "kasbon", _paid: false };
        const key = `kasbon|${String(mapped.kode)}`;
        if (!uniqueRows.has(key)) uniqueRows.set(key, mapped);
    });
    const rows = sortRows([...uniqueRows.values()]);
    const periods = [...new Set(rows.map((row) => isKasbon(row) ? String(row.periode || "").slice(0, 10) : `${String(row.tanggal || "").slice(0, 7)}-01`).filter((period) => /^\d{4}-\d{2}-\d{2}$/.test(period)))];

    await Promise.all(periods.map(async (period) => {
        try {
            const { data, error } = await db.rpc("pembayaran_tentor_rekap", { p_periode: period });
            if (error) return;
            const paymentRows = parseRpcRows(data);
            rows.forEach((row) => {
                const rowPeriod = isKasbon(row) ? String(row.periode || "").slice(0, 10) : `${String(row.tanggal || "").slice(0, 7)}-01`;
                if (rowPeriod !== period) return;
                const payment = paymentRows.find((item) => String(item.tentor_kode) === String(row.tentor_kode));
                row._paid = payment?.sudah_dibayar === true || payment?.sudah_dibayar === "true";
            });
        } catch (_) {
            // Seperti alur lama, RPC perubahan tetap memeriksa status pembayaran di database.
        }
    }));
    state.rows = rows;
    render();
}

function openEdit(row) {
    if (isKasbon(row) || !canEdit(row) || isCancelled(row)) return;
    state.target = row;
    $("editCode").textContent = row.kode;
    $("editType").value = String(row.jenis);
    $("editDate").value = String(row.tanggal).slice(0, 10);
    $("editAmount").value = new Intl.NumberFormat("id-ID").format(Number(row.nominal) || 0);
    $("editNote").value = row.catatan || "";
    $("dialogMessage").textContent = "";
    $("editDialog").showModal();
}

async function saveEdit(event) {
    event.preventDefault();
    const row = state.target;
    const amount = Number($("editAmount").value.replace(/\D/g, ""));
    if (!row || isKasbon(row) || !canEdit(row) || row._paid) { $("dialogMessage").textContent = "Transaksi sudah masuk pembayaran atau tidak lagi dapat diedit."; return; }
    if (!Number.isSafeInteger(amount) || amount <= 0) { $("dialogMessage").textContent = "Nominal harus lebih besar dari Rp 0."; return; }
    if (!$("editDate").value) { $("dialogMessage").textContent = "Tanggal wajib diisi."; return; }
    const button = $("saveEdit");
    button.disabled = true;
    button.textContent = "Menyimpan…";
    try {
        const { error } = await db.rpc("tentor_bonus_update", { p_kode: row.kode, p_tanggal: $("editDate").value, p_jenis: Number($("editType").value), p_nominal: amount, p_catatan: $("editNote").value.trim() || null });
        if (error) throw error;
        $("editDialog").close();
        await loadRows();
        setMessage(`Transaksi ${row.kode} berhasil diperbarui.`, "success");
    } catch (error) { $("dialogMessage").textContent = error.message || "Transaksi tidak dapat diperbarui."; }
    finally { button.disabled = false; button.textContent = "Simpan perubahan"; }
}

async function cancelRow(code) {
    const row = state.rows.find((item) => String(item.kode) === String(code));
    if (!row || isKasbon(row) || isCancelled(row) || row._paid || Number(state.staff.level) !== 4) return;
    if (!confirm(`Batalkan transaksi ${code}?`)) return;
    try {
        const { error } = await db.rpc("tentor_bonus_cancel", { p_kode: row.kode });
        if (error) throw error;
        await loadRows();
        setMessage(`Transaksi ${row.kode} berhasil dibatalkan.`, "success");
    } catch (error) { setMessage(error.message || "Transaksi tidak dapat dibatalkan.", "error"); }
}

async function init() {
    const { data: { session }, error } = await db.auth.getSession();
    if (error) throw error;
    if (!session) { location.href = "index.html"; return; }
    const { data: staff, error: staffError } = await db.from("staff").select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (staffError) throw staffError;
    if (!staff || Number(staff.level) !== 4) { location.replace("dashboard.html"); return; }
    state.staff = staff;
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    const { data: tentors, error: tentorError } = await db.from("master_tentor").select("kode,nama").order("nama");
    if (tentorError) throw tentorError;
    state.tentors = tentors || [];
    $("teacherFilter").insertAdjacentHTML("beforeend", state.tentors.map((tentor) => `<option value="${esc(tentor.kode)}">${esc(tentor.nama || tentor.kode)}</option>`).join(""));
    $("editType").innerHTML = Object.entries(TYPES).map(([value, label]) => `<option value="${value}">${label}</option>`).join("");
    const today = todayJakarta();
    $("dateFrom").value = `${today.slice(0, 7)}-01`;
    $("dateTo").value = today;
    $("reportSection").hidden = false;
    $("loadingState").hidden = true;
    $("filterForm").addEventListener("submit", (event) => { event.preventDefault(); void loadRows(); });
    $("editForm").addEventListener("submit", saveEdit);
    $("closeDialog").addEventListener("click", () => $("editDialog").close());
    $("editAmount").addEventListener("input", (event) => { const digits = event.target.value.replace(/\D/g, ""); event.target.value = digits ? new Intl.NumberFormat("id-ID").format(Number(digits)) : ""; });
    for (const id of ["reportRows", "reportCards"]) $(id).addEventListener("click", (event) => {
        const editButton = event.target.closest("[data-edit]");
        const cancelButton = event.target.closest("[data-cancel]");
        if (editButton) { const row = state.rows.find((item) => !isKasbon(item) && String(item.kode) === editButton.dataset.edit); if (row) openEdit(row); }
        if (cancelButton) void cancelRow(cancelButton.dataset.cancel);
    });
    await loadRows();
}

init().catch((error) => {
    $("loadingState").hidden = true;
    setMessage(error.message || "Halaman laporan gagal dimuat.", "error");
});
