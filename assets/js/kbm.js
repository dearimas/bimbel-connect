"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { actor: null, isAdmin: false, kinds: [], groups: [], teachers: [], rows: [], edit: false, editIzinRefno: null, attendance: [], attendanceOriginalGroup: null };
const kindNames = new Map();
const groupMap = new Map();
const teacherMap = new Map();
const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Jakarta" });
const localToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const showMessage = (message = "") => { $("pageMessage").textContent = message; };
const formatDate = (value) => value ? dateFmt.format(new Date(`${value}T12:00:00+07:00`)) : "—";
const timeText = (value) => value ? String(value).slice(0, 5) : "—";
const getErrorMessage = (error) => {
    const msg = error?.message || "Terjadi kesalahan.";
    if (/duplicate|kbm_jadwal|ux_kbm_jadwal_aktif/i.test(msg)) return "Jadwal untuk kelompok dan jam mulai tersebut sudah ada.";
    if (/permission|not allowed|akses ditolak/i.test(msg)) return "Anda tidak memiliki akses untuk melakukan tindakan ini.";
    if (error?.code === "PGRST202" || error?.code === "42883" || /function .* does not exist|could not find the function|schema cache/i.test(msg)) return "RPC backend KBM tidak ditemukan. Periksa deployment fungsi RPC.";
    return msg;
};

async function getActor() {
    const { data, error } = await supabaseClient.rpc("kbm_actor");
    if (error) throw error;
    if (Array.isArray(data) && data.length !== 1) {
        throw new Error("RPC kbm_actor tidak mengembalikan tepat satu identitas.");
    }
    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.actor_kode || ![2, 3, 4].includes(Number(result.actor_level))) {
        throw new Error("RPC kbm_actor tidak mengembalikan identitas KBM yang valid.");
    }
    if (Number(result.actor_level) === 2 && !result.actor_tentor_kode) {
        throw new Error("Identitas tentor akun level 2 belum tersedia dari kbm_actor.");
    }
    return {
        kode: result.actor_kode,
        level: Number(result.actor_level),
        tentorKode: result.actor_tentor_kode || null
    };
}

async function initialize() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.href = "index.html"; return; }
    state.actor = await getActor();
    state.isAdmin = [3, 4].includes(Number(state.actor.level));
    $("profileDetail").textContent = `${session.user?.email || "Akun"} · ${state.actor.kode}`;
    $("formTentorWrap").hidden = !state.isAdmin;
    $("filterTentorWrap").hidden = !state.isAdmin;
    await Promise.all([loadKinds(), loadTeachers()]);
    bindEvents();
    await loadRows();
    const editCode = new URLSearchParams(window.location.search).get("edit");
    if (editCode) {
        let row = state.rows.find((item) => item.kode === editCode);
        if (!row) {
            let query = supabaseClient.from("kbm").select("*").eq("kode", editCode);
            if (!state.isAdmin) query = query.eq("tentor_kode", state.actor.tentorKode);
            const { data, error } = await query.maybeSingle();
            if (error) throw error;
            row = data;
        }
        if (row && !row.batal && canEdit(row)) await openForm(row);
        else showMessage("KBM tidak ditemukan atau sudah tidak dapat diedit.");
    }
}

async function loadKinds() {
    const { data, error } = await supabaseClient.from("master_jenis_bimbingan").select("kode,nama,urutan,aktif").eq("aktif", true).order("urutan", { ascending: true });
    if (error) throw error;
    state.kinds = data || [];
    state.kinds.forEach((item) => kindNames.set(item.kode, item.nama));
    [$("filterJenis"), $("formJenis")].forEach((select) => {
        const first = select.options[0].outerHTML;
        select.innerHTML = first + state.kinds.map((item) => `<option value="${escapeHtml(item.kode)}">${escapeHtml(item.nama)} (${escapeHtml(item.kode)})</option>`).join("");
    });
}

