"use strict";

const GROUP_SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const GROUP_SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const groupDb = window.supabase.createClient(GROUP_SUPABASE_URL, GROUP_SUPABASE_KEY);
const group$ = (id) => document.getElementById(id);
const groupState = { staff: null, types: [], groups: [], members: [], currentGroup: null, editingCode: null, groupLoadId: 0, studentSearchId: 0, searchTimer: null, groupSearchTimer: null };
const groupEscape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

function groupMessage(message = "", kind = "") {
    const element = group$("pageMessage");
    element.textContent = message;
    element.className = `page-message${kind ? ` ${kind}` : ""}`;
}

function dialogMessage(id, message = "") {
    group$(id).textContent = message;
}

function missingGroupRpc(error) {
    return error?.code === "PGRST202" || /could not find the function|function .* does not exist|schema cache/i.test(error?.message || "");
}

function rpcError(error, rpcName) {
    if (missingGroupRpc(error)) return `RPC ${rpcName} belum tersedia di Supabase. Frontend sudah memanggil kontrak RPC yang diperlukan.`;
    return error?.message || `RPC ${rpcName} gagal dijalankan.`;
}

function asRows(data, rpcName) {
    let value = data;
    if (typeof value === "string") {
        try { value = JSON.parse(value); } catch (_) { throw new Error(`Format respons RPC ${rpcName} tidak valid.`); }
    }
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") {
        for (const key of ["items", "rows", "data", "kelompok", "anggota"]) if (Array.isArray(value[key])) return value[key];
    }
    if (value == null) return [];
    throw new Error(`Format respons RPC ${rpcName} tidak valid.`);
}

function activeValue(value) {
    if (value === true || value === 1) return true;
    return /^(true|1|aktif|active)$/i.test(String(value ?? ""));
}

function typeName(row) {
    const found = groupState.types.find((item) => String(item.kode) === String(row.jenis_bimbingan_kode ?? row.jenis_kode ?? ""));
    return row.jenis_bimbingan || row.jenis_nama || found?.nama || row.jenis_bimbingan_kode || row.jenis_kode || "—";
}

function groupRows() {
    const search = group$("groupSearch").value.trim().toLocaleLowerCase("id");
    const type = group$("groupTypeFilter").value;
    const active = group$("groupStatusFilter").value;
    return groupState.groups.filter((row) => {
        const code = String(row.kode || "").toLocaleLowerCase("id");
        const name = String(row.nama || "").toLocaleLowerCase("id");
        return (!search || code.includes(search) || name.includes(search)) &&
            (!type || String(row.jenis_bimbingan_kode ?? row.jenis_kode ?? "") === type) &&
            (!active || String(activeValue(row.aktif)) === active);
    });
}

function groupActions(row) {
    const code = groupEscape(row.kode);
    return `<div class="group-actions"><button type="button" data-group-action="edit" data-code="${code}">Edit</button><button type="button" data-group-action="members" data-code="${code}">Anggota</button></div>`;
}

function groupCard(row) {
    const active = activeValue(row.aktif);
    return `<article class="group-card"><div class="group-card-head"><h3>${groupEscape(row.nama || "(tanpa nama)")}</h3><span class="group-status ${active ? "active" : "inactive"}">${active ? "Aktif" : "Nonaktif"}</span></div><p>Kode: <strong>${groupEscape(row.kode)}</strong></p><p>Jenis: ${groupEscape(typeName(row))} · Tingkat ${groupEscape(row.tingkat ?? "—")}</p><p>Anggota aktif: ${Number(row.jumlah_anggota_aktif ?? row.anggota_aktif ?? 0) || 0}</p><div class="group-actions"><button type="button" data-group-action="edit" data-code="${groupEscape(row.kode)}">Edit</button><button type="button" data-group-action="members" data-code="${groupEscape(row.kode)}">Anggota</button></div></article>`;
}

function renderGroups() {
    const rows = groupRows();
    group$("groupRows").innerHTML = rows.map((row) => {
        const active = activeValue(row.aktif);
        return `<tr><td>${groupEscape(row.kode)}</td><td>${groupEscape(row.nama || "—")}</td><td>${groupEscape(typeName(row))}</td><td>${groupEscape(row.tingkat ?? "—")}</td><td>${Number(row.jumlah_anggota_aktif ?? row.anggota_aktif ?? 0) || 0}</td><td><span class="group-status ${active ? "active" : "inactive"}">${active ? "Aktif" : "Nonaktif"}</span></td><td>${groupActions(row)}</td></tr>`;
    }).join("");
    group$("groupCards").innerHTML = rows.map(groupCard).join("");
    const hasRows = rows.length > 0;
    group$("groupTableWrap").hidden = !hasRows;
    group$("groupCards").hidden = !hasRows;
    group$("groupState").hidden = hasRows;
    if (!hasRows) group$("groupState").textContent = groupState.groups.length ? "Tidak ada kelompok yang cocok dengan pencarian atau filter." : "Belum ada kelompok belajar.";
}

