"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { actor: null, groups: [], replacements: [], rows: [], editingRefno: null };
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const timeText = (value) => value ? String(value).slice(0, 5) : "—";
const formatDate = (value) => value ? dateFmt.format(new Date(`${value}T12:00:00+07:00`)) : "—";
const formatDateTime = (value) => value ? new Date(value).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "—";
const todayJakarta = () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date()).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
};

function getErrorMessage(error) {
    const message = error?.message || "Terjadi kesalahan.";
    if (error?.code === "PGRST202" || error?.code === "42883" || /function .* does not exist|could not find the function|schema cache/i.test(message)) {
        return "RPC izin tidak ditemukan. Pastikan fungsi database sudah tersedia.";
    }
    if (/permission|not allowed|akses ditolak/i.test(message)) return "Anda tidak memiliki akses untuk melakukan tindakan ini.";
    return message;
}

async function loadActor() {
    const { data, error } = await supabaseClient.rpc("kbm_actor");
    if (error) throw error;
    if (Array.isArray(data) && data.length !== 1) throw new Error("RPC kbm_actor tidak mengembalikan tepat satu identitas.");
    const actor = Array.isArray(data) ? data[0] : data;
    const level = Number(actor?.actor_level);
    if (!actor?.actor_kode || ![2, 3, 4].includes(level)) throw new Error("Akun tidak memiliki akses ke modul izin.");
    if (level === 2 && !actor.actor_tentor_kode) throw new Error("Identitas tentor akun level 2 belum tersedia dari kbm_actor.");
    return { kode: actor.actor_kode, level, tentorKode: actor.actor_tentor_kode || null };
}

async function loadGroups() {
    const { data, error } = await supabaseClient.from("kelompok_belajar")
        .select("kode,nama,aktif").eq("aktif", true).order("nama", { ascending: true });
    if (error) throw error;
    state.groups = data || [];
    $("formGroup").innerHTML = '<option value="">Pilih kelompok belajar</option>' +
        state.groups.map((group) => `<option value="${escapeHtml(group.kode)}">${escapeHtml(group.nama)} (${escapeHtml(group.kode)})</option>`).join("");
}

async function loadReplacements() {
    const today = todayJakarta();
    const { data, error } = await supabaseClient.from("master_tentor")
        .select("kode,nama,aktif,tanggal_bergabung,tanggal_resign")
        .eq("aktif", true)
        .lte("tanggal_bergabung", today)
        .or(`tanggal_resign.is.null,tanggal_resign.gte.${today}`)
        .order("nama", { ascending: true });
    if (error) throw error;
    state.replacements = data || [];
    $("formReplacement").innerHTML = '<option value="">Belum ditentukan</option>' +
        state.replacements.map((teacher) => `<option value="${escapeHtml(teacher.kode)}">${escapeHtml(teacher.nama || teacher.kode)} (${escapeHtml(teacher.kode)})</option>`).join("");
}

async function loadRows() {
    $("listState").hidden = false;
    $("listState").textContent = "Memuat daftar izin...";
    $("desktopTableWrap").hidden = true;
    $("izinCards").innerHTML = "";
    const { data, error } = await supabaseClient.rpc("izin_tentor_list", { p_refno: null });
    if (error) {
        $("listState").textContent = "Daftar izin tidak dapat dimuat.";
        throw error;
    }
    if (!Array.isArray(data)) {
        $("listState").textContent = "Format daftar izin tidak valid.";
        throw new Error("Format daftar izin dari izin_tentor_list tidak valid.");
    }
    state.rows = data;
    $("listSubtitle").textContent = state.actor.level === 2
        ? "Daftar izin milik Anda. Anda dapat mengedit pengajuan sendiri."
        : "Menampilkan seluruh izin tentor.";
    renderRows();
}

function visibleRows() {
    const term = $("filterSearch").value.trim().toLowerCase();
    if (!term) return state.rows;
    return state.rows.filter((row) =>
        `${row.refno} ${row.tentor_pengaju_nama || ""} ${row.tentor_pengaju_kode || ""} ${row.kelompok_belajar_nama || ""} ${row.kelompok_belajar_kode || ""} ${row.alasan || ""}`.toLowerCase().includes(term));
}

