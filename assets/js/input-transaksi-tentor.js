"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { tentors: [], saving: false };
const rupiahFormatter = new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: 0
});
const TRANSACTION_TYPES = [
    { value: 2, label: "Transport", prefix: "TRP" },
    { value: 4, label: "Bonus", prefix: "BNS" },
    { value: 6, label: "Reimbursement", prefix: "RMB" },
    { value: 7, label: "Honorarium", prefix: "HNR" }
];

function jakartaDateParts() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(new Date())
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]));
    return parts;
}

function todayJakarta() {
    const parts = jakartaDateParts();
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function setDateBounds() {
    const today = todayJakarta();
    $("transactionDate").min = `${today.slice(0, 7)}-01`;
    $("transactionDate").max = today;
}

function setMessage(message, type = "") {
    const messageElement = $("pageMessage");
    messageElement.textContent = message;
    messageElement.className = `page-message${type ? ` ${type}` : ""}`;
}

function getErrorMessage(error) {
    const message = String(error?.message || "").trim();
    if (error?.code === "PGRST202" || error?.code === "42883" ||
        /function .* does not exist|could not find the function|schema cache/i.test(message)) {
        return "Fitur penyimpanan transaksi belum tersedia. Hubungi administrator.";
    }
    if (error?.code === "42501" || /permission denied|not allowed|akses ditolak|tidak memiliki akses|row-level security/i.test(message)) {
        return "Anda tidak memiliki izin untuk menyimpan transaksi ini.";
    }
    if (["22023", "22P02", "23514"].includes(error?.code)) {
        return "Data transaksi tidak valid. Periksa kembali jenis, tanggal, dan nominal.";
    }
    if (/nominal/i.test(message)) return "Nominal transaksi tidak valid. Pastikan nilainya lebih besar dari Rp 0.";
    if (/tanggal|date/i.test(message)) return "Tanggal transaksi tidak valid untuk periode yang dipilih.";
    if (/tentor/i.test(message)) return "Tentor tidak valid atau sudah tidak aktif. Pilih tentor aktif lalu coba lagi.";
    if (error instanceof TypeError || /failed to fetch|network/i.test(message)) {
        return "Koneksi ke layanan gagal. Periksa jaringan lalu coba lagi.";
    }
    return message || "Transaksi tidak dapat disimpan. Periksa data lalu coba lagi.";
}

function formatAmountInput(value) {
    const digits = String(value ?? "").replace(/\D/g, "");
    if (!digits) return "";
    const amount = Number(digits);
    return Number.isSafeInteger(amount) ? rupiahFormatter.format(amount) : "";
}

function parseAmountInput(value) {
    const digits = String(value ?? "").replace(/\D/g, "");
    if (!digits) return 0;
    const amount = Number(digits);
    return Number.isSafeInteger(amount) ? amount : NaN;
}

function getCreatedCode(data) {
    if (typeof data === "string" && data.trim()) return data.trim();
    const result = Array.isArray(data) ? data[0] : data;
    if (!result || typeof result !== "object") return null;
    for (const key of [
        "kode",
        "kode_transaksi",
        "transaksi_kode",
        "tentor_bonus_kode",
        "kode_tentor_bonus",
        "kode_bonus",
        "bonus_kode",
        "refno"
    ]) {
        if (result[key] != null && String(result[key]).trim()) return String(result[key]).trim();
    }
    const codeField = Object.entries(result).find(([key, value]) =>
        /(?:^|_)(?:kode|code|refno)(?:_|$)/i.test(key) &&
        typeof value === "string" && value.trim());
    if (codeField) return codeField[1].trim();
    return null;
}

async function loadTentors() {
    const { data, error } = await supabaseClient
        .from("master_tentor")
        .select("kode,nama,aktif")
        .eq("aktif", true)
        .order("nama", { ascending: true });
    if (error) throw error;

    state.tentors = data || [];
    $("teacherSelect").innerHTML = state.tentors.length
        ? '<option value="">Pilih tentor</option>' +
            state.tentors.map((tentor) =>
                `<option value="${escapeHtml(tentor.kode)}">${escapeHtml(tentor.nama || tentor.kode)} (${escapeHtml(tentor.kode)})</option>`
            ).join("")
        : '<option value="">Tidak ada tentor aktif</option>';
    $("teacherSelect").disabled = state.tentors.length === 0;
    $("saveButton").disabled = state.tentors.length === 0;
    if (!state.tentors.length) {
        setMessage("Belum ada tentor aktif yang dapat dipilih.", "error");
    }
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function validateForm() {
    const type = TRANSACTION_TYPES.find((item) => item.value === Number($("transactionType").value));
    const teacherCode = $("teacherSelect").value;
    const date = $("transactionDate").value;
    const amount = parseAmountInput($("transactionAmount").value);
    const firstOfMonth = `${todayJakarta().slice(0, 7)}-01`;

    if (!type) return { error: "Pilih jenis transaksi." };
    if (!state.tentors.some((tentor) => String(tentor.kode) === teacherCode)) {
        return { error: "Pilih tentor aktif dari daftar." };
    }
    if (!date) return { error: "Tanggal transaksi wajib diisi." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < firstOfMonth || date > todayJakarta()) {
        return { error: "Tanggal harus mulai tanggal 1 bulan berjalan sampai hari ini." };
    }
    const [year, month, day] = date.split("-").map(Number);
    if (new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) !== date) {
        return { error: "Tanggal transaksi tidak valid." };
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
        return { error: "Nominal harus lebih besar dari Rp 0." };
    }
    return { type, teacherCode, date, amount };
}

function setSaving(isSaving) {
    state.saving = isSaving;
    $("transactionForm").querySelectorAll("input, select, textarea").forEach((field) => {
        field.disabled = isSaving || (field.id === "teacherSelect" && state.tentors.length === 0);
    });
    $("saveButton").disabled = isSaving || state.tentors.length === 0;
    $("saveButton").textContent = isSaving ? "Menyimpan..." : "Simpan Transaksi";
    $("savingState").hidden = !isSaving;
}

async function submitTransaction(event) {
    event.preventDefault();
    if (state.saving) return;
    setMessage("");
    setDateBounds();

    const formData = validateForm();
    if (formData.error) {
        setMessage(formData.error, "error");
        return;
    }

    setSaving(true);
    try {
        const { data, error } = await supabaseClient.rpc("tentor_bonus_create", {
            p_tentor_kode: formData.teacherCode,
            p_tanggal: formData.date,
            p_jenis: formData.type.value,
            p_nominal: formData.amount,
            p_catatan: $("transactionNote").value.trim() || null
        });
        if (error) throw error;

        const createdCode = getCreatedCode(data);
        $("transactionForm").reset();
        $("transactionDate").value = "";
        $("transactionAmount").value = "";
        setDateBounds();
        setMessage(
            createdCode
                ? `Transaksi berhasil disimpan. Kode transaksi: ${createdCode}`
                : "Transaksi berhasil disimpan.",
            "success"
        );
    } catch (error) {
        console.error("Input Transaksi Tentor: penyimpanan gagal.", error?.code || "unknown");
        setMessage(getErrorMessage(error), "error");
    } finally {
        setSaving(false);
    }
}

async function initialize() {
    $("saveButton").disabled = true;
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) {
        window.location.href = "index.html";
        return;
    }

    const { data: staff, error: staffError } = await supabaseClient
        .from("staff")
        .select("kode,nama,email,level")
        .eq("email", session.user.email)
        .maybeSingle();
    if (staffError) throw staffError;
    if (!staff || ![3, 4].includes(Number(staff.level))) {
        window.location.replace("dashboard.html");
        return;
    }

    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    $("transactionType").innerHTML = '<option value="">Pilih jenis transaksi</option>' +
        TRANSACTION_TYPES.map((type) =>
            `<option value="${type.value}">${escapeHtml(type.label)} (${type.prefix})</option>`
        ).join("");
    setDateBounds();
    $("transactionFormSection").hidden = false;
    $("loadingState").hidden = true;
    $("transactionForm").addEventListener("submit", submitTransaction);
    $("transactionAmount").addEventListener("input", (event) => {
        event.target.value = formatAmountInput(event.target.value);
    });
    await loadTentors();
}

initialize().catch((error) => {
    console.error("Input Transaksi Tentor: halaman tidak dapat dimuat.", error?.code || "unknown");
    $("loadingState").hidden = true;
    setMessage(getErrorMessage(error), "error");
});
