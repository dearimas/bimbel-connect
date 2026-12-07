"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { actor: null, isAdmin: false, kinds: [], groups: [], teachers: [], rows: [], edit: false };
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
    if (/kbm.*duplicate|duplicate.*kbm|kbm_jadwal/i.test(msg)) return "Jadwal untuk kelompok dan jam mulai tersebut sudah ada.";
    if (/permission|not allowed|akses ditolak/i.test(msg)) return "Anda tidak memiliki akses untuk melakukan tindakan ini.";
    if (/function .* does not exist|could not find the function/i.test(msg)) return "Penyimpanan KBM belum aktif. RPC database perlu dipasang terlebih dahulu.";
    return msg;
};

async function getStaffProfile(session) {
    const email = session?.user?.email;
    if (!email) throw new Error("Email pada sesi login tidak tersedia.");
    const { data, error } = await supabaseClient.from("staff").select("kode,nama,email,level").eq("email", email).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Profil staff untuk akun ini tidak ditemukan.");
    return data;
}

async function initialize() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.href = "index.html"; return; }
    state.actor = await getStaffProfile(session);
    // Level berasal dari staff.level; level 3 admin, level 1/2 non-admin.
    state.isAdmin = [3, 4].includes(Number(state.actor.level));
    $("profileDetail").textContent = `${state.actor.nama || "Staff"} · ${state.actor.kode}`;
    if (state.isAdmin) { $("filterTentorWrap").hidden = false; }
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
    let staffQuery = supabaseClient.from("staff").select("kode,nama,level").in("level", [1, 2]).order("nama", { ascending: true });
    if (!state.isAdmin) staffQuery = staffQuery.eq("kode", state.actor.kode);
    const { data: staffRows, error: staffError } = await staffQuery;
    if (staffError) throw staffError;
    const linkedStaff = staffRows || [];
    if (!linkedStaff.length) throw new Error("Profil staff tentor tidak ditemukan.");
    const { data, error } = await supabaseClient.from("master_tentor")
        .select("kode,staff_kode,nama")
        .in("staff_kode", linkedStaff.map((item) => item.kode))
        .order("nama", { ascending: true });
    if (error) throw error;
    const staffNames = new Map(linkedStaff.map((item) => [item.kode, item.nama]));
    state.teachers = (data || []).map((item) => ({
        ...item,
        nama: item.nama || staffNames.get(item.staff_kode) || item.kode
    }));
    state.teachers.forEach((item) => teacherMap.set(item.kode, item.nama));
    if (!state.isAdmin) {
        const own = state.teachers.filter((item) => item.staff_kode === state.actor.kode);
        if (own.length !== 1) throw new Error("Akun login belum terhubung secara unik ke data tentor.");
        state.actor.tentorKode = own[0].kode;
    }
    const select = $("formTentor");
    if (state.isAdmin) {
        select.innerHTML = '<option value="">Pilih tentor</option>' + state.teachers.map((t) => `<option value="${escapeHtml(t.kode)}">${escapeHtml(t.nama)} (${escapeHtml(t.kode)})</option>`).join("");
        $("filterTentor").innerHTML = '<option value="">Semua tentor</option>' + state.teachers.map((t) => `<option value="${escapeHtml(t.kode)}">${escapeHtml(t.nama)}</option>`).join("");
    } else {
        const own = state.teachers.find((t) => t.staff_kode === state.actor.kode);
        select.innerHTML = `<option value="${escapeHtml(own.kode)}">${escapeHtml(own.nama)} (${escapeHtml(own.kode)})</option>`;
        select.value = own.kode;
        select.disabled = true;
    }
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
    if (error) return;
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
    $("formKelompok").innerHTML = '<option value="">Pilih jenis terlebih dahulu</option>'; $("formKelompok").disabled = true;
    $("formStart").value = ""; $("formEnd").value = ""; $("startTimeButton").textContent = "Pilih jam"; $("endTimeButton").textContent = "Pilih jam";
    if (!state.isAdmin) { $("formTentor").value = state.actor.tentorKode; $("formTentor").disabled = true; } else $("formTentor").disabled = false;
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
        $("formCode").value = row.kode; $("formDate").value = row.tanggal; $("formJenis").value = groupMap.get(row.kelompok_belajar_kode)?.jenis_bimbingan_kode || "";
        await loadGroups($("formJenis").value, row.kelompok_belajar_kode); $("formTentor").value = row.tentor_kode;
        $("formStart").value = timeText(row.jam_mulai) === "—" ? "" : timeText(row.jam_mulai); $("startTimeButton").textContent = $("formStart").value || "Pilih jam";
        $("formEnd").value = timeText(row.jam_selesai) === "—" ? "" : timeText(row.jam_selesai); $("endTimeButton").textContent = $("formEnd").value || "Pilih jam";
        $("formJamKosong").checked = Boolean(row.jam_kosong); $("formMateri").value = row.materi || ""; $("formCatatan").value = row.catatan || ""; applyEmptyRules();
    }
    $("kbmDialog").showModal();
}

