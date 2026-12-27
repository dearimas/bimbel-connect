"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const state = { staff: null, tentors: [], preview: null, previewKey: "", previewRequestId: 0, validPreviewRequestId: null, generating: false };

function escapeHtml(value) {
    return String(value ?? "-").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function setMessage(message, type = "") {
    $("pageMessage").textContent = message;
    $("pageMessage").className = `page-message${type ? ` ${type}` : ""}`;
}

function selectedPeriod() {
    const month = Number($("month").value);
    const year = Number($("year").value);
    const monthPart = String(month).padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();
    return {
        start: `${year}-${monthPart}-01`,
        end: `${year}-${monthPart}-${String(lastDay).padStart(2, "0")}`,
        label: new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1))
    };
}

function currentPreviewKey(period = selectedPeriod(), teacherCode = $("teacherSelect").value) {
    return `${period.start}|${teacherCode}`;
}

function invalidatePreview() {
    state.previewRequestId += 1;
    state.preview = null;
    state.previewKey = "";
    state.validPreviewRequestId = null;
    $("generateButton").disabled = true;
    $("generateResult").hidden = true;
    $("previewTotal").textContent = currency.format(0);
    $("previewPeriod").textContent = "Pilihan berubah. Tampilkan kembali preview sebelum generate.";
    $("previewContainer").textContent = "Preview perlu dimuat kembali untuk pilihan saat ini.";
}

function parseRpcData(data) {
    if (typeof data === "string") {
        try { return JSON.parse(data); } catch (_) { return data; }
    }
    return data;
}

function rowsOf(teacher) {
    return Array.isArray(teacher?.items) ? teacher.items : [];
}

