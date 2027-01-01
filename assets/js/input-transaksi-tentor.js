"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { staff: null, tentors: [], saving: false, kasbon: { requestId: 0, loadedKey: "", loading: false, error: "", estimate: 0, previous: 0, remaining: 0 } };
const rupiahFormatter = new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: 0
});
const TRANSACTION_TYPES = [
    { value: 2, label: "Transport", prefix: "TRP" },
    { value: 4, label: "Bonus", prefix: "BNS" },
    { value: 6, label: "Reimbursement", prefix: "RMB" },
    { value: 7, label: "Honorarium", prefix: "HNR" },
    { value: 8, label: "Kas Bon", prefix: "KSB" }
];
const MONTH_NAMES = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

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

function money(value) {
    return `Rp ${rupiahFormatter.format(Number(value) || 0)}`;
}

function selectedKasbonPeriod() {
    const month = Number($("kasbonMonth").value);
    const year = Number($("kasbonYear").value);
    if (!month || !year) return null;
    const lastDay = new Date(year, month, 0).getDate();
    return {
        start: `${year}-${String(month).padStart(2, "0")}-01`,
        end: `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`
    };
}

function selectionKey() {
    const period = selectedKasbonPeriod();
    return `${$("teacherSelect").value}|${period?.start || ""}`;
}

function getRpcRows(data, rpcName) {
    let value = data;
    if (typeof value === "string") {
        try { value = JSON.parse(value); } catch (_) { throw new Error(`Format respons ${rpcName} tidak valid.`); }
    }
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") {
        for (const key of ["items", "rows", "data", "kasbon"]) {
            if (Array.isArray(value[key])) return value[key];
        }
    }
    if (value == null) throw new Error(`RPC ${rpcName} tidak mengembalikan daftar data.`);
    throw new Error(`Format respons ${rpcName} tidak dikenali.`);
}

function setKasbonView({ loading = false, error = "" } = {}) {
    const amount = $("transactionAmount");
    const active = Number($("transactionType").value) === 8;
    $("kasbonSection").hidden = !active;
    state.kasbon.loading = loading;
    state.kasbon.error = error;
    if (!active) {
        refreshSaveButton();
        return;
    }
    if (loading) {
        $("kasbonEstimate").textContent = "Memuat…";
        $("kasbonPrevious").textContent = "Memuat…";
        $("kasbonRemaining").textContent = "Memuat…";
        $("kasbonLimitInfo").textContent = "Mengambil estimasi fee dan riwayat kas bon…";
    } else if (error) {
        $("kasbonEstimate").textContent = "Tidak tersedia";
        $("kasbonPrevious").textContent = "Tidak tersedia";
        $("kasbonRemaining").textContent = "Tidak tersedia";
        $("kasbonLimitInfo").textContent = error;
    } else if (state.kasbon.loadedKey === selectionKey()) {
        $("kasbonEstimate").textContent = money(state.kasbon.estimate);
        $("kasbonPrevious").textContent = money(state.kasbon.previous);
        $("kasbonRemaining").textContent = money(state.kasbon.remaining);
        $("kasbonLimitInfo").textContent = state.kasbon.remaining > 0
            ? `Nominal maksimal yang boleh diajukan: ${money(state.kasbon.remaining)}.`
            : "Batas kas bon periode ini sudah habis. Pengajuan tidak dapat dilakukan.";
    }
    amount.max = state.kasbon.loadedKey === selectionKey() && state.kasbon.remaining > 0 ? String(state.kasbon.remaining) : "";
    refreshSaveButton();
}

function refreshSaveButton() {
    const kasbonSelected = Number($("transactionType").value) === 8;
    const limitReady = !kasbonSelected || (state.kasbon.loadedKey === selectionKey() && !state.kasbon.loading && !state.kasbon.error && state.kasbon.remaining > 0);
    $("saveButton").disabled = state.saving || state.tentors.length === 0 || !limitReady;
}

