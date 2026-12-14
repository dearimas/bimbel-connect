"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const rupiah = new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
});
const dateFormatter = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta"
});
const state = { requestId: 0 };

function escapeHtml(value) {
    return String(value ?? "—").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function currentJakartaMonth() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit"
    }).formatToParts(new Date())
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}`;
}

function formatMoney(value) {
    if (value == null || value === "") return "—";
    const amount = Number(value);
    return Number.isFinite(amount) ? rupiah.format(amount) : "—";
}

function formatDeduction(value) {
    if (value == null || value === "") return "—";
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "—";
    return rupiah.format(amount === 0 ? 0 : -Math.abs(amount));
}

function formatDate(value) {
    if (value == null || value === "") return "—";
    const datePart = String(value).slice(0, 10);
    const date = new Date(`${datePart}T12:00:00+07:00`);
    return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

function parseResponse(data) {
    if (typeof data === "string") {
        try {
            data = JSON.parse(data);
        } catch {
            throw new Error("Format data RPC tidak sesuai.");
        }
    }

    if (!data || typeof data !== "object" || Array.isArray(data) ||
        !data.ringkasan || typeof data.ringkasan !== "object" ||
        !Array.isArray(data.transaksi) ||
        !Object.prototype.hasOwnProperty.call(data, "pembayaran") ||
        (data.pembayaran != null &&
            (typeof data.pembayaran !== "object" || Array.isArray(data.pembayaran)))) {
        throw new Error("Format data RPC tidak sesuai.");
    }

    if (data.transaksi.some((transaction) =>
        !transaction || typeof transaction !== "object" || Array.isArray(transaction))) {
        throw new Error("Format riwayat transaksi tidak sesuai.");
    }

    return data;
}

function isKasbonType(transaction) {
    const typeFields = [
        "jenis_transaksi",
        "jenis_transaksi_kode",
        "jenis_transaksi_id",
        "jenis_id",
        "jenis_kode",
        "jenis"
    ];
    return typeFields.some((field) => String(transaction[field] ?? "").trim() === "3") ||
        /^kas\s*bon$/i.test(String(transaction.jenis_nama ?? "").trim());
}

function showError(message) {
    $("loadingState").hidden = true;
    $("financeContent").hidden = true;
    $("pageMessage").textContent = message;
    $("retryButton").hidden = false;
}

function renderSummary(summary) {
    $("summaryKbm").textContent = formatMoney(summary.kbm);
    $("summaryTransport").textContent = formatMoney(summary.transport);
    $("summaryBonus").textContent = formatMoney(summary.bonus);
    $("summaryReimbursement").textContent = formatMoney(summary.reimbursement);
    $("summaryHonorarium").textContent = formatMoney(summary.honorarium);
    $("summaryKasbon").textContent = formatDeduction(summary.kasbon);
    $("summaryTotalHak").textContent = formatMoney(summary.total_hak);
    $("summaryTotalBersih").textContent = formatMoney(summary.total_bersih);
}

function firstValue(record, fields) {
    for (const field of fields) {
        if (record[field] != null && record[field] !== "") return record[field];
    }
    return null;
}

function renderPayment(payment) {
    const isPaid = payment != null;
    $("paymentStatus").textContent = isPaid ? "Sudah Dibayar" : "Belum Dibayar";
    $("paymentStatus").classList.toggle("empty", !isPaid);
    $("unpaidMessage").hidden = isPaid;
    $("paymentDetails").hidden = !isPaid;

    if (!isPaid) return;

    $("paymentCode").textContent = firstValue(payment, [
        "kode",
        "pembayaran_kode",
        "kode_pembayaran"
    ]) ?? "—";
    $("paymentDate").textContent = formatDate(firstValue(payment, [
        "tanggal_bayar",
        "tanggal_pembayaran",
        "tanggal"
    ]));
    $("paymentAmount").textContent = formatMoney(payment.nominal_transfer);
}

function renderTransactions(transactions) {
    const rows = transactions.filter((transaction) => !isKasbonType(transaction));
    const hasRows = rows.length > 0;
    $("emptyState").hidden = hasRows;
    $("desktopTableWrap").hidden = !hasRows;
    $("transactionCards").hidden = !hasRows;

    if (!hasRows) {
        $("transactionBody").innerHTML = "";
        $("transactionCards").innerHTML = "";
        return;
    }

    $("transactionBody").innerHTML = rows.map((transaction) => `
        <tr>
            <td>${escapeHtml(formatDate(transaction.tanggal))}</td>
            <td>${escapeHtml(transaction.jenis_nama)}</td>
            <td>${escapeHtml(transaction.referensi)}</td>
            <td>${escapeHtml(transaction.catatan)}</td>
            <td>${escapeHtml(formatMoney(transaction.nominal))}</td>
        </tr>
    `).join("");

    $("transactionCards").innerHTML = rows.map((transaction) => `
        <article class="transaction-card">
            <header>
                <h3>${escapeHtml(transaction.jenis_nama)}</h3>
                <span class="transaction-amount">${escapeHtml(formatMoney(transaction.nominal))}</span>
            </header>
            <dl>
                <div><dt>Tanggal</dt><dd>${escapeHtml(formatDate(transaction.tanggal))}</dd></div>
                <div><dt>Referensi</dt><dd>${escapeHtml(transaction.referensi)}</dd></div>
                <div><dt>Keterangan</dt><dd>${escapeHtml(transaction.catatan)}</dd></div>
            </dl>
        </article>
    `).join("");
}

function render(data) {
    renderSummary(data.ringkasan);
    renderPayment(data.pembayaran);
    renderTransactions(data.transaksi);
    $("pageMessage").textContent = "";
    $("retryButton").hidden = true;
    $("loadingState").hidden = true;
    $("financeContent").hidden = false;
}

async function loadPeriod() {
    const period = $("periodInput").value;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
        state.requestId += 1;
        showError("Pilih bulan dan tahun yang valid.");
        return;
    }

    const requestId = ++state.requestId;
    $("pageMessage").textContent = "";
    $("retryButton").hidden = true;
    $("financeContent").hidden = true;
    $("loadingState").textContent = "Memuat data keuangan...";
    $("loadingState").hidden = false;

    try {
        const { data, error } = await supabaseClient.rpc(
            "keuangan_tentor_saya",
            { p_periode: `${period}-01` }
        );
        if (error) throw error;

        const response = parseResponse(data);
        if (requestId === state.requestId) render(response);
    } catch (error) {
        console.error("Keuangan Saya: data tidak dapat dimuat.", error?.code || "unknown");
        if (requestId === state.requestId) {
            showError("Data keuangan tidak dapat dimuat. Periksa koneksi lalu coba lagi.");
        }
    }
}

async function init() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) {
        window.location.href = "index.html";
        return;
    }

    const { data: staff, error: staffError } = await supabaseClient
        .from("staff")
        .select("level")
        .eq("email", session.user.email)
        .maybeSingle();
    if (staffError) throw staffError;

    $("loadingState").hidden = true;
    if (!staff || Number(staff.level) !== 2) {
        $("pageMessage").textContent = "Halaman ini hanya tersedia untuk tentor.";
        return;
    }

    $("periodFilter").hidden = false;
    if (!$("periodInput").value) $("periodInput").value = currentJakartaMonth();
    await loadPeriod();
}

function handleInitError(error) {
    console.error("Keuangan Saya: sesi atau akses tidak dapat diverifikasi.", error?.code || "unknown");
    showError("Sesi atau akses tidak dapat diverifikasi. Muat ulang halaman atau masuk kembali.");
}

$("periodInput").addEventListener("change", loadPeriod);
$("retryButton").addEventListener("click", () => {
    if ($("periodInput").value) {
        void loadPeriod();
        return;
    }
    void init().catch(handleInitError);
});

init().catch(handleInitError);