async function loadTeachers() {
    const select = $("formTentor");
    if (!state.isAdmin) {
        $("formTentorWrap").hidden = true;
        select.disabled = true;
        select.innerHTML = "";
        state.teachers = [];
        return;
    }

    $("formTentorWrap").hidden = false;
    select.disabled = true;
    select.innerHTML = '<option value="">Memuat tentor...</option>';
    const { data, error } = await supabaseClient.rpc("kbm_list_active_tentors");
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("Format daftar tentor dari kbm_list_active_tentors tidak valid.");
    state.teachers = data.map((item) => ({
        kode: item.tentor_kode ?? item.kode,
        nama: item.tentor_nama ?? item.nama ?? item.tentor_kode ?? item.kode
    }));
    state.teachers.forEach((item) => teacherMap.set(item.kode, item.nama));
    select.innerHTML = '<option value="">Pilih tentor</option>' + state.teachers.map((t) => `<option value="${escapeHtml(t.kode)}">${escapeHtml(t.nama)} (${escapeHtml(t.kode)})</option>`).join("");
    $("filterTentor").innerHTML = '<option value="">Semua tentor</option>' + state.teachers.map((t) => `<option value="${escapeHtml(t.kode)}">${escapeHtml(t.nama)}</option>`).join("");
    select.disabled = false;
}

async function loadGroups(kindCode, selectedCode = "") {
    const select = $("formKelompok");
    select.disabled = true;
    select.innerHTML = '<option value="">Memuat kelompok...</option>';
    $("groupHint").textContent = "";
    if (!kindCode) { select.innerHTML = '<option value="">Pilih jenis terlebih dahulu</option>'; return; }
    const { data, error } = await supabaseClient.from("kelompok_belajar").select("kode,jenis_bimbingan_kode,nama,aktif").eq("aktif", true).eq("jenis_bimbingan_kode", kindCode).order("nama", { ascending: true });
    if (error) { select.innerHTML = '<option value="">Kelompok tidak dapat dimuat</option>'; $("groupHint").textContent = getErrorMessage(error); return; }
    state.groups = data || [];
    state.groups.forEach((group) => groupMap.set(group.kode, group));
    select.innerHTML = '<option value="">Pilih kelompok belajar</option>' + state.groups.map((g) => `<option value="${escapeHtml(g.kode)}">${escapeHtml(g.nama)} (${escapeHtml(g.kode)})</option>`).join("");
    select.disabled = false;
    $("groupHint").textContent = state.groups.length ? `${state.groups.length} kelompok aktif tersedia.` : "Belum ada kelompok aktif untuk jenis bimbingan ini.";
    if (selectedCode && state.groups.some((g) => g.kode === selectedCode)) select.value = selectedCode;
}

