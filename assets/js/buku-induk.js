"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { staff: null, sessionValid: false, rows: [], currentStudent: null, currentStudentDetail: null, classes: [], guidance: [], searchTimer: null, listRequest: 0, promotionStudents: [], promotionSelected: new Set(), promotionLoading: false };
const identityFields = [
    ["p_nama", "Nama", "text"], ["p_panggilan", "Panggilan", "text"], ["p_tempat_lahir", "Tempat lahir", "text"],
    ["p_tanggal_lahir", "Tanggal lahir", "date"], ["p_jenis_kelamin", "Jenis kelamin", "text"],
    ["p_alamat", "Alamat siswa", "textarea"], ["p_alamat_ortu", "Alamat orang tua", "textarea"], ["p_kota", "Kota", "text"],
    ["p_sekolah", "Sekolah", "text"], ["p_nama_ortu", "Nama orang tua", "text"], ["p_no_hp_ortu", "Nomor HP orang tua", "tel"],
    ["p_no_hp", "Nomor HP siswa", "tel"], ["p_email", "Email", "email"], ["p_foto", "Foto", "text"], ["p_catatan", "Catatan", "textarea"]
];
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const valueOrDash = (value) => value === null || value === undefined || value === "" ? "—" : value;

function isActive(value) {
    return value === true || value === 1 || /^(true|1|aktif|active)$/i.test(String(value ?? ""));
}