async function loadGroups() {
    const requestId = ++groupState.groupLoadId;
    group$("refreshGroupsButton").disabled = true;
    group$("groupState").hidden = false;
    group$("groupState").textContent = "Memuat kelompok...";
    group$("groupTableWrap").hidden = true;
    group$("groupCards").hidden = true;
    const search = group$("groupSearch").value.trim() || null;
    const type = group$("groupTypeFilter").value || null;
    const activeRaw = group$("groupStatusFilter").value;
    const active = activeRaw === "" ? null : activeRaw === "true";
    try {
        const { data, error } = await groupDb.rpc("owner_kelompok_list", {
            p_search: search,
            p_jenis_kode: type,
            p_aktif: active
        });
        if (requestId !== groupState.groupLoadId) return;
        if (error) throw new Error(rpcError(error, "owner_kelompok_list"));
        groupState.groups = asRows(data, "owner_kelompok_list");
        renderGroups();
        groupMessage("");
    } catch (error) {
        if (requestId !== groupState.groupLoadId) return;
        groupState.groups = [];
        group$("groupState").hidden = false;
        group$("groupState").textContent = error.message || "Daftar kelompok gagal dimuat.";
        groupMessage(error.message || "Daftar kelompok gagal dimuat.", "error");
    } finally {
        if (requestId === groupState.groupLoadId) group$("refreshGroupsButton").disabled = false;
    }
}

function setTypeOptions() {
    const options = groupState.types.map((row) => `<option value="${groupEscape(row.kode)}">${groupEscape(row.kode)} — ${groupEscape(row.nama || row.kode)}</option>`).join("");
    group$("groupTypeFilter").innerHTML = '<option value="">Semua jenis</option>' + options;
    group$("groupType").innerHTML = options;
    const available = groupState.types.length > 0;
    group$("groupType").disabled = !available;
    group$("createGroupButton").disabled = !available;
    if (!available) groupMessage("Jenis REG dan PRK tidak dapat dimuat dari master_jenis_bimbingan.", "error");
}

function openCreateGroup() {
    groupState.editingCode = null;
    group$("groupForm").reset();
    group$("groupDialogTitle").textContent = "Tambah Kelompok";
    group$("groupCodeWrap").hidden = false;
    group$("groupCode").disabled = false;
    group$("groupType").disabled = false;
    group$("groupActiveWrap").hidden = true;
    group$("groupActive").checked = true;
    dialogMessage("groupFormMessage");
    group$("groupDialog").showModal();
}

function openEditGroup(code) {
    const row = groupState.groups.find((item) => String(item.kode) === String(code));
    if (!row) return;
    groupState.editingCode = String(row.kode);
    group$("groupForm").reset();
    group$("groupDialogTitle").textContent = `Edit Kelompok · ${row.kode}`;
    group$("groupCodeWrap").hidden = true;
    group$("groupCode").value = row.kode;
    group$("groupCode").disabled = true;
    group$("groupType").value = String(row.jenis_bimbingan_kode ?? row.jenis_kode ?? "");
    group$("groupType").disabled = true;
    group$("groupName").value = row.nama || "";
    group$("groupLevel").value = row.tingkat ?? "";
    group$("groupNote").value = row.catatan || "";
    group$("groupActive").checked = activeValue(row.aktif);
    group$("groupActiveWrap").hidden = false;
    dialogMessage("groupFormMessage");
    group$("groupDialog").showModal();
}

async function submitGroup(event) {
    event.preventDefault();
    const button = group$("saveGroupButton");
    button.disabled = true;
    button.textContent = "Menyimpan...";
    dialogMessage("groupFormMessage");
    try {
        let rpcName;
        let payload;
        if (groupState.editingCode) {
            rpcName = "owner_kelompok_update";
            payload = {
                p_kode: groupState.editingCode,
                p_nama: group$("groupName").value.trim(),
                p_tingkat: Number(group$("groupLevel").value),
                p_catatan: group$("groupNote").value.trim() || null,
                p_aktif: group$("groupActive").checked
            };
        } else {
            rpcName = "owner_kelompok_create";
            payload = {
                p_kode: group$("groupCode").value.trim(),
                p_nama: group$("groupName").value.trim(),
                p_jenis_bimbingan_kode: group$("groupType").value,
                p_tingkat: Number(group$("groupLevel").value),
                p_catatan: group$("groupNote").value.trim() || null
            };
        }
        const { error } = await groupDb.rpc(rpcName, payload);
        if (error) throw new Error(rpcError(error, rpcName));
        group$("groupDialog").close();
        groupMessage(groupState.editingCode ? "Kelompok berhasil diperbarui." : "Kelompok berhasil ditambahkan.", "success");
        await loadGroups();
    } catch (error) {
        dialogMessage("groupFormMessage", error.message || "Kelompok gagal disimpan.");
    } finally {
        button.disabled = false;
        button.textContent = "Simpan";
    }
}

