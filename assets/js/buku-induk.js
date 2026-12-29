"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { staff: null, rows: [], currentStudent: null, classes: [], guidance: [], searchTimer: null, listRequest: 0 };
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
    if (!hasRows) $("listState").textContent = "Tidak ada siswa yang sesuai dengan pencarian dan filter.";
}

async function requestStudents({ search = null, classCode = null, status = null, guidance = null } = {}) {
    const requestId = ++state.listRequest;
    $("listState").hidden = false;
    $("listState").textContent = "Memuat data siswa...";
    $("studentTableWrap").hidden = true;
    $("studentCards").hidden = true;
    try {
        const { data, error } = await supabaseClient.rpc("buku_induk_siswa_list", {
            p_search: search,
            p_kelas_kode: classCode,
            p_status: status,
            p_jenis_bimbingan: guidance
        });
        if (error) throw error;
        if (requestId !== state.listRequest) return [];
        const rows = sortedRows(rowsFromRpc(data, "buku_induk_siswa_list"));
        renderStudents(rows);
        return rows;
    } catch (error) {
        if (requestId === state.listRequest) {
            $("listState").hidden = false;
            $("listState").textContent = error.message || "Daftar siswa gagal dimuat.";
            $("resultCount").textContent = "Daftar siswa tidak tersedia";
        }
        throw error;
    }
}

async function loadSummary() {
    try {
        const rows = await requestStudents();
        $("activeCount").textContent = rows.filter((row) => isActive(row.aktif)).length.toLocaleString("id-ID");
        $("inactiveCount").textContent = rows.filter((row) => !isActive(row.aktif)).length.toLocaleString("id-ID");
    } catch (_) {
        $("activeCount").textContent = "—";
        $("inactiveCount").textContent = "—";
    }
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
    if (Number(state.staff.level) === 4) {
        $("identityEditWrap").hidden = false;
        $("identityEditFields").innerHTML = '<p class="identity-edit-unavailable">Edit identitas belum dapat diaktifkan karena proyek belum memiliki mekanisme update identitas siswa yang terverifikasi.</p>';
        $("saveIdentityButton").hidden = true;
    } else {
        $("identityEditWrap").hidden = true;
    }
}

function renderHistory(rows) {
    const sorted = [...rows].sort((a, b) => String(b.tanggal_mulai || "").localeCompare(String(a.tanggal_mulai || "")) || Number(b.id || 0) - Number(a.id || 0));
    $("academicHistory").innerHTML = sorted.length ? sorted.map((row, index) => {
        const initial = row.jenis_perubahan === "SNAPSHOT_AWAL";
        return `<article class="history-item ${index === 0 ? "latest" : ""}"><h4>${index === 0 ? "Riwayat terbaru · " : ""}${esc(valueOrDash(row.jenis_perubahan))}</h4><p><strong>Kelas:</strong> ${esc(valueOrDash(row.kelas_nama))} · <strong>Jenis bimbingan:</strong> ${esc(guidanceLabel(row.pilihan_bimbingan))}</p><p><strong>Mulai:</strong> ${esc(formatDate(row.tanggal_mulai))} · <strong>Selesai:</strong> ${esc(formatDate(row.tanggal_selesai))}</p><p><strong>Catatan:</strong> ${esc(valueOrDash(row.catatan))}</p>${initial ? '<p class="history-initial-note">SNAPSHOT_AWAL adalah baseline sejak pencatatan sistem, bukan bukti tanggal historis siswa mulai berada di kelas ini.</p>' : ""}</article>`;
    }).join("") : '<div class="book-state">Belum ada riwayat akademik.</div>';
}

async function openStudent(code) {
    state.currentStudent = code;
    $("detailTitle").textContent = "Detail Siswa";
    $("detailContent").hidden = true;
    $("detailState").hidden = false;
    $("detailState").textContent = "Memuat detail siswa dan riwayat akademik...";
    $("studentDialog").showModal();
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
        setMessage("Perubahan akademik siswa berhasil disimpan.", "success");
        await requestStudents(currentFilters());
    } catch (error) {
        setMessage(error.message || "Perubahan akademik tidak dapat disimpan.", "error");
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
        const { data, error } = await supabaseClient.rpc("buku_induk_siswa_list", {
            p_search: null,
            p_kelas_kode: null,
            p_status: "aktif",
            p_jenis_bimbingan: null
        });
        if (error) throw error;
        const rows = sortedRows(rowsFromRpc(data, "buku_induk_siswa_list"));
        const activeRows = rows.filter((row) => isActive(row.aktif));
        $("printRows").innerHTML = activeRows.map((row, index) => `<tr><td>${index + 1}</td><td>${esc(row.kode)}</td><td>${esc(row.nama)}</td><td>${esc(row.kelas_nama)}</td><td>${esc(row.pilihan_bimbingan)}</td><td>${esc(formatDate(row.tanggal_daftar))}</td><td>${esc(row.nomor_pendaftaran)}</td></tr>`).join("");
        $("printDate").textContent = formatDate(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }), { day: "2-digit", month: "long", year: "numeric" });
        $("printStudentCount").textContent = `Jumlah siswa aktif: ${activeRows.length.toLocaleString("id-ID")}`;
        window.print();
        await requestStudents(currentFilters());
    } catch (error) {
        setMessage(error.message || "Data siswa aktif untuk cetak gagal dimuat.", "error");
    } finally {
        button.disabled = false;
        button.textContent = "Cetak Buku Induk";
    }
}

async function init() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.replace("index.html"); return; }
    const { data: staff, error } = await supabaseClient.from("staff")
        .select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (error) throw error;
    if (!staff || ![3, 4].includes(Number(staff.level))) { window.location.replace("dashboard.html"); return; }
    state.staff = staff;
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    await loadMasters();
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
    $("printBookButton").addEventListener("click", printActiveStudents);
    $("studentDialog").addEventListener("click", (event) => { if (event.target === $("studentDialog")) $("studentDialog").close(); });
    $("studentDialog").querySelector("[data-close-detail]").addEventListener("click", () => $("studentDialog").close());
    await loadSummary();
}

init().catch((error) => {
    console.error("Buku Induk Siswa gagal dimuat:", error);
    $("listState").hidden = false;
    $("listState").textContent = error.message || "Halaman Buku Induk gagal dimuat. Periksa sesi dan akses akun.";
});