async function loadKasbonLimit() {
    const requestId = ++state.kasbon.requestId;
    const period = selectedKasbonPeriod();
    const teacherCode = $("teacherSelect").value;
    const key = selectionKey();
    state.kasbon.loadedKey = "";
    state.kasbon.estimate = 0;
    state.kasbon.previous = 0;
    state.kasbon.remaining = 0;
    if (!teacherCode || !period) {
        setKasbonView({ loading: false, error: "Pilih tentor dan periode honor untuk memuat batas kas bon." });
        return;
    }
    setKasbonView({ loading: true });
    try {
        const [estimateResponse, kasbonResponse] = await Promise.all([
            supabaseClient.rpc("estimasi_fee_tentor_semua", { p_tanggal_awal: period.start, p_tanggal_akhir: period.end }),
            supabaseClient.rpc("tentor_kasbon_list", { p_periode: period.start, p_tentor_kode: teacherCode })
        ]);
        if (requestId !== state.kasbon.requestId || key !== selectionKey()) return;
        if (estimateResponse.error) throw estimateResponse.error;
        if (kasbonResponse.error) throw kasbonResponse.error;

        // The estimate RPC returns every active teacher; select only the current teacher after receiving all rows.
        const estimateRows = getRpcRows(estimateResponse.data, "estimasi_fee_tentor_semua");
        const estimateRow = estimateRows.find((row) => String(row.tentor_kode ?? "") === String(teacherCode));
        if (!estimateRow || !Number.isFinite(Number(estimateRow.total_estimasi_fee))) {
            throw new Error("Estimasi fee tentor terpilih tidak ditemukan.");
        }
        const kasbonRows = getRpcRows(kasbonResponse.data, "tentor_kasbon_list");
        const previous = kasbonRows.reduce((sum, row) => {
            const rawAmount = row.nominal ?? row.jumlah ?? row.nominal_kasbon;
            if (rawAmount == null || !Number.isFinite(Number(rawAmount))) {
                throw new Error("Respons daftar kas bon tidak memuat nominal yang valid.");
            }
            return sum + Math.abs(Number(rawAmount));
        }, 0);
        const estimate = Number(estimateRow.total_estimasi_fee);
        state.kasbon.estimate = estimate;
        state.kasbon.previous = previous;
        state.kasbon.remaining = estimate - previous;
        state.kasbon.loadedKey = key;
        setKasbonView();
    } catch (error) {
        if (requestId !== state.kasbon.requestId || key !== selectionKey()) return;
        console.error("Input Transaksi Tentor: batas kas bon gagal dimuat.", error?.code || "unknown");
        state.kasbon.loadedKey = "";
        setKasbonView({ error: error?.message || "Batas kas bon gagal dimuat. Coba ubah pilihan atau muat ulang halaman." });
    }
}

function initializeKasbonPeriod() {
    const today = jakartaDateParts();
    const selectedMonth = Number(today.month);
    $("kasbonMonth").replaceChildren(...MONTH_NAMES.map((name, index) => {
        const option = document.createElement("option"); option.value = String(index + 1); option.textContent = name; return option;
    }));
    const currentYear = Number(today.year);
    $("kasbonYear").replaceChildren(...Array.from({ length: 7 }, (_, index) => currentYear - 3 + index).map((year) => {
        const option = document.createElement("option"); option.value = String(year); option.textContent = String(year); return option;
    }));
    $("kasbonMonth").value = String(selectedMonth);
    $("kasbonYear").value = String(currentYear);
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
        "kode_kasbon",
        "kasbon_kode",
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
    const level = Number(state.staff?.level);
    const allowedTypes = level === 3 ? [6] : level === 4 ? TRANSACTION_TYPES.map((item) => item.value) : [];
    const type = TRANSACTION_TYPES.find((item) => item.value === Number($("transactionType").value) && allowedTypes.includes(item.value));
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
    if (type.value === 8) {
        const period = selectedKasbonPeriod();
        if (!period) return { error: "Pilih periode honor kas bon." };
        if (state.kasbon.loadedKey !== selectionKey() || state.kasbon.loading || state.kasbon.error) {
            return { error: "Batas kas bon belum siap. Tunggu data selesai dimuat atau coba muat ulang." };
        }
        if (state.kasbon.remaining <= 0) return { error: "Batas kas bon periode ini sudah habis." };
        if (amount > state.kasbon.remaining) return { error: `Nominal kas bon tidak boleh melebihi ${money(state.kasbon.remaining)}.` };
        return { type, teacherCode, date, amount, period: period.start };
    }
    return { type, teacherCode, date, amount, period: null };
}

