"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { staff: null, rows: [], period: null, paymentTarget: null, loadingId: 0, saving: false };
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });

function todayJakarta() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date()).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function formatDate(value) {
    if (!value) return "—";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00+07:00`);
    return Number.isNaN(date.getTime()) ? String(value) : dateFormatter.format(date);
}

function formatMoney(value) {
    return rupiah.format(Number(value) || 0);
}

function getRows(data) {
    if (data == null) return [];
    if (typeof data === "string") {
        try { data = JSON.parse(data); }
        catch { throw new Error("Format data RPC pembayaran_tentor_rekap tidak sesuai."); }
    }
    if (Array.isArray(data)) return data;
    if (data && typeof data === "object") {
        for (const key of ["items", "tentor", "rows", "data"]) {
            if (Array.isArray(data[key])) return data[key];
        }
    }
    throw new Error("Format data RPC pembayaran_tentor_rekap tidak sesuai.");
}

function normalizeRow(row) {
    let nestedAccount = row.rekening_default;
    if (typeof nestedAccount === "string") {
        try { nestedAccount = JSON.parse(nestedAccount); } catch { nestedAccount = null; }
    }
    const accountSources = [nestedAccount, row.master_tentor, row.tentor, row].filter((value) => value && typeof value === "object");
    const accountValue = (key) => {
        for (const source of accountSources) {
            const value = source[key];
            if (value != null && String(value).trim() !== "") return String(value).trim();
        }
        return null;
    };
    const rekeningDefault = {
        no_rekening: accountValue("no_rekening"),
        bank_rekening: accountValue("bank_rekening"),
        nama_rekening: accountValue("nama_rekening")
    };
    return {
        tentor_kode: row.tentor_kode,
        tentor_nama: row.tentor_nama || row.tentor_kode || "—",
        total_hak: Number(row.total_hak) || 0,
        total_kasbon: Number(row.total_kasbon) || 0,
        nominal_transfer: Number(row.nominal_transfer) || 0,
        sudah_dibayar: row.sudah_dibayar === true || row.sudah_dibayar === "true",
        pembayaran_kode: row.pembayaran_kode || null,
        tanggal_bayar: row.tanggal_bayar || null,
        nominal_transfer_tersimpan: row.nominal_transfer_tersimpan == null
            ? null
            : Number(row.nominal_transfer_tersimpan) || 0,
        metode_pembayaran: row.metode_pembayaran || null,
        no_rekening: rekeningDefault.no_rekening,
        bank_rekening: rekeningDefault.bank_rekening,
        nama_rekening: rekeningDefault.nama_rekening,
        rekening_default: rekeningDefault,
        jumlah_kbm: Number(row.jumlah_kbm) || 0,
        total_fee_kbm: row.total_fee_kbm == null ? null : Number(row.total_fee_kbm) || 0,
        jumlah_transport: Number(row.jumlah_transport) || 0,
        total_transport: row.total_transport == null ? null : Number(row.total_transport) || 0,
        jumlah_bonus: Number(row.jumlah_bonus) || 0,
        total_bonus: row.total_bonus == null ? null : Number(row.total_bonus) || 0,
        jumlah_reimbursement: Number(row.jumlah_reimbursement) || 0,
        total_reimbursement: row.total_reimbursement == null ? null : Number(row.total_reimbursement) || 0,
        jumlah_honorarium: Number(row.jumlah_honorarium) || 0,
        total_honorarium: row.total_honorarium == null ? null : Number(row.total_honorarium) || 0,
        jumlah_kompensasi: Number(row.jumlah_kompensasi) || 0,
        total_kompensasi: row.total_kompensasi == null ? null : Number(row.total_kompensasi) || 0,
        rincian_lainnya: Array.isArray(row.rincian_lainnya) ? row.rincian_lainnya : []
    };
}

function transferForRow(row) {
    return row.sudah_dibayar && row.nominal_transfer_tersimpan != null
        ? row.nominal_transfer_tersimpan
        : row.nominal_transfer;
}

function paymentStatusMarkup(row) {
    if (!row.sudah_dibayar) return '<span class="status-pill empty">Belum Dibayar</span>';
    return `<span class="status-pill">Sudah Dibayar</span><small>${escapeHtml(row.pembayaran_kode || "Kode transaksi tidak tersedia")}</small><small>${escapeHtml(formatDate(row.tanggal_bayar))}</small>`;
}

function renderRows() {
    const rows = state.rows;
    const hasRows = rows.length > 0;
    $("listState").hidden = hasRows;
    $("listState").textContent = hasRows ? "" : "Belum ada data tentor untuk periode ini.";
    $("feeCards").hidden = !hasRows;
    if (!hasRows) {
        $("feeCards").innerHTML = "";
        return;
    }

    $("feeTableBody").innerHTML = rows.map((row) => `<tr>
        <td>${escapeHtml(row.tentor_nama)}</td>
        <td>${escapeHtml(row.tentor_kode || "—")}</td>
        <td class="currency-cell">${formatMoney(row.total_hak)}</td>
        <td class="currency-cell">${formatMoney(row.total_kasbon)}</td>
        <td class="currency-cell">${formatMoney(transferForRow(row))}</td>
        <td><div class="fee-status">${paymentStatusMarkup(row)}</div></td>
        <td>${row.sudah_dibayar ? "—" : `<button class="primary-button fee-pay-button" type="button" data-pay-code="${escapeHtml(row.tentor_kode)}">Bayar</button>`}</td>
    </tr>`).join("");

    $("feeCards").innerHTML = rows.map((row) => `<article class="fee-card">
        <h3>${escapeHtml(row.tentor_nama)} <span class="cell-secondary">(${escapeHtml(row.tentor_kode || "—")})</span></h3>
        <dl><dt>Total hak</dt><dd>${formatMoney(row.total_hak)}</dd><dt>Total kas bon</dt><dd>${formatMoney(row.total_kasbon)}</dd><dt>Nominal transfer</dt><dd>${formatMoney(transferForRow(row))}</dd></dl>
        <div class="fee-card-status fee-status">${paymentStatusMarkup(row)}</div>
        ${row.sudah_dibayar ? "" : `<button class="primary-button fee-pay-button" type="button" data-pay-code="${escapeHtml(row.tentor_kode)}">Bayar</button>`}
    </article>`).join("");
}

function renderDetailedFeeCards() {
    const detailRow = (count, label, total, deduction = false) => `<div><dt>${escapeHtml(label)}${count == null ? "" : ` (${Number(count) || 0})`}</dt><dd>${total == null ? "Rincian belum tersedia" : `${deduction && Number(total) > 0 ? "-" : ""}${formatMoney(Math.abs(Number(total)))}`}</dd></div>`;
    $("feeCards").innerHTML = state.rows.map((row) => {
        const otherRows = (row.rincian_lainnya || []).map((item) => detailRow(item.jumlah, item.label || item.jenis_nama || "Hak lainnya", item.total)).join("");
        const paidDetail = row.sudah_dibayar
            ? `<div class="fee-card-payment"><strong>SUDAH DIBAYAR</strong><p>Tanggal: ${escapeHtml(formatDate(row.tanggal_bayar))}</p><p>Metode: ${escapeHtml((row.metode_pembayaran || "Tidak tersedia").toUpperCase())}</p><p>Nominal dibayarkan: ${formatMoney(transferForRow(row))}</p>${row.metode_pembayaran === "transfer" ? `<p class="payment-account">${escapeHtml(row.bank_rekening || "Bank tidak tersedia")} · ${escapeHtml(row.no_rekening || "Nomor rekening tidak tersedia")} · a.n. ${escapeHtml(row.nama_rekening || "Nama pemilik tidak tersedia")}</p>` : ""}</div>`
            : '<div class="fee-card-payment"><strong>BELUM DIBAYAR</strong></div>';
        return `<article class="fee-card"><h3>${escapeHtml(row.tentor_nama)} <span class="cell-secondary">(${escapeHtml(row.tentor_kode || "â€”")})</span></h3><p class="fee-card-period">Periode: ${escapeHtml(formatPeriod(state.period))}</p><dl class="fee-card-details">${detailRow(row.jumlah_kbm, "Fee KBM", row.total_fee_kbm)}${detailRow(row.jumlah_transport, "Transport", row.total_transport)}${detailRow(row.jumlah_bonus, "Bonus", row.total_bonus)}${detailRow(row.jumlah_reimbursement, "Reimbursement", row.total_reimbursement)}${detailRow(row.jumlah_honorarium, "Honorarium", row.total_honorarium)}${detailRow(row.jumlah_kompensasi, "Kompensasi Jam Kosong", row.total_kompensasi)}${otherRows}${detailRow(null, "Total hak", row.total_hak)}${detailRow(null, "Kas bon", row.total_kasbon, true)}<div class="fee-card-total"><dt>TOTAL BAYAR</dt><dd>${formatMoney(transferForRow(row))}</dd></div></dl>${paidDetail}${row.sudah_dibayar ? "" : `<button class="primary-button fee-pay-button" type="button" data-pay-code="${escapeHtml(row.tentor_kode)}">Bayar</button>`}</article>`;
    }).join("");
}

function updateSummary() {
    const totals = state.rows.reduce((sum, row) => ({
        hak: sum.hak + row.total_hak,
        kasbon: sum.kasbon + row.total_kasbon,
        transfer: sum.transfer + transferForRow(row)
    }), { hak: 0, kasbon: 0, transfer: 0 });
    $("totalHak").textContent = formatMoney(totals.hak);
    $("totalKasbon").textContent = formatMoney(totals.kasbon);
    $("totalTransfer").textContent = formatMoney(totals.transfer);
}

async function loadRekap(period) {
    const requestId = ++state.loadingId;
    state.period = period;
    state.rows = [];
    updateSummary();
    $("pageMessage").textContent = "";
    $("periodLabel").textContent = `Periode ${formatPeriod(period)}`;
    $("listState").hidden = false;
    $("listState").textContent = "Memuat rekap pembayaran...";
    $("desktopTableWrap").hidden = true;
    $("feeCards").hidden = true;
    $("showPeriodButton").disabled = true;

    try {
        const { data, error } = await supabaseClient.rpc("pembayaran_tentor_rekap", { p_periode: period });
        if (error) throw error;
        if (requestId !== state.loadingId) return;
        state.rows = getRows(data).map(normalizeRow);
        updateSummary();
        renderRows();
        renderDetailedFeeCards();
        return true;
    } catch (error) {
        if (requestId !== state.loadingId) return;
        $("listState").hidden = false;
        $("listState").textContent = `Rekap gagal dimuat: ${error.message || "Terjadi kesalahan pada RPC."}`;
        $("pageMessage").textContent = "Periksa koneksi dan akses RPC pembayaran_tentor_rekap, lalu coba lagi.";
        return false;
    } finally {
        if (requestId === state.loadingId) $("showPeriodButton").disabled = false;
    }
}

function formatPeriod(period) {
    const [year, month] = period.split("-").map(Number);
    return new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "Asia/Jakarta" })
        .format(new Date(Date.UTC(year, month - 1, 1, 12)));
}

function openPaymentDialog(tentorKode) {
    const row = state.rows.find((item) => String(item.tentor_kode) === String(tentorKode));
    if (!row || row.sudah_dibayar || state.saving) return;
    state.paymentTarget = row;
    $("paymentForm").reset();
    $("paymentDate").value = todayJakarta();
    $("paymentMethod").value = "";
    $("paymentAmount").value = formatMoney(row.nominal_transfer);
    $("paymentAccountNumber").value = row.rekening_default.no_rekening || "";
    $("paymentBank").value = row.rekening_default.bank_rekening || "";
    $("paymentAccountName").value = row.rekening_default.nama_rekening || "";
    updateTransferFields();
    $("paymentSummary").innerHTML = `
        <div><span>Nama tentor</span><strong>${escapeHtml(row.tentor_nama)}</strong></div>
        <div><span>Periode</span><strong>${escapeHtml(formatPeriod(state.period))}</strong></div>
        <div><span>Total hak</span><strong>${formatMoney(row.total_hak)}</strong></div>
        <div><span>Total kas bon</span><strong>${formatMoney(row.total_kasbon)}</strong></div>
        <div><span>Nominal transfer</span><strong>${formatMoney(row.nominal_transfer)}</strong></div>`;
    $("paymentMessage").textContent = "";
    $("paymentDialog").showModal();
}

async function submitPayment(event) {
    event.preventDefault();
    const row = state.paymentTarget;
    const tanggalBayar = $("paymentDate").value;
    const metode = $("paymentMethod").value;
    if (!row || row.sudah_dibayar || state.saving) return;
    if (!tanggalBayar || !["tunai", "transfer"].includes(metode)) {
        $("paymentMessage").textContent = "Tanggal dan metode pembayaran wajib dipilih.";
        return;
    }
    if (metode === "transfer" && ["paymentAccountNumber", "paymentBank", "paymentAccountName"].some((id) => !$(id).value.trim())) {
        $("paymentMessage").textContent = "Nomor rekening, nama bank, dan atas nama wajib diisi untuk transfer.";
        return;
    }

    state.saving = true;
    $("confirmPaymentButton").disabled = true;
    $("cancelPaymentButton").disabled = true;
    $("closePaymentDialog").disabled = true;
    $("confirmPaymentButton").textContent = "Menyimpan...";
    $("paymentMessage").textContent = "";
    try {
        const { error } = await supabaseClient.rpc("pembayaran_tentor_create", {
            p_tentor_kode: row.tentor_kode,
            p_periode: state.period,
            p_tanggal_bayar: tanggalBayar,
            p_metode_pembayaran: metode,
            p_no_rekening: metode === "transfer" ? $("paymentAccountNumber").value.trim() : null,
            p_bank_rekening: metode === "transfer" ? $("paymentBank").value.trim() : null,
            p_nama_rekening: metode === "transfer" ? $("paymentAccountName").value.trim() : null,
            p_catatan: $("paymentNote").value.trim() || null
        });
        if (error) throw error;
        $("paymentDialog").close();
        const reloaded = await loadRekap(state.period);
        if (reloaded) $("pageMessage").textContent = `Pembayaran fee untuk ${row.tentor_nama} berhasil dicatat.`;
    } catch (error) {
        $("paymentMessage").textContent = `Pembayaran gagal disimpan: ${error.message || "Terjadi kesalahan pada RPC."}`;
    } finally {
        state.saving = false;
        $("confirmPaymentButton").disabled = false;
        $("cancelPaymentButton").disabled = false;
        $("closePaymentDialog").disabled = false;
        $("confirmPaymentButton").textContent = "Konfirmasi Bayar";
    }
}

function bindEvents() {
    $("periodForm").addEventListener("submit", (event) => {
        event.preventDefault();
        const month = $("periodInput").value;
        if (!/^\d{4}-\d{2}$/.test(month)) return;
        void loadRekap(`${month}-01`);
    });
    $("feeTableBody").addEventListener("click", (event) => {
        const button = event.target.closest("[data-pay-code]");
        if (button) openPaymentDialog(button.dataset.payCode);
    });
    $("feeCards").addEventListener("click", (event) => {
        const button = event.target.closest("[data-pay-code]");
        if (button) openPaymentDialog(button.dataset.payCode);
    });
    $("paymentForm").addEventListener("submit", submitPayment);
    $("paymentMethod").addEventListener("change", updateTransferFields);
    $("paymentDialog").addEventListener("cancel", (event) => { if (state.saving) event.preventDefault(); });
    $("cancelPaymentButton").addEventListener("click", () => $("paymentDialog").close());
    $("closePaymentDialog").addEventListener("click", () => $("paymentDialog").close());
}

function updateTransferFields() {
    const isTransfer = $("paymentMethod").value === "transfer";
    $("transferAccountFields").hidden = !isTransfer;
    const account = state.paymentTarget?.rekening_default || {};
    const accountValues = {
        accountInfoNumber: String(account.no_rekening || "").trim(),
        accountInfoBank: String(account.bank_rekening || "").trim(),
        accountInfoName: String(account.nama_rekening || "").trim()
    };
    Object.entries(accountValues).forEach(([id, value]) => { $(id).textContent = value || "Belum tersedia"; });
    $("accountInfoWarning").hidden = !isTransfer || Object.values(accountValues).every(Boolean);
    ["paymentAccountNumber", "paymentBank", "paymentAccountName"].forEach((id) => { $(id).required = isTransfer; });
}

async function initialize() {
    $("showPeriodButton").disabled = true;
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) {
        window.location.href = "index.html";
        return;
    }

    const { data: staff, error } = await supabaseClient.from("staff")
        .select("kode,nama,email,level")
        .eq("email", session.user.email)
        .maybeSingle();
    if (error) throw error;
    if (!staff || Number(staff.level) !== 4) {
        window.location.replace("dashboard.html");
        return;
    }

    state.staff = staff;
    document.body.hidden = false;
    bindEvents();
    const today = todayJakarta();
    const period = `${today.slice(0, 7)}-01`;
    $("periodInput").value = today.slice(0, 7);
    await loadRekap(period);
}

initialize().catch((error) => {
    document.body.hidden = false;
    $("listState").textContent = "Halaman Pembayaran Fee tidak dapat dimuat.";
    $("pageMessage").textContent = error.message || "Periksa sesi login dan data staff Anda.";
    console.error("Gagal memuat halaman Pembayaran Fee:", error);
});