function rowActions(row) {
    const isOwner = state.actor.level === 2 && row.tentor_pengaju_kode === state.actor.tentorKode;
    const isUsed = row.sudah_digunakan === true;
    return `<div class="row-actions izin-actions">
        <button class="small-action" type="button" data-action="copy" data-refno="${escapeHtml(row.refno)}">Salin refno</button>
        <button class="small-action" type="button" data-action="history" data-refno="${escapeHtml(row.refno)}">Riwayat</button>
        ${isOwner && !isUsed ? `<button class="small-action" type="button" data-action="edit" data-refno="${escapeHtml(row.refno)}">Edit</button>` : ""}
        ${isUsed ? `<span class="field-hint">Sudah digunakan \u2014 tidak dapat diedit</span>` : ""}
    </div>`;
}

function renderRows() {
    const rows = visibleRows();
    $("listState").hidden = rows.length > 0;
    $("listState").textContent = rows.length ? "" : "Tidak ada izin yang sesuai.";
    $("desktopTableWrap").hidden = rows.length === 0;
    const rowMarkup = (row) => {
        const group = `${row.kelompok_belajar_nama || "—"} (${row.kelompok_belajar_kode || "—"})`;
        const applicant = `${row.tentor_pengaju_nama || "—"} (${row.tentor_pengaju_kode || "—"})`;
        const replacement = row.tentor_pengganti_kode
            ? `${row.tentor_pengganti_nama || "—"} (${row.tentor_pengganti_kode})`
            : "Belum ditentukan";
        return `<tr>
            <td><div class="cell-primary">${escapeHtml(row.refno)}</div><div class="cell-secondary">${formatDate(row.tanggal)}</div></td>
            <td>${escapeHtml(timeText(row.jam_mulai))}</td>
            <td>${escapeHtml(applicant)}</td><td>${escapeHtml(group)}</td>
            <td>${escapeHtml(replacement)}</td><td class="reason-cell">${escapeHtml(row.alasan)}</td>
            <td>${rowActions(row)}</td>
        </tr>`;
    };
    $("izinTableBody").innerHTML = rows.map(rowMarkup).join("");
    $("izinCards").innerHTML = rows.map((row) => {
        const applicant = `${row.tentor_pengaju_nama || "—"} (${row.tentor_pengaju_kode || "—"})`;
        const replacement = row.tentor_pengganti_kode
            ? `${row.tentor_pengganti_nama || "—"} (${row.tentor_pengganti_kode})`
            : "Belum ditentukan";
        return `<article class="izin-card">
            <header><h3>${escapeHtml(row.refno)}</h3><span class="status-pill">${formatDate(row.tanggal)}</span></header>
            <p><strong>Jam mulai:</strong> ${escapeHtml(timeText(row.jam_mulai))}</p>
            <p><strong>Pengaju:</strong> ${escapeHtml(applicant)}</p>
            <p><strong>Kelompok:</strong> ${escapeHtml(row.kelompok_belajar_nama || "—")} (${escapeHtml(row.kelompok_belajar_kode || "—")})</p>
            <p><strong>Pengganti:</strong> ${escapeHtml(replacement)}</p>
            <p><strong>Alasan:</strong> ${escapeHtml(row.alasan || "—")}</p>${rowActions(row)}
        </article>`;
    }).join("");
}

function resetForm() {
    $("izinForm").reset();
    state.editingRefno = null;
    $("formStart").value = "";
    $("startTimeButton").textContent = "Pilih jam";
    $("formTitle").textContent = "Ajukan Izin";
    $("saveIzinButton").textContent = "Simpan Izin";
    $("cancelEditButton").hidden = true;
    $("formMessage").textContent = "";
    $("refnoResult").hidden = true;
}