function setSaving(isSaving) {
    state.saving = isSaving;
    $("transactionForm").querySelectorAll("input, select, textarea").forEach((field) => {
        field.disabled = isSaving || (field.id === "teacherSelect" && state.tentors.length === 0);
    });
    refreshSaveButton();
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
    const level = Number(state.staff?.level);
    if ((level === 3 && formData.type.value !== 6) || (level !== 3 && level !== 4)) {
        setMessage("Anda tidak memiliki izin untuk membuat jenis transaksi ini.", "error");
        return;
    }

    setSaving(true);
    try {
        const isKasbon = formData.type.value === 8;
        const rpcName = isKasbon ? "tentor_kasbon_create" : "tentor_bonus_create";
        const params = isKasbon
            ? { p_tentor_kode: formData.teacherCode, p_periode: formData.period, p_tanggal: formData.date, p_nominal: formData.amount, p_catatan: $("transactionNote").value.trim() || null }
            : { p_tentor_kode: formData.teacherCode, p_tanggal: formData.date, p_jenis: formData.type.value, p_nominal: formData.amount, p_catatan: $("transactionNote").value.trim() || null };
        const { data, error } = await supabaseClient.rpc(rpcName, params);
        if (error) throw error;

        const createdCode = getCreatedCode(data);
        $("transactionForm").reset();
        $("transactionType").value = "";
        initializeKasbonPeriod();
        $("transactionDate").value = "";
        $("transactionAmount").value = "";
        state.kasbon.loadedKey = "";
        state.kasbon.requestId += 1;
        $("transactionAmount").removeAttribute("max");
        $("kasbonSection").hidden = true;
        setDateBounds();
        setMessage(
            createdCode
                ? `${isKasbon ? "Kas bon" : "Transaksi"} berhasil disimpan. Kode ${isKasbon ? "kas bon" : "transaksi"}: ${createdCode}`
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

    state.staff = staff;
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    const availableTypes = Number(staff.level) === 3
        ? TRANSACTION_TYPES.filter((type) => type.value === 6)
        : TRANSACTION_TYPES;
    $("transactionType").innerHTML = '<option value="">Pilih jenis transaksi</option>' +
        availableTypes.map((type) =>
            `<option value="${type.value}">${escapeHtml(type.label)} (${type.prefix})</option>`
        ).join("");
    setDateBounds();
    initializeKasbonPeriod();
    $("transactionFormSection").hidden = false;
    $("loadingState").hidden = true;
    $("transactionForm").addEventListener("submit", submitTransaction);
    $("transactionType").addEventListener("change", () => {
        if (Number($("transactionType").value) === 8) void loadKasbonLimit();
        else { state.kasbon.requestId += 1; state.kasbon.loadedKey = ""; $("transactionAmount").removeAttribute("max"); setKasbonView(); }
    });
    $("teacherSelect").addEventListener("change", () => { if (Number($("transactionType").value) === 8) void loadKasbonLimit(); });
    $("kasbonMonth").addEventListener("change", () => { if (Number($("transactionType").value) === 8) void loadKasbonLimit(); });
    $("kasbonYear").addEventListener("change", () => { if (Number($("transactionType").value) === 8) void loadKasbonLimit(); });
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