function memberActive(row) {
    return activeValue(row.aktif ?? row.active);
}

function renderMembers() {
    const rows = groupState.members;
    group$("memberRows").innerHTML = rows.map((row) => {
        const active = memberActive(row);
        const code = groupEscape(row.siswa_kode);
        return `<tr><td>${code}</td><td>${groupEscape(row.siswa_nama || row.nama || "—")}</td><td><span class="group-status ${active ? "active" : "inactive"}">${active ? "Aktif" : "Nonaktif"}</span></td><td><div class="group-actions"><button type="button" data-member-action="toggle" data-code="${code}" data-active="${active}">${active ? "Nonaktifkan" : "Aktifkan kembali"}</button></div></td></tr>`;
    }).join("");
    const hasRows = rows.length > 0;
    group$("memberTableWrap").hidden = !hasRows;
    group$("memberState").hidden = hasRows;
    if (!hasRows) group$("memberState").textContent = "Belum ada anggota kelompok.";
}

async function loadMembers() {
    if (!groupState.currentGroup) return;
    group$("memberState").hidden = false;
    group$("memberState").textContent = "Memuat anggota...";
    group$("memberTableWrap").hidden = true;
    try {
        const { data, error } = await groupDb.rpc("owner_kelompok_anggota_list", {
            p_kelompok_kode: groupState.currentGroup.kode,
            p_search: null,
            p_aktif: null
        });
        if (error) throw new Error(rpcError(error, "owner_kelompok_anggota_list"));
        groupState.members = asRows(data, "owner_kelompok_anggota_list");
        renderMembers();
    } catch (error) {
        groupState.members = [];
        group$("memberState").hidden = false;
        group$("memberState").textContent = error.message || "Anggota kelompok gagal dimuat.";
        dialogMessage("membersMessage", error.message || "Anggota kelompok gagal dimuat.");
    }
}

function openMembers(code) {
    const group = groupState.groups.find((item) => String(item.kode) === String(code));
    if (!group) return;
    groupState.currentGroup = group;
    group$("membersTitle").textContent = "Anggota Kelompok";
    group$("membersGroupLabel").textContent = `${group.nama || group.kode} · ${group.kode}`;
    group$("studentSearch").value = "";
    group$("studentSearchResults").replaceChildren();
    group$("studentSearchState").hidden = true;
    dialogMessage("membersMessage");
    group$("membersDialog").showModal();
    void loadMembers();
}

async function searchStudents() {
    const requestId = ++groupState.studentSearchId;
    const term = group$("studentSearch").value.trim();
    const results = group$("studentSearchResults");
    results.replaceChildren();
    const stateElement = group$("studentSearchState");
    if (term.length < 2) {
        stateElement.hidden = true;
        return;
    }
    stateElement.hidden = false;
    stateElement.textContent = "Mencari siswa...";
    try {
        const pattern = `%${term}%`;
        const [byCode, byName] = await Promise.all([
            groupDb.from("master_siswa").select("kode,nama").ilike("kode", pattern).limit(30),
            groupDb.from("master_siswa").select("kode,nama").ilike("nama", pattern).limit(30)
        ]);
        if (requestId !== groupState.studentSearchId) return;
        if (byCode.error) throw byCode.error;
        if (byName.error) throw byName.error;
        const students = [...new Map([...(byCode.data || []), ...(byName.data || [])].map((item) => [String(item.kode), item])).values()];
        const joined = new Set(groupState.members.map((item) => String(item.siswa_kode)));
        const available = students.filter((student) => !joined.has(String(student.kode)));
        results.innerHTML = available.map((student) => `<li class="student-result"><span><strong>${groupEscape(student.kode)}</strong> · ${groupEscape(student.nama || "(tanpa nama)")}</span><button type="button" data-add-student="${groupEscape(student.kode)}">Tambah</button></li>`).join("");
        stateElement.textContent = available.length ? `${available.length} siswa ditemukan.` : "Tidak ada siswa yang cocok atau semua sudah menjadi anggota.";
    } catch (error) {
        if (requestId !== groupState.studentSearchId) return;
        stateElement.textContent = error.message || "Pencarian siswa gagal. Periksa akses baca master_siswa.";
    }
}