const supportsAttendance = (kind) => ["REG", "PRK"].includes(kind);
function renderAttendance(){const section=$("attendanceSection"),visible=supportsAttendance($("formJenis").value)&&$("formKelompok").value&&!$("formJamKosong").checked;section.hidden=!visible;if(!visible)return;const present=state.attendance.filter(s=>s.hadir).length;$("attendanceTotal").textContent=`${state.attendance.length} siswa`;$(
"attendanceSummary").textContent=`${present} hadir · ${state.attendance.length-present} tidak hadir`;$("attendanceList").innerHTML=state.attendance.map((s,i)=>`<label class="attendance-item"><input type="checkbox" data-attendance-index="${i}" ${s.hadir?"checked":""}><span>${escapeHtml(s.nama)}</span><small>${s.hadir?"Hadir":"Tidak hadir"}</small></label>`).join("")||'<p class="attendance-empty">Tidak ada siswa pada data absensi ini.</p>';$("attendanceList").querySelectorAll("input").forEach(input=>input.addEventListener("change",()=>{const s=state.attendance[Number(input.dataset.attendanceIndex)];s.hadir=input.checked;input.closest("label").querySelector("small").textContent=input.checked?"Hadir":"Tidak hadir";renderAttendanceCounts();}));}
function renderAttendanceCounts(){const present=state.attendance.filter(s=>s.hadir).length;$("attendanceSummary").textContent=`${present} hadir · ${state.attendance.length-present} tidak hadir`;}
async function loadActiveAttendance(groupCode){const {data:members,error}=await supabaseClient.from("kelompok_belajar_anggota").select("siswa_kode").eq("kelompok_belajar_kode",groupCode).eq("aktif",true);if(error)throw error;const codes=[...new Set((members||[]).map(m=>m.siswa_kode).filter(Boolean))];if(!codes.length){state.attendance=[];renderAttendance();return;}const {data:students,error:studentError}=await supabaseClient.from("master_siswa").select("kode,nama").in("kode",codes).order("nama",{ascending:true});if(studentError)throw studentError;state.attendance=(students||[]).map(s=>({siswa_kode:s.kode,nama:s.nama||s.kode,hadir:true}));renderAttendance();}
async function loadSavedAttendance(kbmCode){const {data:records,error}=await supabaseClient.from("kbm_absensi").select("siswa_kode,hadir").eq("kbm_kode",kbmCode);if(error)throw error;const saved=records||[],codes=[...new Set(saved.map(r=>r.siswa_kode).filter(Boolean))];if(!codes.length){state.attendance=[];renderAttendance();return;}const {data:students,error:studentError}=await supabaseClient.from("master_siswa").select("kode,nama").in("kode",codes);if(studentError)throw studentError;const names=new Map((students||[]).map(s=>[s.kode,s.nama]));state.attendance=saved.map(r=>({siswa_kode:r.siswa_kode,nama:names.get(r.siswa_kode)||r.siswa_kode,hadir:Boolean(r.hadir)}));renderAttendance();}

async function loadRows() {
    showMessage("");
    $("listState").hidden = false; $("listState").textContent = "Memuat data KBM...";
    $("desktopTableWrap").hidden = true; $("kbmCards").innerHTML = "";
    let query = supabaseClient.from("kbm").select("*").order("tanggal", { ascending: false }).order("jam_mulai", { ascending: true }).limit(1000);
    if (!state.isAdmin) query = query.eq("tentor_kode", state.actor.tentorKode);
    const { data, error } = await query;
    if (error) { $("listState").textContent = "Daftar KBM tidak dapat dimuat."; showMessage(getErrorMessage(error)); return; }
    state.rows = data || [];
    await loadFilterGroups();
    renderRows();
}

async function loadFilterGroups() {
    const { data, error } = await supabaseClient.from("kelompok_belajar").select("kode,jenis_bimbingan_kode,nama,aktif").order("nama", { ascending: true });
    if (error) { showMessage(getErrorMessage(error)); return; }
    (data || []).forEach((g) => groupMap.set(g.kode, g));
    $("filterKelompok").innerHTML = '<option value="">Semua kelompok</option>' + (data || []).map((g) => `<option value="${escapeHtml(g.kode)}">${escapeHtml(g.nama)} (${escapeHtml(g.kode)})</option>`).join("");
}

function canEdit(row) {
    if (state.isAdmin) return true;
    if (row.tentor_kode !== state.actor.tentorKode || !row.created_at) return false;
    const createdDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(row.created_at));
    return createdDay === localToday();
}

function visibleRows() {
    const date = $("filterDate").value, kind = $("filterJenis").value, group = $("filterKelompok").value;
    const teacher = state.isAdmin ? $("filterTentor").value : "", status = $("filterStatus").value, search = $("filterSearch").value.trim().toLowerCase();
    return state.rows.filter((row) => {
        const g = groupMap.get(row.kelompok_belajar_kode);
        if (date && row.tanggal !== date) return false;
        if (kind && g?.jenis_bimbingan_kode !== kind) return false;
        if (group && row.kelompok_belajar_kode !== group) return false;
        if (teacher && row.tentor_kode !== teacher) return false;
        if (status === "active" && row.batal) return false;
        if (status === "cancelled" && !row.batal) return false;
        if (search && !`${row.kode} ${row.materi || ""}`.toLowerCase().includes(search)) return false;
        return true;
    });
}