function formatDate(value, options = { day: "2-digit", month: "short", year: "numeric" }) {
    if (!value) return "—";
    const date = String(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return String(value);
    return new Intl.DateTimeFormat("id-ID", { ...options, timeZone: "Asia/Jakarta" }).format(new Date(`${date}T00:00:00+07:00`));
}

function dateInputValue(value) {
    const date = String(value ?? "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
}

function setMessage(message = "", kind = "") {
    const element = $("pageMessage");
    element.textContent = message;
    element.className = `page-message${kind ? ` ${kind}` : ""}`;
}

function rowsFromRpc(data, rpcName) {
    let rows = data;
    if (typeof rows === "string") {
        try { rows = JSON.parse(rows); } catch (_) { throw new Error(`Format respons ${rpcName} tidak valid.`); }
    }
    if (!Array.isArray(rows)) throw new Error(`Format respons ${rpcName} harus berupa array.`);
    return rows;
}

function rpcFailureMessage(error) {
    if (error?.code === "42501" || /permission denied|not allowed|akses ditolak/i.test(error?.message || "")) return "Akses tidak diizinkan untuk memuat data Buku Induk Siswa.";
    if (error?.status === 401 || error?.code === "PGRST301" || /jwt expired|invalid jwt|not authenticated/i.test(error?.message || "")) return "Sesi login berakhir. Silakan login kembali.";
    return error?.message || "Gagal memuat data siswa. Silakan coba kembali.";
}

function nullWhenUnselected(value) {
    if (value === undefined || value === null) return null;
    const normalized = String(value).trim();
    if (!normalized || /^(semua|all|null)$/i.test(normalized)) return null;
    return normalized;
}

function listParameters({ search = null, classCode = null, status = null, guidance = null } = {}) {
    const normalizedStatus = nullWhenUnselected(status);
    const validStatuses = ["SEMUA", "AKTIF", "NONAKTIF"];

    const finalStatus = normalizedStatus
        ? normalizedStatus.toUpperCase()
        : "SEMUA";

    return {
        p_search: nullWhenUnselected(search),
        p_kelas_kode: nullWhenUnselected(classCode),
        p_status: validStatuses.includes(finalStatus) ? finalStatus : "SEMUA",
        p_jenis_bimbingan: nullWhenUnselected(guidance)
    };
}

async function callStudentList(parameters) {
    if (!state.sessionValid) throw new Error("Sesi login berakhir. Silakan login kembali.");
    console.info("[Buku Induk] Parameter buku_induk_siswa_list:", {
        ...parameters,
        p_search: parameters.p_search === null ? null : "[terisi]"
    });
    const { data, error } = await supabaseClient.rpc("buku_induk_siswa_list", parameters);
    if (error) {
        console.error("[Buku Induk] Error RPC buku_induk_siswa_list lengkap:", error);
        throw error;
    }
    const rows = rowsFromRpc(data, "buku_induk_siswa_list");
    console.info("[Buku Induk] Jumlah baris buku_induk_siswa_list:", rows.length);
    return rows;
}

async function loadMasters() {
    const [classResult, guidanceResult] = await Promise.all([
        supabaseClient.from("master_kelas").select("kode,nama,tingkat").eq("aktif", true).order("tingkat", { ascending: true }),
        supabaseClient.from("master_jenis_bimbingan").select("kode,nama,urutan").eq("aktif", true).order("urutan", { ascending: true })
    ]);
    if (classResult.error) throw classResult.error;
    if (guidanceResult.error) throw guidanceResult.error;
    state.classes = classResult.data || [];
    state.guidance = guidanceResult.data || [];
    const classOptions = state.classes.map((row) => `<option value="${esc(row.kode)}">${esc(row.nama || row.kode)}</option>`).join("");
    const guidanceOptions = state.guidance.map((row) => `<option value="${esc(row.kode)}">${esc(row.nama || row.kode)}</option>`).join("");
    $("classFilter").insertAdjacentHTML("beforeend", classOptions);
    $("guidanceFilter").insertAdjacentHTML("beforeend", guidanceOptions);
    $("newClass").innerHTML = '<option value="">Pilih kelas</option>' + classOptions;
    $("newGuidance").innerHTML = '<option value="">Pilih jenis bimbingan</option>' + guidanceOptions;
    $("promotionSourceClass").innerHTML = '<option value="">Pilih kelas asal</option>' + classOptions;
    $("promotionTargetClass").innerHTML = '<option value="">Pilih kelas tujuan</option>' + classOptions;
}

function statusMarkup(active) {
    return `<span class="book-status ${active ? "active" : "inactive"}">${active ? "Aktif" : "Nonaktif"}</span>`;
}

function guidanceLabel(value) {
    const item = state.guidance.find((row) => String(row.kode) === String(value ?? ""));
    return item?.nama || valueOrDash(value);
}

function sortedRows(rows) {
    return [...rows].sort((a, b) => String(a.nama || "").localeCompare(String(b.nama || ""), "id", { sensitivity: "base" }) || String(a.kode || "").localeCompare(String(b.kode || ""), "id"));
}

function renderStudents(rows) {
    state.rows = sortedRows(rows);
    const tableRows = state.rows.map((row, index) => `<tr><td>${index + 1}</td><td>${esc(row.nama)}</td><td>${esc(row.kode)}</td><td>${esc(row.kelas_nama)}</td><td>${esc(guidanceLabel(row.pilihan_bimbingan))}</td><td>${esc(formatDate(row.tanggal_daftar))}</td><td>${statusMarkup(isActive(row.aktif))}</td><td><button class="secondary-button book-detail-button" type="button" data-student-detail="${esc(row.kode)}">Detail</button></td></tr>`).join("");
    $("studentRows").innerHTML = tableRows;
    $("studentCards").innerHTML = state.rows.map((row, index) => `<article class="student-card"><h3>${esc(row.nama)}</h3><dl><dt>No.</dt><dd>${index + 1}</dd><dt>Kode siswa</dt><dd>${esc(row.kode)}</dd><dt>Kelas</dt><dd>${esc(row.kelas_nama)}</dd><dt>Jenis bimbingan</dt><dd>${esc(guidanceLabel(row.pilihan_bimbingan))}</dd><dt>Tanggal daftar</dt><dd>${esc(formatDate(row.tanggal_daftar))}</dd><dt>Status</dt><dd>${statusMarkup(isActive(row.aktif))}</dd></dl><button class="secondary-button book-detail-button" type="button" data-student-detail="${esc(row.kode)}">Detail</button></article>`).join("");
    const hasRows = state.rows.length > 0;
    $("studentTableWrap").hidden = !hasRows;
    $("studentCards").hidden = !hasRows;
    $("listState").hidden = hasRows;
    $("resultCount").textContent = `${state.rows.length} siswa ditampilkan`;
    if (!hasRows) {
        const filtered = Boolean($("studentSearch").value.trim() || $("classFilter").value || $("statusFilter").value || $("guidanceFilter").value);
        $("listState").textContent = filtered ? "Tidak ada siswa yang sesuai dengan pencarian dan filter." : "Tidak ada siswa.";
    }
}

async function requestStudents(filters = null) {
    const parameters = filters === null
        ? { p_search: null, p_kelas_kode: null, p_status: "SEMUA", p_jenis_bimbingan: null }
        : listParameters(filters);
    const requestId = ++state.listRequest;
    $("listState").hidden = false;
    $("listState").textContent = "Memuat data siswa...";
    $("studentTableWrap").hidden = true;
    $("studentCards").hidden = true;
    try {
        const rows = await callStudentList(parameters);
        if (requestId !== state.listRequest) return [];
        renderStudents(sortedRows(rows));
        return rows;
    } catch (error) {
        if (requestId === state.listRequest) {
            $("listState").hidden = false;
            $("listState").textContent = rpcFailureMessage(error);
            $("resultCount").textContent = "Daftar siswa tidak tersedia";
        }
        throw error;
    }
}

async function loadSummary() {
    const rows = await requestStudents(null);
    $("activeCount").textContent = rows.filter((row) => isActive(row.aktif)).length.toLocaleString("id-ID");
    $("inactiveCount").textContent = rows.filter((row) => !isActive(row.aktif)).length.toLocaleString("id-ID");
}

function currentFilters() {
    return {
        search: $("studentSearch").value.trim() || null,
        classCode: $("classFilter").value || null,
        status: $("statusFilter").value || null,
        guidance: $("guidanceFilter").value || null
    };
}

function refreshList() {
    void requestStudents(currentFilters()).catch((error) => console.error("Buku Induk: daftar siswa gagal dimuat", error));
}

function promotionSelectedRows() {
    return state.promotionStudents.filter((row) => state.promotionSelected.has(String(row.kode)) && isActive(row.aktif));
}

function renderPromotionStudents() {
    const rows = state.promotionStudents;
    $("promotionStudentRows").innerHTML = rows.map((row) => `<tr><td><input type="checkbox" class="promotion-student-checkbox" data-promotion-student="${esc(row.kode)}" aria-label="Pilih ${esc(row.nama)}" ${state.promotionSelected.has(String(row.kode)) ? "checked" : ""}></td><td>${esc(row.kode)}</td><td>${esc(row.nama)}</td><td>${esc(row.kelas_nama)}</td><td>${esc(guidanceLabel(row.pilihan_bimbingan))}</td></tr>`).join("");
    const hasRows = rows.length > 0;
    $("promotionStudentTableWrap").hidden = !hasRows;
    $("promotionStudentState").hidden = hasRows;
    if (!hasRows && !$("promotionStudentState").textContent) $("promotionStudentState").textContent = "Tidak ada siswa aktif di kelas ini.";
    renderPromotionPreview();
}

function renderPromotionPreview() {
    const selected = promotionSelectedRows();
    const sourceCode = $("promotionSourceClass").value;
    const targetCode = $("promotionTargetClass").value;
    const source = state.classes.find((row) => String(row.kode) === sourceCode);
    const target = state.classes.find((row) => String(row.kode) === targetCode);
    $("promotionSelectionCount").textContent = `${selected.length} siswa dipilih`;
    if (!sourceCode) {
        $("promotionPreview").textContent = "Pilih kelas asal dan siswa untuk melihat pratinjau.";
        return;
    }
    const studentList = selected.length
        ? `<ul>${selected.map((row) => `<li><strong>${esc(row.kode)} · ${esc(row.nama)}</strong><span>${esc(guidanceLabel(row.pilihan_bimbingan))}</span></li>`).join("")}</ul>`
        : '<p>Belum ada siswa yang dipilih.</p>';
    $("promotionPreview").innerHTML = `<p><strong>Kelas asal:</strong> ${esc(source?.nama || sourceCode)}<br><strong>Kelas tujuan:</strong> ${esc(target?.nama || targetCode || "Belum dipilih")}<br><strong>Jumlah siswa:</strong> ${selected.length}<br><strong>Tanggal efektif:</strong> ${esc($("promotionEffectiveDate").value ? formatDate($("promotionEffectiveDate").value) : "Belum diisi")}</p>${studentList}`;
}

function setPromotionMessage(message = "", kind = "") {
    const element = $("promotionMessage");
    element.textContent = message;
    element.className = `identity-edit-message${kind ? ` ${kind}` : ""}`;
}

async function loadPromotionStudents() {
    const sourceCode = $("promotionSourceClass").value;
    state.promotionSelected.clear();
    state.promotionStudents = [];
    $("promotionStudentTableWrap").hidden = true;
    if (!sourceCode) {
        $("promotionStudentState").hidden = false;
        $("promotionStudentState").textContent = "Pilih kelas asal untuk memuat siswa.";
        renderPromotionPreview();
        return;
    }
    $("promotionStudentState").hidden = false;
    $("promotionStudentState").textContent = "Memuat siswa aktif...";
    try {
        const rows = await callStudentList({ p_search: null, p_kelas_kode: sourceCode, p_status: "AKTIF", p_jenis_bimbingan: null });
        if ($("promotionSourceClass").value !== sourceCode) return;
        state.promotionStudents = sortedRows(rows.filter((row) => isActive(row.aktif) && (row.kelas_kode === undefined || String(row.kelas_kode) === sourceCode)));
        $("promotionStudentState").textContent = state.promotionStudents.length ? "" : "Tidak ada siswa aktif di kelas ini.";
        renderPromotionStudents();
    } catch (error) {
        $("promotionStudentState").textContent = `Gagal memuat siswa: ${rpcFailureMessage(error)}`;
        $("promotionPreview").textContent = "Daftar siswa belum tersedia.";
    }
}

function openPromotionDialog() {
    if (Number(state.staff?.level) !== 4 || state.promotionLoading) return;
    $("bulkPromotionForm").reset();
    $("promotionStudentRows").innerHTML = "";
    $("promotionStudentTableWrap").hidden = true;
    $("promotionStudentState").hidden = false;
    $("promotionStudentState").textContent = "Pilih kelas asal untuk memuat siswa.";
    $("promotionEffectiveDate").value = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    state.promotionStudents = [];
    state.promotionSelected.clear();
    setPromotionMessage();
    renderPromotionPreview();
    $("bulkPromotionDialog").showModal();
}

function promotionResultCount(data, fallback) {
    let result = data;
    if (typeof result === "string") {
        try { result = JSON.parse(result); } catch (_) { return fallback; }
    }
    if (typeof result === "number" && Number.isFinite(result)) return result;
    const value = Array.isArray(result) ? result[0] : result;
    for (const key of ["jumlah_berhasil", "jumlah_siswa", "processed_count", "success_count", "processed", "berhasil", "count"]) {
        const count = Number(value?.[key]);
        if (Number.isFinite(count)) return count;
    }
    return fallback;
}

async function saveBulkPromotion(event) {
    event.preventDefault();
    if (Number(state.staff?.level) !== 4 || state.promotionLoading) return;
    const source = $("promotionSourceClass").value;
    const target = $("promotionTargetClass").value;
    const effectiveDate = $("promotionEffectiveDate").value;
    const selected = promotionSelectedRows();
    if (!state.classes.some((row) => String(row.kode) === source)) { setPromotionMessage("Pilih kelas asal yang aktif.", "error"); return; }
    if (!state.classes.some((row) => String(row.kode) === target)) { setPromotionMessage("Pilih kelas tujuan yang aktif.", "error"); return; }
    if (source === target) { setPromotionMessage("Kelas tujuan harus berbeda dari kelas asal.", "error"); return; }
    if (!selected.length) { setPromotionMessage("Pilih minimal satu siswa aktif.", "error"); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) { setPromotionMessage("Tanggal efektif wajib diisi.", "error"); return; }
    const sourceName = state.classes.find((row) => String(row.kode) === source)?.nama || source;
    const targetName = state.classes.find((row) => String(row.kode) === target)?.nama || target;
    const preview = selected.map((row) => `• ${row.kode} — ${row.nama} (${guidanceLabel(row.pilihan_bimbingan)})`).join("\n");
    if (!window.confirm(`Proses kenaikan kelas massal?\n\nKelas asal: ${sourceName}\nKelas tujuan: ${targetName}\nJumlah siswa: ${selected.length}\nTanggal efektif: ${formatDate(effectiveDate)}\n\n${preview}`)) return;
    state.promotionLoading = true;
    let rpcSucceeded = false;
    let processed = selected.length;
    const button = $("promotionSubmitButton");
    button.disabled = true;
    button.textContent = "Memproses...";
    setPromotionMessage("Memproses kenaikan kelas dalam satu transaksi...", "loading");
    try {
        const { data, error } = await supabaseClient.rpc("owner_buku_induk_kenaikan_kelas_massal", {
            p_kelas_asal: source,
            p_kelas_tujuan: target,
            p_siswa_kode: selected.map((row) => String(row.kode)),
            p_tanggal_efektif: effectiveDate,
            p_catatan: $("promotionNote").value.trim() || null
        });
        if (error) throw error;
        rpcSucceeded = true;
        processed = promotionResultCount(data, selected.length);
        $("bulkPromotionDialog").close();
        await loadSummary();
        await requestStudents(currentFilters());
        if ($("studentDialog").open && state.currentStudent) await openStudent(state.currentStudent);
        setPromotionSuccessMessage(processed);
    } catch (error) {
        if (rpcSucceeded) {
            setPromotionSuccessMessage(processed, ` Data berhasil disimpan, tetapi pemuatan ulang data gagal: ${error?.message || "silakan muat ulang halaman."}`);
        } else {
            setPromotionMessage(`Kenaikan kelas massal gagal: ${error?.message || rpcFailureMessage(error)}`, "error");
        }
    } finally {
        state.promotionLoading = false;
        button.disabled = false;
        button.textContent = "Proses Kenaikan Kelas";
    }
}

function setPromotionSuccessMessage(count, refreshNote = "") {
    setMessage(`${count} siswa berhasil diproses. Keanggotaan kelompok belajar aktif lama otomatis dinonaktifkan; siswa tidak otomatis masuk kelompok baru.${refreshNote}`, "success");
    const groupLink = document.createElement("a");
    groupLink.href = "kelompok-belajar.html";
    groupLink.textContent = "Buka menu Kelompok Belajar";
    groupLink.className = "academic-group-link";
    $("pageMessage").append(" ", groupLink);
}

function identityField(label, value) {
    return `<div class="identity-item"><dt>${esc(label)}</dt><dd>${esc(valueOrDash(value))}</dd></div>`;
}

function renderIdentity(student) {
    const fields = [
        ["Kode siswa", student.kode], ["Nomor pendaftaran", student.nomor_pendaftaran], ["Nama", student.nama],
        ["Nama panggilan", student.panggilan], ["Jenis kelamin", student.jenis_kelamin], ["Tempat lahir", student.tempat_lahir],
        ["Tanggal lahir", formatDate(student.tanggal_lahir)], ["Alamat", student.alamat], ["Kota", student.kota],
        ["Sekolah", student.sekolah], ["Nama orang tua", student.nama_ortu], ["Nomor HP orang tua", student.no_hp_ortu],
        ["Nomor HP siswa", student.no_hp], ["Email", student.email], ["Kelas", student.kelas_nama],
        ["Jenis bimbingan", guidanceLabel(student.pilihan_bimbingan)], ["Tanggal pendaftaran", formatDate(student.tanggal_daftar)],
        ["Status", isActive(student.aktif) ? "Aktif" : "Nonaktif"], ["Catatan", student.catatan], ["Alamat orang tua", student.alamat_ortu]
    ];
    $("identityFields").innerHTML = fields.map(([label, value]) => identityField(label, value)).join("");
    const owner = Number(state.staff?.level) === 4;
    $("identityEditControls").hidden = !owner;
    $("identityEditForm").hidden = true;
    $("identityEditMessage").textContent = "";
    $("identityEditMessage").className = "identity-edit-message";
    $("identityEditFields").innerHTML = identityFields.map(([key, label, type]) => {
        const id = `identity-${key}`;
        const value = key === "p_tanggal_lahir" ? dateInputValue(student.tanggal_lahir) : String(student[key.slice(2)] ?? "");
        const control = type === "textarea"
            ? `<textarea id="${id}" name="${key}" rows="3">${esc(value)}</textarea>`
            : `<input id="${id}" name="${key}" type="${type}" value="${esc(value)}">`;
        return `<label class="book-field${type === "textarea" ? " wide-field" : ""}" for="${id}">${label}${control}</label>`;
    }).join("");
}

function setIdentityMessage(message = "", kind = "") {
    const element = $("identityEditMessage");
    element.textContent = message;
    element.className = `identity-edit-message${kind ? ` ${kind}` : ""}`;
}

function openIdentityEditor() {
    if (Number(state.staff?.level) !== 4 || !state.currentStudent) return;
    $("identityEditForm").hidden = false;
    $("editIdentityButton").hidden = true;
    setIdentityMessage();
}

function cancelIdentityEdit() {
    if (state.currentStudentDetail) renderIdentity(state.currentStudentDetail);
}

async function saveIdentity(event) {
    event.preventDefault();
    if (Number(state.staff?.level) !== 4 || !state.currentStudent) return;
    const form = $("identityEditForm");
    const button = $("saveIdentityButton");
    const params = { p_siswa_kode: state.currentStudent };
    try {
        identityFields.forEach(([key, , type]) => {
            const raw = form.elements[key].value.trim();
            params[key] = raw || null;
            if (type === "date" && raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error("Tanggal lahir tidak valid.");
        });
        button.disabled = true;
        $("cancelIdentityButton").disabled = true;
        button.textContent = "Menyimpan...";
        setIdentityMessage("Menyimpan perubahan identitas...", "loading");
        const { error } = await supabaseClient.rpc("owner_buku_induk_identitas_update", params);
        if (error) throw error;
        const current = state.currentStudent;
        $("identityEditForm").hidden = true;
        $("editIdentityButton").hidden = false;
        setIdentityMessage();
        await openStudent(current);
        await requestStudents(currentFilters());
        setMessage("Identitas siswa berhasil disimpan.", "success");
    } catch (error) {
        const message = error?.message || "Gagal menyimpan identitas siswa. Silakan coba kembali.";
        setIdentityMessage(`Gagal menyimpan identitas: ${message}`, "error");
    } finally {
        button.disabled = false;
        $("cancelIdentityButton").disabled = false;
        button.textContent = "Simpan identitas";
    }
}

function renderHistory(rows) {
    const sorted = [...rows].sort((a, b) => String(a.tanggal_mulai || "").localeCompare(String(b.tanggal_mulai || "")) || Number(a.id || 0) - Number(b.id || 0));
    $("academicHistory").innerHTML = sorted.length ? sorted.map((row, index) => {
        const initial = row.jenis_perubahan === "SNAPSHOT_AWAL";
        const previous = index > 0 ? sorted[index - 1] : null;
        const changes = [];
        if (previous && String(previous.kelas_kode ?? previous.kelas_nama ?? "") !== String(row.kelas_kode ?? row.kelas_nama ?? "")) {
            changes.push(`Kelas ${valueOrDash(previous.kelas_nama)} → ${valueOrDash(row.kelas_nama)}`);
        }
        if (previous && String(previous.pilihan_bimbingan ?? "") !== String(row.pilihan_bimbingan ?? "")) {
            changes.push(`Jenis bimbingan ${guidanceLabel(previous.pilihan_bimbingan)} → ${guidanceLabel(row.pilihan_bimbingan)}`);
        }
        return `<article class="history-item ${index === sorted.length - 1 ? "latest" : ""} ${initial ? "history-baseline" : ""}"><h4>${esc(valueOrDash(row.jenis_perubahan))}</h4><p><strong>Kelas:</strong> ${esc(valueOrDash(row.kelas_nama))}</p><p><strong>Jenis bimbingan:</strong> ${esc(guidanceLabel(row.pilihan_bimbingan))}</p><p><strong>Tanggal mulai:</strong> ${esc(formatDate(row.tanggal_mulai))}</p><p><strong>Tanggal selesai:</strong> ${esc(formatDate(row.tanggal_selesai))}</p>${changes.length ? `<p class="history-change"><strong>Perubahan:</strong> ${changes.map(esc).join("; ")}</p>` : ""}<p><strong>Catatan:</strong> ${esc(valueOrDash(row.catatan))}</p>${initial ? '<p class="history-initial-note">SNAPSHOT_AWAL adalah baseline pencatatan sistem, bukan tanggal historis sebenarnya siswa mulai berada di kelas ini.</p>' : ""}</article>`;
    }).join("") : '<div class="book-state">Belum ada riwayat akademik.</div>';
}

async function openStudent(code) {
    state.currentStudent = code;
    $("detailTitle").textContent = "Detail Siswa";
    $("detailContent").hidden = true;
    $("detailState").hidden = false;
    $("detailState").textContent = "Memuat detail siswa dan riwayat akademik...";
    if (!$("studentDialog").open) $("studentDialog").showModal();
    try {
        const [detailResult, historyResult] = await Promise.all([
            supabaseClient.rpc("buku_induk_siswa_detail", { p_siswa_kode: code }),
            supabaseClient.rpc("buku_induk_siswa_riwayat", { p_siswa_kode: code })
        ]);
        if (detailResult.error) throw detailResult.error;
        if (historyResult.error) throw historyResult.error;
        const detailRows = rowsFromRpc(detailResult.data, "buku_induk_siswa_detail");
        const historyRows = rowsFromRpc(historyResult.data, "buku_induk_siswa_riwayat");
        const student = detailRows[0];
        if (!student) throw new Error("Detail siswa tidak ditemukan.");
        state.currentStudent = student.kode;
        state.currentStudentDetail = student;
        $("detailTitle").textContent = student.nama || "Detail Siswa";
        renderIdentity(student);
        renderHistory(historyRows);
        $("academicForm").hidden = Number(state.staff.level) !== 4;
        if (Number(state.staff.level) === 4) {
            $("newClass").value = student.kelas_kode || "";
            $("newGuidance").value = student.pilihan_bimbingan || "";
            $("effectiveDate").value = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
            $("changeNote").value = "";
        }
        $("detailState").hidden = true;
        $("detailContent").hidden = false;
    } catch (error) {
        $("detailState").hidden = false;
        $("detailState").textContent = error.message || "Detail siswa gagal dimuat.";
    }
}

async function saveAcademicChange(event) {
    event.preventDefault();
    if (Number(state.staff?.level) !== 4 || !state.currentStudent) return;
    const kelas = $("newClass").value;
    const guidance = $("newGuidance").value;
    const effectiveDate = $("effectiveDate").value;
    if (!state.classes.some((row) => String(row.kode) === kelas)) { setMessage("Pilih kelas aktif yang valid.", "error"); return; }
    if (!state.guidance.some((row) => String(row.kode) === guidance)) { setMessage("Pilih jenis bimbingan aktif yang valid.", "error"); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) { setMessage("Tanggal efektif wajib diisi.", "error"); return; }
    const current = state.currentStudent;
    const className = state.classes.find((row) => String(row.kode) === kelas)?.nama || kelas;
    const guidanceName = state.guidance.find((row) => String(row.kode) === guidance)?.nama || guidance;
    const confirmation = `Simpan perubahan akademik siswa ini?\n\nKelas baru: ${className}\nJenis bimbingan baru: ${guidanceName}\nTanggal efektif: ${formatDate(effectiveDate, { day: "2-digit", month: "long", year: "numeric" })}`;
    if (!window.confirm(confirmation)) return;
    const button = $("saveAcademicButton");
    button.disabled = true;
    button.textContent = "Menyimpan...";
    try {
        const { error } = await supabaseClient.rpc("owner_buku_induk_akademik_update", {
            p_siswa_kode: current,
            p_kelas_kode: kelas,
            p_pilihan_bimbingan: guidance,
            p_tanggal_efektif: effectiveDate,
            p_catatan: $("changeNote").value.trim() || null
        });
        if (error) throw error;
        await openStudent(current);
        await requestStudents(currentFilters());
        setMessage("Perubahan akademik berhasil disimpan. Keanggotaan kelompok belajar aktif sebelumnya otomatis dinonaktifkan. Siswa tidak otomatis dimasukkan ke kelompok baru; lakukan penempatan ulang melalui menu Kelompok Belajar.", "success");
        const groupLink = document.createElement("a");
        groupLink.href = "kelompok-belajar.html";
        groupLink.textContent = "Buka menu Kelompok Belajar";
        groupLink.className = "academic-group-link";
        $("pageMessage").append(" ", groupLink);
    } catch (error) {
        setMessage(rpcFailureMessage(error), "error");
    } finally {
        button.disabled = false;
        button.textContent = "Simpan perubahan";
    }
}

async function printActiveStudents() {
    const button = $("printBookButton");
    button.disabled = true;
    button.textContent = "Menyiapkan cetak...";
    try {
        const rows = sortedRows(await callStudentList(listParameters({ status: "AKTIF" })));
        const activeRows = rows.filter((row) => isActive(row.aktif));
        $("printRows").innerHTML = activeRows.map((row, index) => `<tr><td>${index + 1}</td><td>${esc(row.kode)}</td><td>${esc(row.nama)}</td><td>${esc(row.kelas_nama)}</td><td>${esc(row.pilihan_bimbingan)}</td><td>${esc(formatDate(row.tanggal_daftar))}</td><td>${esc(row.nomor_pendaftaran)}</td></tr>`).join("");
        $("printDate").textContent = formatDate(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }), { day: "2-digit", month: "long", year: "numeric" });
        $("printStudentCount").textContent = `Jumlah siswa aktif: ${activeRows.length.toLocaleString("id-ID")}`;
        window.print();
        await requestStudents(currentFilters());
    } catch (error) {
        setMessage(rpcFailureMessage(error), "error");
    } finally {
        button.disabled = false;
        button.textContent = "Cetak Buku Induk";
    }
}

async function init() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    let sessionValid = !sessionError && Boolean(session?.user?.id && session?.access_token);
    if (sessionValid) {
        const { data: userResult, error: userError } = await supabaseClient.auth.getUser();
        sessionValid = !userError && Boolean(userResult?.user?.id) && userResult.user.id === session.user.id;
        if (userError) console.error("[Buku Induk] Validasi pengguna sesi gagal:", userError);
    }
    console.info("[Buku Induk] Status sesi login:", sessionValid ? "valid" : "tidak valid");
    if (sessionError) console.error("[Buku Induk] Pemeriksaan sesi gagal:", sessionError);
    if (!sessionValid) {
        setMessage("Sesi login berakhir. Silakan login kembali.", "error");
        window.setTimeout(() => window.location.replace("index.html"), 1200);
        return;
    }
    state.sessionValid = true;
    const { data: staff, error } = await supabaseClient.from("staff")
        .select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (error) throw error;
    if (!staff || ![3, 4].includes(Number(staff.level))) {
        state.sessionValid = false;
        setMessage("Akses tidak diizinkan. Buku Induk Siswa hanya tersedia untuk Admin Harian dan Owner.", "error");
        window.setTimeout(() => window.location.replace("dashboard.html"), 1500);
        return;
    }
    state.staff = staff;
    $("bulkPromotionOpenButton").hidden = Number(staff.level) !== 4;
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    try {
        await loadMasters();
    } catch (error) {
        console.error("[Buku Induk] Master filter gagal dimuat; tetap memuat daftar melalui RPC:", error);
        setMessage("Pilihan filter master belum tersedia. Daftar siswa tetap dimuat melalui RPC.", "error");
    }
    $("filterForm").addEventListener("submit", (event) => event.preventDefault());
    $("filterForm").addEventListener("reset", () => window.setTimeout(refreshList, 0));
    $("studentSearch").addEventListener("input", () => {
        window.clearTimeout(state.searchTimer);
        state.searchTimer = window.setTimeout(refreshList, 250);
    });
    [$("classFilter"), $("statusFilter"), $("guidanceFilter")].forEach((element) => element.addEventListener("change", refreshList));
    [$("studentTableWrap"), $("studentCards")].forEach((container) => container.addEventListener("click", (event) => {
        const button = event.target.closest("[data-student-detail]");
        if (button) void openStudent(button.dataset.studentDetail);
    }));
    $("academicForm").addEventListener("submit", saveAcademicChange);
    $("bulkPromotionOpenButton").addEventListener("click", openPromotionDialog);
    $("bulkPromotionForm").addEventListener("submit", saveBulkPromotion);
    $("promotionSourceClass").addEventListener("change", () => { setPromotionMessage(); void loadPromotionStudents(); });
    $("promotionTargetClass").addEventListener("change", renderPromotionPreview);
    $("promotionEffectiveDate").addEventListener("input", renderPromotionPreview);
    $("promotionStudentRows").addEventListener("change", (event) => {
        const checkbox = event.target.closest("[data-promotion-student]");
        if (!checkbox) return;
        const code = checkbox.dataset.promotionStudent;
        if (checkbox.checked && state.promotionStudents.some((row) => String(row.kode) === code && isActive(row.aktif))) state.promotionSelected.add(code);
        else state.promotionSelected.delete(code);
        renderPromotionPreview();
    });
    $("promotionSelectAll").addEventListener("click", () => {
        state.promotionStudents.filter((row) => isActive(row.aktif)).forEach((row) => state.promotionSelected.add(String(row.kode)));
        renderPromotionStudents();
    });
    $("promotionClearSelection").addEventListener("click", () => { state.promotionSelected.clear(); renderPromotionStudents(); });
    $("promotionCancelButton").addEventListener("click", () => { if (!state.promotionLoading) $("bulkPromotionDialog").close(); });
    $("bulkPromotionDialog").querySelector("[data-close-promotion]").addEventListener("click", () => { if (!state.promotionLoading) $("bulkPromotionDialog").close(); });
    $("bulkPromotionDialog").addEventListener("click", (event) => { if (event.target === $("bulkPromotionDialog") && !state.promotionLoading) $("bulkPromotionDialog").close(); });
    $("bulkPromotionDialog").addEventListener("cancel", (event) => { if (state.promotionLoading) event.preventDefault(); });
    $("editIdentityButton").addEventListener("click", openIdentityEditor);
    $("cancelIdentityButton").addEventListener("click", cancelIdentityEdit);
    $("identityEditForm").addEventListener("submit", saveIdentity);
    $("printBookButton").addEventListener("click", printActiveStudents);
    $("studentDialog").addEventListener("click", (event) => { if (event.target === $("studentDialog")) $("studentDialog").close(); });
    $("studentDialog").querySelector("[data-close-detail]").addEventListener("click", () => $("studentDialog").close());
    await loadSummary();
}

init().catch((error) => {
    console.error("Buku Induk Siswa gagal dimuat:", error);
    $("listState").hidden = false;
    $("listState").textContent = rpcFailureMessage(error);
});