async function addMember(code) {
    if (!groupState.currentGroup) return;
    const buttons = [...group$("studentSearchResults").querySelectorAll("button")];
    buttons.forEach((button) => { button.disabled = true; });
    try {
        const { error } = await groupDb.rpc("owner_kelompok_anggota_add", {
            p_kelompok_kode: groupState.currentGroup.kode,
            p_siswa_kode: code
        });
        if (error) throw new Error(rpcError(error, "owner_kelompok_anggota_add"));
        dialogMessage("membersMessage", `Siswa ${code} berhasil ditambahkan.`);
        await loadMembers();
        await loadGroups();
        await searchStudents();
    } catch (error) {
        dialogMessage("membersMessage", error.message || "Siswa gagal ditambahkan.");
    } finally {
        buttons.forEach((button) => { button.disabled = false; });
    }
}

async function toggleMember(code, currentlyActive) {
    if (!groupState.currentGroup) return;
    const nextActive = !currentlyActive;
    const prompt = nextActive ? `Aktifkan kembali anggota ${code}?` : `Nonaktifkan anggota ${code}? Riwayatnya tetap disimpan.`;
    if (!window.confirm(prompt)) return;
    try {
        const { error } = await groupDb.rpc("owner_kelompok_anggota_update", {
            p_kelompok_kode: groupState.currentGroup.kode,
            p_siswa_kode: code,
            p_aktif: nextActive
        });
        if (error) throw new Error(rpcError(error, "owner_kelompok_anggota_update"));
        dialogMessage("membersMessage", nextActive ? "Anggota berhasil diaktifkan kembali." : "Anggota berhasil dinonaktifkan.");
        await loadMembers();
        await loadGroups();
    } catch (error) {
        dialogMessage("membersMessage", error.message || "Status anggota gagal diperbarui.");
    }
}

async function initGroupsPage() {
    const { data: { session }, error: sessionError } = await groupDb.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.replace("index.html"); return; }
    const { data: staff, error } = await groupDb.from("staff").select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (error) throw error;
    if (!staff || Number(staff.level) !== 4) { window.location.replace("dashboard.html"); return; }
    groupState.staff = staff;
    group$("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;

    const { data: types, error: typeError } = await groupDb.from("master_jenis_bimbingan").select("kode,nama").in("kode", ["REG", "PRK"]).order("kode");
    if (typeError) throw new Error(`Jenis kelompok REG/PRK gagal dimuat: ${typeError.message}`);
    groupState.types = types || [];
    setTypeOptions();
    document.body.hidden = false;

    group$("createGroupButton").addEventListener("click", openCreateGroup);
    group$("refreshGroupsButton").addEventListener("click", () => { void loadGroups(); });
    group$("groupSearch").addEventListener("input", () => {
        clearTimeout(groupState.groupSearchTimer);
        groupState.groupSearchTimer = setTimeout(() => { void loadGroups(); }, 250);
    });
    [group$("groupTypeFilter"), group$("groupStatusFilter")].forEach((field) => field.addEventListener("change", () => { void loadGroups(); }));
    group$("groupRows").addEventListener("click", (event) => handleGroupAction(event));
    group$("groupCards").addEventListener("click", (event) => handleGroupAction(event));
    group$("groupForm").addEventListener("submit", (event) => { void submitGroup(event); });
    group$("memberRows").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-member-action='toggle']");
        if (button) void toggleMember(button.dataset.code, button.dataset.active === "true");
    });
    group$("studentSearch").addEventListener("input", () => {
        clearTimeout(groupState.searchTimer);
        groupState.searchTimer = setTimeout(() => { void searchStudents(); }, 250);
    });
    group$("studentSearchResults").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-add-student]");
        if (button) void addMember(button.dataset.addStudent);
    });
    document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => group$(button.dataset.close).close()));
    await loadGroups();
}

function handleGroupAction(event) {
    const button = event.target.closest("button[data-group-action]");
    if (!button) return;
    if (button.dataset.groupAction === "edit") openEditGroup(button.dataset.code);
    if (button.dataset.groupAction === "members") openMembers(button.dataset.code);
}

initGroupsPage().catch((error) => {
    console.error("Halaman Kelompok Belajar gagal dimuat:", error);
    document.body.hidden = false;
    groupMessage(error.message || "Halaman Kelompok Belajar gagal dimuat.", "error");
    group$("groupState").textContent = error.message || "Periksa sesi, akses Owner, dan RPC Kelompok Belajar.";
});