function rowStatus(row) { return `${row.batal ? '<span class="status-pill cancelled">Batal</span>' : '<span class="status-pill">Aktif</span>'}${row.jam_kosong ? '<span class="status-pill empty">Jam kosong</span>' : ""}`; }
function rowActions(row) {
    const editable = !row.batal && canEdit(row);
    return `<div class="row-actions"><button class="small-action" data-action="detail" data-code="${escapeHtml(row.kode)}">Detail</button>${editable ? `<button class="small-action" data-action="edit" data-code="${escapeHtml(row.kode)}">Edit</button><button class="small-action danger" data-action="cancel" data-code="${escapeHtml(row.kode)}">Batalkan</button>` : ""}</div>`;
}
function renderRows() {
    const rows = visibleRows();
    $("listState").hidden = rows.length > 0;
    $("listState").textContent = rows.length ? "" : "Tidak ada KBM yang sesuai dengan filter.";
    const tbody = $("kbmTableBody");
    tbody.innerHTML = rows.map((row) => {
        const g = groupMap.get(row.kelompok_belajar_kode);
        return `<tr><td><div class="cell-primary">${escapeHtml(row.kode)}</div><div class="cell-secondary">${formatDate(row.tanggal)}</div></td><td>${timeText(row.jam_mulai)} – ${timeText(row.jam_selesai)}</td><td><div class="cell-primary">${escapeHtml(g?.nama || row.kelompok_belajar_kode || "—")}</div><div class="cell-secondary">${escapeHtml(kindNames.get(g?.jenis_bimbingan_kode) || g?.jenis_bimbingan_kode || "")}</div></td><td>${escapeHtml(teacherMap.get(row.tentor_kode) || row.tentor_kode || "—")}</td><td>${escapeHtml(row.materi || "—")}</td><td><div class="status-pills">${rowStatus(row)}</div></td><td>${rowActions(row)}</td></tr>`;
    }).join("");
    $("desktopTableWrap").hidden = !rows.length;
    $("kbmCards").innerHTML = rows.map((row) => {
        const g = groupMap.get(row.kelompok_belajar_kode);
        return `<article class="kbm-card"><div class="kbm-card-top"><h3>${escapeHtml(row.kode)}<div class="cell-secondary">${formatDate(row.tanggal)} · ${timeText(row.jam_mulai)} – ${timeText(row.jam_selesai)}</div></h3><div class="status-pills">${rowStatus(row)}</div></div><p><strong>${escapeHtml(g?.nama || row.kelompok_belajar_kode || "—")}</strong> · ${escapeHtml(kindNames.get(g?.jenis_bimbingan_kode) || "")}</p><p>Tentor: ${escapeHtml(teacherMap.get(row.tentor_kode) || row.tentor_kode || "—")}</p><p>${escapeHtml(row.materi || "Materi belum diisi")}</p>${rowActions(row)}</article>`;
    }).join("");
}