function validateForm() {
    const date = $("formDate").value, kind = $("formJenis").value, groupCode = $("formKelompok").value, teacher = $("formTentor").value;
    const start = $("formStart").value, end = $("formEnd").value, empty = $("formJamKosong").checked, material = $("formMateri").value.trim();
    if (!date || !kind || !groupCode || !teacher || !start) return "Lengkapi tanggal, jenis, kelompok, tentor, dan jam mulai.";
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
    const params = { p_tanggal: $("formDate").value, p_jenis_kode: $("formJenis").value, p_kelompok_kode: $("formKelompok").value, p_tentor_kode: $("formTentor").value, p_jam_mulai: $("formStart").value, p_jam_selesai: empty ? null : $("formEnd").value, p_jam_kosong: empty, p_materi: $("formMateri").value.trim() || null, p_catatan: $("formCatatan").value.trim() || null };
    const button = $("saveKbmButton"); button.disabled = true; button.textContent = "Menyimpan..."; $("formMessage").textContent = "";
    try {
        const { error } = code ? await supabaseClient.rpc("kbm_update", { ...params, p_kode: code }) : await supabaseClient.rpc("kbm_create", params);
        if (error) throw error;
        $("kbmDialog").close(); showMessage("KBM berhasil disimpan."); await loadRows();
    } catch (error) { $("formMessage").textContent = getErrorMessage(error); }
    finally { button.disabled = false; button.textContent = "Simpan KBM"; }
}

async function cancelKbm(code) {
    const row = state.rows.find((item) => item.kode === code);
    if (!row || !canEdit(row) || !window.confirm(`Batalkan KBM ${code}? Data tetap disimpan.`)) return;
    const { error } = await supabaseClient.rpc("kbm_cancel", { p_kode: code });
    if (error) { showMessage(getErrorMessage(error)); return; }
    showMessage("KBM dibatalkan."); await loadRows();
}

function openDetail(row) {
    const g = groupMap.get(row.kelompok_belajar_kode);
    const items = [["Kode",row.kode],["Tanggal",formatDate(row.tanggal)],["Waktu",`${timeText(row.jam_mulai)} – ${timeText(row.jam_selesai)}`],["Jenis bimbingan",kindNames.get(g?.jenis_bimbingan_kode)||g?.jenis_bimbingan_kode],["Kelompok",`${g?.nama||""} (${row.kelompok_belajar_kode})`],["Tentor",`${teacherMap.get(row.tentor_kode)||""} (${row.tentor_kode})`],["Materi",row.materi||"—"],["Catatan",row.catatan||"—"],["Status",row.batal?"Batal":"Aktif"],["Dibuat",row.created_at?new Date(row.created_at).toLocaleString("id-ID"):"—"],["Dibuat oleh",row.created_by||"—"]];
    $("detailContent").innerHTML = items.map(([label,value]) => `<div class="detail-item ${["Materi","Catatan"].includes(label)?"wide":""}"><div class="detail-label">${escapeHtml(label)}</div><div class="detail-value">${escapeHtml(value||"—")}</div></div>`).join(""); $("detailDialog").showModal();
}

function bindEvents() {
    $("addKbmButton").addEventListener("click", () => openForm());
    $("formJenis").addEventListener("change", async (e) => { $("formKelompok").value = ""; await loadGroups(e.target.value); });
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