function editRow(refno) {
    const row = state.rows.find((item) => item.refno === refno);
    if (!row || state.actor.level !== 2 || row.tentor_pengaju_kode !== state.actor.tentorKode || row.sudah_digunakan === true) {
        $("pageMessage").textContent = "Izin tidak ditemukan atau bukan milik Anda.";
        return;
    }
    state.editingRefno = row.refno;
    $("formDate").value = row.tanggal;
    $("formStart").value = timeText(row.jam_mulai);
    $("startTimeButton").textContent = timeText(row.jam_mulai);
    $("formGroup").value = row.kelompok_belajar_kode;
    $("formReason").value = row.alasan || "";
    $("formReplacement").value = row.tentor_pengganti_kode || "";
    $("formTitle").textContent = `Edit Izin ${row.refno}`;
    $("saveIzinButton").textContent = "Simpan Perubahan";
    $("cancelEditButton").hidden = false;
    $("formMessage").textContent = "";
    $("refnoResult").hidden = true;
    $("izinFormSection").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitForm(event) {
    event.preventDefault();
    const date = $("formDate").value;
    const start = $("formStart").value;
    const groupCode = $("formGroup").value;
    const reason = $("formReason").value.trim();
    const replacement = $("formReplacement").value || null;
    const today = todayJakarta();
    $("formDate").min = today;
    if (!date || !start || !groupCode || !reason) {
        $("formMessage").textContent = "Tanggal, jam mulai, kelompok, dan alasan wajib diisi.";
        return;
    }
    if (date < today) {
        $("formMessage").textContent = "Tanggal izin tidak boleh kurang dari hari ini.";
        return;
    }
    if (!state.groups.some((group) => group.kode === groupCode && group.aktif)) {
        $("formMessage").textContent = "Pilih kelompok belajar yang aktif.";
        return;
    }
    if (replacement && !state.replacements.some((teacher) => teacher.kode === replacement)) {
        $("formMessage").textContent = "Pilih tentor pengganti dari daftar tentor aktif.";
        return;
    }

    const button = $("saveIzinButton");
    button.disabled = true;
    button.textContent = "Menyimpan...";
    $("formMessage").textContent = "";
    $("pageMessage").textContent = "";
    try {
        if (state.editingRefno) {
            const { error } = await supabaseClient.rpc("izin_tentor_update", {
                p_refno: state.editingRefno,
                p_tanggal: date,
                p_jam_mulai: start,
                p_kelompok_belajar_kode: groupCode,
                p_tentor_pengganti_kode: replacement,
                p_alasan: reason
            });
            if (error) throw error;
            const updatedRefno = state.editingRefno;
            resetForm();
            $("pageMessage").textContent = `Izin ${updatedRefno} berhasil diperbarui.`;
            try {
                await loadRows();
            } catch (loadError) {
                $("pageMessage").textContent += ` Daftar belum dapat dimuat ulang: ${getErrorMessage(loadError)}`;
            }
        } else {
            const { data, error } = await supabaseClient.rpc("izin_tentor_create", {
                p_tanggal: date,
                p_jam_mulai: start,
                p_kelompok_belajar_kode: groupCode,
                p_tentor_pengganti_kode: replacement,
                p_alasan: reason
            });
            if (error) throw error;
            if (typeof data !== "string" || !data) throw new Error("RPC izin_tentor_create tidak mengembalikan refno.");
            $("createdRefno").textContent = data;
            $("refnoResult").hidden = false;
            $("pageMessage").textContent = "Izin berhasil disimpan.";
            resetForm();
            $("createdRefno").textContent = data;
            $("refnoResult").hidden = false;
            try {
                await loadRows();
            } catch (loadError) {
                $("pageMessage").textContent += ` Daftar belum dapat dimuat ulang: ${getErrorMessage(loadError)}`;
            }
            $("refnoResult").scrollIntoView({ behavior: "smooth", block: "center" });
        }
    } catch (error) {
        $("formMessage").textContent = getErrorMessage(error);
    } finally {
        button.disabled = false;
        button.textContent = state.editingRefno ? "Simpan Perubahan" : "Simpan Izin";
    }
}

function historySnapshot(data) {
    if (!data) return '<div class="history-empty">Belum ada data sebelumnya.</div>';
    const items = [
        ["Tanggal", formatDate(data.tanggal)],
        ["Jam mulai", timeText(data.jam_mulai)],
        ["Kelompok", data.kelompok_belajar_kode],
        ["Tentor pengganti", data.tentor_pengganti_kode || "Belum ditentukan"],
        ["Alasan", data.alasan]
    ];
    return `<div class="history-snapshot">${items.map(([label, value]) => `<div><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value || "—")}</span></div>`).join("")}</div>`;
}