function resetForm() {
    $("kbmForm").reset(); $("formCode").value = ""; $("formDate").value = localToday(); $("formJenis").value = "";
    state.editIzinRefno = null; state.attendance = []; state.attendanceOriginalGroup = null; renderAttendance();
    $("formKelompok").innerHTML = '<option value="">Pilih jenis terlebih dahulu</option>'; $("formKelompok").disabled = true;
    $("formStart").value = ""; $("formEnd").value = ""; $("startTimeButton").textContent = "Pilih jam"; $("endTimeButton").textContent = "Pilih jam";
    $("formDate").disabled = false;
    $("formJenis").disabled = false;
    $("formTentor").disabled = !state.isAdmin;
    $("formMessage").textContent = ""; applyEmptyRules();
}
function applyEmptyRules() {
    const empty = $("formJamKosong").checked;
    $("formEnd").required = !empty; $("formMateri").required = !empty;
    $("endTimeButton").classList.toggle("is-optional", empty);
    if (empty) { $("formEnd").value = ""; $("endTimeButton").textContent = "Opsional"; }
    else if (!$("formEnd").value) $("endTimeButton").textContent = "Pilih jam";
}
async function openForm(row = null) {
    resetForm(); state.edit = Boolean(row); $("formTitle").textContent = row ? "Edit KBM" : "Tambah KBM";
    if (row) {
        state.editIzinRefno = row.izin_refno || null;
        $("formCode").value = row.kode; $("formDate").value = row.tanggal; $("formJenis").value = groupMap.get(row.kelompok_belajar_kode)?.jenis_bimbingan_kode || "";
        $("formDate").disabled = true;
        $("formJenis").disabled = true;
        await loadGroups($("formJenis").value, row.kelompok_belajar_kode); $("formTentor").value = row.tentor_kode; state.attendanceOriginalGroup = row.kelompok_belajar_kode;
        $("formStart").value = timeText(row.jam_mulai) === "—" ? "" : timeText(row.jam_mulai); $("startTimeButton").textContent = $("formStart").value || "Pilih jam";
        $("formEnd").value = timeText(row.jam_selesai) === "—" ? "" : timeText(row.jam_selesai); $("endTimeButton").textContent = $("formEnd").value || "Pilih jam";
        $("formJamKosong").checked = Boolean(row.jam_kosong); $("formMateri").value = row.materi || ""; $("formCatatan").value = row.catatan || ""; applyEmptyRules();
        if (!row.jam_kosong && supportsAttendance($("formJenis").value)) await loadSavedAttendance(row.kode);
    }
    $("kbmDialog").showModal();
}

function validateForm() {
    const date = $("formDate").value, kind = $("formJenis").value, groupCode = $("formKelompok").value;
    const teacher = state.isAdmin ? $("formTentor").value : state.actor.tentorKode;
    const start = $("formStart").value, end = $("formEnd").value, empty = $("formJamKosong").checked, material = $("formMateri").value.trim();
    if (!date || !kind || !groupCode || (state.isAdmin && !teacher) || (!state.isAdmin && !state.actor.tentorKode) || !start) return "Lengkapi tanggal, jenis, kelompok, tentor, dan jam mulai.";
    const group = state.groups.find((g) => g.kode === groupCode) || groupMap.get(groupCode);
    if (!group || !group.aktif || group.jenis_bimbingan_kode !== kind) return "Kelompok tidak aktif atau tidak sesuai jenis bimbingan.";
    if (!empty && (!end || !material)) return "Jam selesai dan materi wajib diisi untuk KBM biasa.";
    if (end && end <= start) return "Jam selesai harus lebih besar daripada jam mulai.";
    if (!empty && !$("formCode").value) {
        const duplicate = state.rows.some((r) => !r.batal && !r.jam_kosong && r.tanggal === date && r.kelompok_belajar_kode === groupCode && timeText(r.jam_mulai) === start);
        if (duplicate) return "Jadwal kelompok pada jam mulai tersebut sudah terdaftar.";
    }
    return "";
}

async function saveKbm(event) {
    event.preventDefault();
    const validation = validateForm(); if (validation) { $("formMessage").textContent = validation; return; }
    const code = $("formCode").value, empty = $("formJamKosong").checked;
    const izinRefno = $("formIzinRefno")?.value.trim() || state.editIzinRefno || null;
    const attendance = !empty && supportsAttendance($("formJenis").value) ? state.attendance.map(({ siswa_kode, hadir }) => ({ siswa_kode, hadir })) : [];
    const params = { p_tanggal: $("formDate").value, p_jenis_kode: $("formJenis").value, p_kelompok_kode: $("formKelompok").value, p_tentor_kode: state.isAdmin ? $("formTentor").value : null, p_jam_mulai: $("formStart").value, p_jam_selesai: empty ? null : $("formEnd").value, p_jam_kosong: empty, p_materi: $("formMateri").value.trim() || null, p_catatan: $("formCatatan").value.trim() || null, p_absensi: attendance };
    const button = $("saveKbmButton"); button.disabled = true; button.textContent = "Menyimpan..."; $("formMessage").textContent = "";
    try {
        const { error } = code
            ? await supabaseClient.rpc("kbm_update_with_izin", { p_kode: code, p_kelompok_kode: params.p_kelompok_kode, p_tentor_kode: params.p_tentor_kode, p_jam_mulai: params.p_jam_mulai, p_jam_selesai: params.p_jam_selesai, p_jam_kosong: params.p_jam_kosong, p_materi: params.p_materi, p_catatan: params.p_catatan, p_izin_refno: izinRefno, p_absensi: params.p_absensi })
            : await supabaseClient.rpc("kbm_create_with_izin", { ...params, p_izin_refno: izinRefno });
        if (error) throw error;
        $("kbmDialog").close(); showMessage("KBM berhasil disimpan."); await loadRows();
    } catch (error) { $("formMessage").textContent = getErrorMessage(error); }
    finally { button.disabled = false; button.textContent = "Simpan KBM"; }
}