function renderPreview(teacher, period, requestId, requestKey) {
    if (requestId !== state.previewRequestId || requestKey !== currentPreviewKey()) return;
    const rows = rowsOf(teacher);
    const total = Number(teacher.total_estimasi_fee ?? rows.reduce((sum, row) => sum + Number(row.estimasi_fee || 0), 0));
    $("previewTotal").textContent = currency.format(total);
    $("previewPeriod").textContent = `${period.label} · ${teacher.tentor || teacher.nama || "Tentor"} (${teacher.tentor_kode || teacher.kode || ""})`;
    $("previewContainer").innerHTML = rows.length
        ? `<div class="preview-table-wrap"><table><thead><tr><th>Tanggal</th><th>Kategori</th><th>Referensi</th><th>Keterangan</th><th class="amount">Estimasi</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml(row.tanggal || "-")}</td><td>${escapeHtml(row.jenis_bimbingan || row.tipe_data || "KBM")}</td><td>${escapeHtml(row.kode || row.kbm_kode || "-")}</td><td>${escapeHtml(row.catatan || row.keterangan || row.materi || row.kelompok_belajar || "-")}</td><td class="amount">${currency.format(Number(row.estimasi_fee || 0))}</td></tr>`).join("")}</tbody></table></div>`
        : '<div class="preview-empty">Belum ada transaksi estimasi untuk tentor dan periode ini.</div>';
    state.preview = teacher;
    state.previewKey = requestKey;
    state.validPreviewRequestId = requestId;
    $("generateButton").disabled = false;
}

async function loadPreview(event) {
    if (event) event.preventDefault();
    const requestId = ++state.previewRequestId;
    setMessage("");
    state.preview = null;
    state.previewKey = "";
    state.validPreviewRequestId = null;
    $("generateButton").disabled = true;
    $("generateResult").hidden = true;
    $("previewContainer").textContent = "Memuat preview estimasi...";
    $("previewTotal").textContent = currency.format(0);
    const teacherCode = $("teacherSelect").value;
    if (!teacherCode) {
        $("previewContainer").textContent = "Pilih tentor aktif terlebih dahulu.";
        return;
    }
    const period = selectedPeriod();
    const requestKey = currentPreviewKey(period, teacherCode);
    try {
        const { data, error } = await db.rpc("estimasi_fee_tentor_semua", {
            p_tanggal_awal: period.start,
            p_tanggal_akhir: period.end
        });
        if (requestId !== state.previewRequestId) return;
        if (error) throw error;
        if (requestKey !== currentPreviewKey()) return;
        const result = parseRpcData(data);
        const teachers = Array.isArray(result) ? result : Array.isArray(result?.data) ? result.data : [];
        const selectedTeacher = teachers.find((teacher) => String(teacher.tentor_kode ?? teacher.kode ?? "") === String(teacherCode));
        if (!selectedTeacher) {
            $("previewContainer").textContent = "Data tentor terpilih tidak ditemukan pada hasil RPC estimasi.";
            return;
        }
        renderPreview(selectedTeacher, period, requestId, requestKey);
    } catch (error) {
        if (requestId !== state.previewRequestId || requestKey !== currentPreviewKey()) return;
        $("previewContainer").textContent = "Preview estimasi gagal dimuat.";
        setMessage(error?.message || "Preview estimasi gagal dimuat.", "error");
    }
}

function setResultValue(id, value) {
    $(id).textContent = value == null ? "0" : String(value);
}

function renderGenerateResult(data, teacher, period) {
    const result = parseRpcData(data);
    const payload = Array.isArray(result) ? (result[0] || {}) : (result?.result || result || {});
    $("generateResultMessage").textContent = `Generate fee ${teacher.nama || teacher.kode} untuk periode ${period.label} selesai.`;
    setResultValue("resultDeleted", payload.jumlah_dihapus);
    setResultValue("resultKbm", payload.jumlah_kbm);
    setResultValue("resultBonus", payload.jumlah_bonus);
    setResultValue("resultKasbon", payload.jumlah_kasbon);
    $("resultTotal").textContent = currency.format(Number(payload.total_dibuat) || 0);
    $("generateResult").hidden = false;
}

async function generateFee() {
    const teacherCode = $("teacherSelect").value;
    const period = selectedPeriod();
    if (!teacherCode || !state.preview || state.previewKey !== currentPreviewKey() || state.validPreviewRequestId !== state.previewRequestId || state.generating) {
        setMessage("Tampilkan kembali preview untuk periode dan tentor yang dipilih sebelum generate.", "error");
        return;
    }
    const teacher = state.tentors.find((item) => String(item.kode) === String(teacherCode));
    const confirmed = window.confirm(`Generate fee untuk ${teacher?.nama || teacherCode} periode ${period.label}? Proses ini akan menjalankan RPC generate saldo tentor.`);
    if (!confirmed) return;

    state.generating = true;
    $("generateButton").disabled = true;
    $("generateButton").textContent = "Memproses...";
    setMessage("");
    try {
        const { data, error } = await db.rpc("generate_saldo_tentor_periode", {
            p_tentor_kode: teacherCode,
            p_periode: period.start
        });
        if (error) throw error;
        renderGenerateResult(data, teacher, period);
        setMessage("Generate fee berhasil.", "success");
    } catch (error) {
        setMessage(error?.message || "Generate fee gagal diproses.", "error");
    } finally {
        state.generating = false;
        $("generateButton").disabled = state.previewKey !== currentPreviewKey() || state.validPreviewRequestId !== state.previewRequestId;
        $("generateButton").textContent = "Generate Fee";
    }
}

async function initialize() {
    const { data: { session }, error: sessionError } = await db.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) {
        window.location.replace("index.html");
        return;
    }
    const { data: staff, error: staffError } = await db.from("staff").select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (staffError) throw staffError;
    if (!staff || Number(staff.level) !== 4) {
        window.location.replace("dashboard.html");
        return;
    }
    state.staff = staff;
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;

    const monthNames = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    $("month").innerHTML = monthNames.map((name, index) => `<option value="${index + 1}">${name}</option>`).join("");
    const now = new Date();
    $("month").value = String(now.getMonth() + 1);
    $("year").value = String(now.getFullYear());

    const { data: tentors, error: tentorError } = await db.from("master_tentor").select("kode,nama,aktif").eq("aktif", true).order("nama", { ascending: true });
    if (tentorError) throw tentorError;
    state.tentors = tentors || [];
    $("teacherSelect").innerHTML = state.tentors.length
        ? '<option value="">Pilih tentor aktif</option>' + state.tentors.map((teacher) => `<option value="${escapeHtml(teacher.kode)}">${escapeHtml(teacher.nama || teacher.kode)} (${escapeHtml(teacher.kode)})</option>`).join("")
        : '<option value="">Tidak ada tentor aktif</option>';
    $("teacherSelect").disabled = !state.tentors.length;
    $("generateContent").hidden = false;
    $("loadingState").hidden = true;

    $("generateFilterForm").addEventListener("submit", (event) => { void loadPreview(event); });
    $("generateButton").addEventListener("click", () => { void generateFee(); });
    [$("month"), $("year"), $("teacherSelect")].forEach((field) => field.addEventListener("change", invalidatePreview));
}

initialize().catch((error) => {
    $("loadingState").hidden = true;
    setMessage(error?.message || "Halaman Generate Fee Tentor gagal dimuat.", "error");
});