async function showHistory(refno) {
    $("historyTitle").textContent = `Riwayat ${refno}`;
    $("historyContent").innerHTML = '<div class="history-empty">Memuat riwayat...</div>';
    $("historyDialog").showModal();
    try {
        const { data, error } = await supabaseClient.rpc("izin_tentor_history", { p_refno: refno });
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error("Format riwayat izin tidak valid.");
        $("historyContent").innerHTML = data.length ? data.map((entry) => `<article class="history-entry">
            <header><h3>${entry.aksi === "CREATE" ? "Pengajuan dibuat" : "Perubahan izin"}</h3><time>${escapeHtml(formatDateTime(entry.changed_at))}</time></header>
            <p>Diubah oleh: ${escapeHtml(entry.changed_by || "—")}</p>
            ${historySnapshot(entry.data_lama)}
            <div class="history-current"><strong>Data ${entry.aksi === "CREATE" ? "pengajuan" : "setelah perubahan"}</strong>${historySnapshot(entry.data_baru)}</div>
        </article>`).join("") : '<div class="history-empty">Belum ada riwayat perubahan.</div>';
    } catch (error) {
        $("historyContent").innerHTML = `<div class="history-empty">${escapeHtml(getErrorMessage(error))}</div>`;
    }
}

async function copyRefno(refno) {
    try {
        await navigator.clipboard.writeText(refno);
        $("pageMessage").textContent = `Refno ${refno} disalin.`;
    } catch (error) {
        $("pageMessage").textContent = `Gagal menyalin refno: ${getErrorMessage(error)}`;
    }
}