async function cancelKbm(code) {
    const row = state.rows.find((item) => item.kode === code);
    if (!row || !canEdit(row) || !window.confirm(`Batalkan KBM ${code}? Data tetap disimpan.`)) return;
    try {
        const { error } = await supabaseClient.rpc("kbm_cancel", { p_kode: code });
        if (error) throw error;
        showMessage("KBM dibatalkan.");
        await loadRows();
    } catch (error) {
        showMessage(getErrorMessage(error));
    }
}

function openDetail(row) {
    const g = groupMap.get(row.kelompok_belajar_kode);
    const items = [["Kode",row.kode],["Tanggal",formatDate(row.tanggal)],["Waktu",`${timeText(row.jam_mulai)} – ${timeText(row.jam_selesai)}`],["Jenis bimbingan",kindNames.get(g?.jenis_bimbingan_kode)||g?.jenis_bimbingan_kode],["Kelompok",`${g?.nama||""} (${row.kelompok_belajar_kode})`],["Tentor",`${teacherMap.get(row.tentor_kode)||""} (${row.tentor_kode})`],["Materi",row.materi||"—"],["Catatan",row.catatan||"—"],["Status",row.batal?"Batal":"Aktif"],["Dibuat",row.created_at?new Date(row.created_at).toLocaleString("id-ID"):"—"],["Dibuat oleh",row.created_by||"—"]];
    $("detailContent").innerHTML = items.map(([label,value]) => `<div class="detail-item ${["Materi","Catatan"].includes(label)?"wide":""}"><div class="detail-label">${escapeHtml(label)}</div><div class="detail-value">${escapeHtml(value||"—")}</div></div>`).join(""); $("detailDialog").showModal();
}

function bindEvents() {
    $("addKbmButton").addEventListener("click", () => openForm());
    $("formJenis").addEventListener("change", async (e) => { state.attendance=[]; $("formKelompok").value = ""; await loadGroups(e.target.value); renderAttendance(); });
    $("formKelompok").addEventListener("change", async () => { const group=$("formKelompok").value;if(!group)return;try{await loadActiveAttendance(group);}catch(error){$("formMessage").textContent=getErrorMessage(error);} });
    $("formJamKosong").addEventListener("change", applyEmptyRules);
    $("kbmForm").addEventListener("submit", saveKbm);
    document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
    ["filterDate","filterJenis","filterKelompok","filterTentor","filterStatus"].forEach((id) => $(id).addEventListener("change", renderRows));
    $("filterSearch").addEventListener("input", renderRows);
    $("resetFilters").addEventListener("click", () => { ["filterDate","filterJenis","filterKelompok","filterTentor","filterSearch"].forEach((id) => { if ($(id)) $(id).value = ""; }); $("filterStatus").value = "active"; renderRows(); });
    [$("kbmTableBody"),$("kbmCards")].forEach((container) => container.addEventListener("click", async (e) => {
        const button = e.target.closest("[data-action]"); if (!button) return;
        const row = state.rows.find((item) => item.kode === button.dataset.code); if (!row) return;
        if (button.dataset.action === "detail") openDetail(row);
        if (button.dataset.action === "edit") { if (canEdit(row)) await openForm(row); }
        if (button.dataset.action === "cancel") await cancelKbm(row.kode);
    }));
    bindTimePicker("startTimeButton", "formStart"); bindTimePicker("endTimeButton", "formEnd");
}