function bindTimePicker() {
    let pickerState = null;
    const drawClock = () => {
        if (!pickerState) return;
        const hourMode = pickerState.mode === "hour";
        $("timePickerCaption").textContent = hourMode ? "Pilih jam" : "Pilih menit";
        $("hourPreview").textContent = String(pickerState.hour).padStart(2, "0");
        $("minutePreview").textContent = String(pickerState.minute).padStart(2, "0");
        $("hourPreview").classList.toggle("active", hourMode);
        $("minutePreview").classList.toggle("active", !hourMode);
        const values = hourMode ? Array.from({ length: 24 }, (_, i) => i) : Array.from({ length: 12 }, (_, i) => i * 5);
        const face = $("clockFace"), radius = face.clientWidth * .4, innerRadius = face.clientWidth * .2, center = face.clientWidth / 2;
        $("clockNumbers").innerHTML = values.map((value, index) => {
            const slot = hourMode ? value % 12 : index;
            const r = hourMode && value >= 12 ? innerRadius : radius;
            const angle = slot / 12 * Math.PI * 2 - Math.PI / 2;
            const x = center + Math.cos(angle) * r, y = center + Math.sin(angle) * r;
            const selected = hourMode ? value === pickerState.hour : value === pickerState.minute;
            return `<button type="button" class="clock-number ${selected ? "selected" : ""}" data-clock-value="${value}" style="left:${x}px;top:${y}px">${String(value).padStart(2, "0")}</button>`;
        }).join("");
        const current = hourMode ? pickerState.hour : pickerState.minute;
        const rotation = (hourMode ? current % 12 / 12 : current / 60) * 360;
        const length = hourMode && current >= 12 ? innerRadius - 13 : radius - 13;
        $("clockHand").style.height = `${length}px`;
        $("clockHand").style.transform = `translate(-50%,-100%) rotate(${rotation}deg)`;
    };
    $("startTimeButton").addEventListener("click", () => {
        const [hour, minute] = ($("formStart").value || "09:00").split(":").map(Number);
        pickerState = { hour, minute, mode: "hour" };
        $("timeDialog").showModal();
        drawClock();
    });
    $("clockNumbers").addEventListener("click", (event) => {
        const button = event.target.closest("[data-clock-value]");
        if (!button || !pickerState) return;
        const value = Number(button.dataset.clockValue);
        if (pickerState.mode === "hour") {
            pickerState.hour = value;
            pickerState.mode = "minute";
        } else {
            pickerState.minute = value;
        }
        drawClock();
    });
    $("hourPreview").addEventListener("click", () => { if (pickerState) { pickerState.mode = "hour"; drawClock(); } });
    $("minutePreview").addEventListener("click", () => { if (pickerState) { pickerState.mode = "minute"; drawClock(); } });
    $("clockFace").addEventListener("pointerup", (event) => {
        if (!pickerState || event.target.closest(".clock-number")) return;
        const rect = $("clockFace").getBoundingClientRect();
        const dx = event.clientX - rect.left - rect.width / 2, dy = event.clientY - rect.top - rect.height / 2;
        let angle = Math.atan2(dy, dx) + Math.PI / 2;
        if (angle < 0) angle += Math.PI * 2;
        if (pickerState.mode === "hour") {
            const slot = Math.round(angle / (Math.PI / 6)) % 12;
            pickerState.hour = (Math.hypot(dx, dy) < rect.width * .29 ? slot + 12 : slot) % 24;
            pickerState.mode = "minute";
        } else {
            pickerState.minute = (Math.round(angle / (Math.PI * 2) * 12) % 12) * 5;
        }
        drawClock();
    });
    $("confirmTime").addEventListener("click", () => {
        if (!pickerState) return;
        $("formStart").value = `${String(pickerState.hour).padStart(2, "0")}:${String(pickerState.minute).padStart(2, "0")}`;
        $("startTimeButton").textContent = $("formStart").value;
        $("timeDialog").close();
    });
    document.querySelector("[data-close-time]").addEventListener("click", () => $("timeDialog").close());
    window.addEventListener("resize", () => { if ($("timeDialog").open) drawClock(); });
}

function bindEvents() {
    $("formDate").min = todayJakarta();
    $("izinForm").addEventListener("submit", submitForm);
    $("cancelEditButton").addEventListener("click", resetForm);
    $("refreshButton").addEventListener("click", () => loadRows().catch((error) => { $("pageMessage").textContent = getErrorMessage(error); }));
    $("filterSearch").addEventListener("input", renderRows);
    $("izinTableBody").addEventListener("click", handleRowAction);
    $("izinCards").addEventListener("click", handleRowAction);
    $("copyCreatedRefno").addEventListener("click", () => copyRefno($("createdRefno").textContent));
    document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
    bindTimePicker();
}

function handleRowAction(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const { action, refno } = button.dataset;
    if (action === "copy") copyRefno(refno);
    if (action === "history") showHistory(refno);
    if (action === "edit") editRow(refno);
}

async function initialize() {
    $("saveIzinButton").disabled = true;
    const { data: { session }, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (!session) {
        window.location.href = "index.html";
        return;
    }
    state.actor = await loadActor();
    $("profileDetail").textContent = `${session.user?.email || "Akun"} · ${state.actor.kode}`;
    $("izinFormSection").hidden = state.actor.level !== 2;
    bindEvents();
    if (state.actor.level === 2) await Promise.all([loadGroups(), loadReplacements()]);
    await loadRows();
    $("saveIzinButton").disabled = false;
}

initialize().catch((error) => {
    $("pageMessage").textContent = getErrorMessage(error);
    $("listState").textContent = "Modul izin tidak dapat dimuat.";
    $("formMessage").textContent = getErrorMessage(error);
});