let pickerState;
function bindTimePicker(buttonId, inputId) {
    $(buttonId).addEventListener("click", () => {
        const current = $(inputId).value || "09:00"; const [hour, minute] = current.split(":").map(Number);
        pickerState = { buttonId, inputId, hour, minute, mode: "hour" }; $("timeDialog").showModal(); drawClock();
    });
}
function drawClock() {
    const hourMode = pickerState.mode === "hour"; $("timePickerCaption").textContent = hourMode ? "Pilih jam" : "Pilih menit";
    $("hourPreview").textContent = String(pickerState.hour).padStart(2,"0"); $("minutePreview").textContent = String(pickerState.minute).padStart(2,"0");
    $("hourPreview").classList.toggle("active", hourMode); $("minutePreview").classList.toggle("active", !hourMode);
    const vals = hourMode ? Array.from({length:24},(_,i)=>i) : Array.from({length:12},(_,i)=>i*5);
    const face = $("clockFace"), radius = face.clientWidth * .4, innerRadius = face.clientWidth * .2, center = face.clientWidth / 2;
    $("clockNumbers").innerHTML = vals.map((value,index) => {
        const slot = hourMode ? value % 12 : index;
        const r = hourMode && value >= 12 ? innerRadius : radius;
        const angle = (slot / 12) * Math.PI * 2 - Math.PI/2, x = center + Math.cos(angle)*r, y = center + Math.sin(angle)*r;
        const chosen = hourMode ? value === pickerState.hour : value === pickerState.minute;
        return `<button type="button" class="clock-number ${chosen?"selected":""}" data-clock-value="${value}" style="left:${x}px;top:${y}px">${String(value).padStart(2,"0")}</button>`;
    }).join("");
    const v = hourMode ? pickerState.hour : pickerState.minute;
    const angleValue = hourMode ? (v % 12) / 12 : v / 60;
    const len = hourMode && v >= 12 ? innerRadius - 13 : radius - 13;
    $("clockHand").style.height = `${len}px`; $("clockHand").style.transform = `translate(-50%,-100%) rotate(${angleValue*360}deg)`;
    $("clockNumbers").onclick = (e) => { const target = e.target.closest("[data-clock-value]"); if (!target) return; const n = Number(target.dataset.clockValue); if (hourMode) { pickerState.hour=n; pickerState.mode="minute"; } else pickerState.minute=n; drawClock(); };
    $("hourPreview").onclick = () => { pickerState.mode="hour"; drawClock(); }; $("minutePreview").onclick = () => { pickerState.mode="minute"; drawClock(); };
}
$("clockFace").addEventListener("pointerup", (event) => {
    if (!pickerState || event.target.closest(".clock-number")) return;
    const rect = $("clockFace").getBoundingClientRect(), dx = event.clientX - rect.left - rect.width / 2, dy = event.clientY - rect.top - rect.height / 2;
    let angle = Math.atan2(dy, dx) + Math.PI / 2; if (angle < 0) angle += Math.PI * 2;
    if (pickerState.mode === "hour") {
        const slot = Math.round(angle / (Math.PI / 6)) % 12;
        const radial = Math.hypot(dx,dy);
        pickerState.hour = (radial < rect.width * .29 ? slot + 12 : slot) % 24;
        pickerState.mode = "minute";
    } else pickerState.minute = (Math.round(angle / (Math.PI * 2) * 12) % 12) * 5;
    drawClock();
});
$("confirmTime").addEventListener("click", () => { const value = `${String(pickerState.hour).padStart(2,"0")}:${String(pickerState.minute).padStart(2,"0")}`; $(pickerState.inputId).value=value; $(pickerState.buttonId).textContent=value; $("timeDialog").close(); });
window.addEventListener("resize", () => { if ($("timeDialog").open && pickerState) drawClock(); });
initialize().catch((error) => { $("listState").textContent = "Modul KBM tidak dapat dimuat."; showMessage(getErrorMessage(error)); });
