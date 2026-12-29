"use strict";

const COST_SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const COST_SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const costDb = window.supabase.createClient(COST_SUPABASE_URL, COST_SUPABASE_KEY);
const cost$ = (id) => document.getElementById(id);
const costState = { staff: null, classes: [], tariffs: [], formMode: "REG", editTariffCode: null, loadingTariffs: false };
const costCurrency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const costDigits = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const costEscape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

function costMessage(message = "", kind = "") {
    const element = cost$("pageMessage");
    element.textContent = message;
    element.className = `page-message${kind ? ` ${kind}` : ""}`;
}

function isMissingCostRpc(error) {
    return error?.code === "PGRST202" || error?.code === "42883" || /could not find the function|function .* does not exist|schema cache/i.test(error?.message || "");
}

function costRpcError(error, rpcName) {
    if (isMissingCostRpc(error)) return `RPC ${rpcName} belum tersedia di Supabase.`;
    return error?.message || `RPC ${rpcName} gagal dijalankan.`;
}

function formatCost(value) {
    return costCurrency.format(Number(value) || 0);
}

function readAmount(value) {
    const digits = String(value || "").replace(/\D/g, "");
    if (!digits) return NaN;
    const amount = Number(digits);
    return Number.isSafeInteger(amount) ? amount : NaN;
}

function formatAmountInput(input) {
    const amount = readAmount(input.value);
    input.value = Number.isSafeInteger(amount) ? costDigits.format(amount) : "";
}

function formatEffectiveDate(value) {
    if (!value) return "—";
    const date = String(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return String(value);
    return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Jakarta" })
        .format(new Date(`${date}T00:00:00+07:00`));
}

function activeCost(value) {
    return value === true || value === 1 || /^(true|1|aktif|active)$/i.test(String(value ?? ""));
}

function statusCost(value) {
    const active = activeCost(value);
    return `<span class="cost-status ${active ? "active" : "inactive"}">${active ? "Aktif" : "Nonaktif"}</span>`;
}

function classNameFor(row) {
    const found = costState.classes.find((item) => String(item.kode) === String(row.kelas_kode ?? row.kelas ?? ""));
    return row.kelas_nama || (typeof row.kelas === "string" && row.kelas !== row.kelas_kode ? row.kelas : "") || found?.nama || row.kelas_kode || row.kelas || "—";
}

function classRecordFor(row) {
    return costState.classes.find((item) => String(item.kode) === String(row.kelas_kode ?? row.kelas ?? ""));
}

function classSort(row) {
    const klass = classRecordFor(row);
    return [Number(row.tingkat ?? klass?.tingkat) || 0, String(klass?.nama || classNameFor(row)), String(row.kelas_kode ?? "")];
}

function tariffRow(row, kind) {
    const id = row.kode ?? "";
    const qty = Number(row.qty) || 0;
    return `<tr><td>${kind === "REG" ? "Bulanan" : `${qty} pertemuan`}</td><td>${formatCost(row.nominal)}</td><td>${costEscape(formatEffectiveDate(row.tanggal_berlaku))}</td><td>${statusCost(row.aktif)}</td><td><button class="secondary-button cost-button cost-edit-button" type="button" data-edit-tariff="${costEscape(id)}" data-edit-kind="${kind}">Edit</button></td></tr>`;
}

function renderGroupedTariffs(rows, kind) {
    const byClass = new Map();
    rows.forEach((row) => {
        const key = String(row.kelas_kode ?? row.kelas ?? classNameFor(row));
        if (!byClass.has(key)) byClass.set(key, []);
        byClass.get(key).push(row);
    });
    return [...byClass.entries()].sort(([, a], [, b]) => {
        const sa = classSort(a[0]); const sb = classSort(b[0]);
        return sa[0] - sb[0] || sa[1].localeCompare(sb[1], "id") || sa[2].localeCompare(sb[2], "id");
    }).map(([, classRows]) => {
        const first = classRows[0];
        classRows.sort((a, b) => String(b.tanggal_berlaku || "").localeCompare(String(a.tanggal_berlaku || "")));
        const heading = `${first.tingkat ?? classRecordFor(first)?.tingkat ? `Tingkat ${first.tingkat ?? classRecordFor(first)?.tingkat} · ` : ""}${classNameFor(first)}`;
        const subtypeMarkup = kind === "REG"
            ? `<div class="cost-tariff-subgroup"><h4>REG · Reguler</h4>${tariffTable(classRows, kind)}</div>`
            : ["PRI", "PRK"].map((type) => {
                const typeRows = classRows.filter((row) => String(row.jenis_bimbingan_kode ?? row.jenis_kode ?? "").toUpperCase() === type)
                    .sort((a, b) => (Number(a.qty) || 0) - (Number(b.qty) || 0) || String(b.tanggal_berlaku || "").localeCompare(String(a.tanggal_berlaku || "")));
                return typeRows.length ? `<div class="cost-tariff-subgroup"><h4>${type} · ${type === "PRI" ? "Privat" : "Privat Kelompok"}</h4>${tariffTable(typeRows, kind)}</div>` : "";
            }).join("");
        return `<section class="cost-class-group"><header class="cost-class-heading"><span>Kelas</span><h3>${costEscape(heading)}</h3></header>${subtypeMarkup}</section>`;
    }).join("");
}

function tariffTable(rows, kind) {
    return `<div class="cost-table-wrap"><table class="cost-table"><thead><tr><th>${kind === "REG" ? "Tarif" : "Paket"}</th><th>Nominal</th><th>Berlaku mulai</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${rows.map((row) => tariffRow(row, kind)).join("")}</tbody></table></div>`;
}

function renderTariffs() {
    const reg = costState.tariffs.filter((row) => String(row.jenis_bimbingan_kode ?? row.jenis_kode ?? "").toUpperCase() === "REG");
    const packages = costState.tariffs.filter((row) => ["PRI", "PRK"].includes(String(row.jenis_bimbingan_kode ?? row.jenis_kode ?? "").toUpperCase()));
    cost$("regTableWrap").innerHTML = renderGroupedTariffs(reg, "REG");
    cost$("packageTableWrap").innerHTML = renderGroupedTariffs(packages, "PACKAGE");
    cost$("regTableWrap").hidden = reg.length === 0;
    cost$("packageTableWrap").hidden = packages.length === 0;
    cost$("regState").hidden = reg.length > 0;
    cost$("packageState").hidden = packages.length > 0;
    if (!reg.length) cost$("regState").textContent = "Belum ada tarif REG.";
    if (!packages.length) cost$("packageState").textContent = "Belum ada harga paket PRI/PRK.";
}

async function loadRegistrationFee() {
    cost$("registrationState").hidden = false;
    cost$("registrationState").textContent = "Memuat nominal biaya pendaftaran...";
    try {
        const { data, error } = await costDb.rpc("owner_biaya_pendaftaran_get");
        if (error) throw new Error(costRpcError(error, "owner_biaya_pendaftaran_get"));
        const nominal = typeof data === "number" || typeof data === "string"
            ? Number(data)
            : Number(data?.nominal ?? data?.biaya_pendaftaran ?? data?.p_nominal);
        if (!Number.isFinite(nominal) || nominal < 0) throw new Error("Format nominal biaya pendaftaran dari RPC tidak sesuai.");
        cost$("registrationAmount").value = costDigits.format(nominal);
        cost$("registrationState").hidden = true;
    } catch (error) {
        cost$("registrationState").textContent = error.message || "Biaya pendaftaran gagal dimuat.";
        cost$("registrationState").hidden = false;
    }
}

async function loadTariffs() {
    if (costState.loadingTariffs) return false;
    costState.loadingTariffs = true;
    cost$("regState").hidden = false;
    cost$("regState").textContent = "Memuat tarif REG...";
    cost$("packageState").hidden = false;
    cost$("packageState").textContent = "Memuat harga paket...";
    cost$("regTableWrap").hidden = true;
    cost$("packageTableWrap").hidden = true;
    try {
        const { data, error } = await costDb.rpc("owner_tarif_list");
        if (error) throw new Error(costRpcError(error, "owner_tarif_list"));
        let rows = data;
        if (typeof rows === "string") {
            try { rows = JSON.parse(rows); } catch (_) { throw new Error("Format respons RPC owner_tarif_list tidak valid."); }
        }
        if (rows && !Array.isArray(rows)) rows = rows.items || rows.tarif || rows.rows || rows.data;
        if (!Array.isArray(rows)) throw new Error("Format respons RPC owner_tarif_list tidak valid.");
        costState.tariffs = rows;
        renderTariffs();
        return true;
    } catch (error) {
        costState.tariffs = [];
        cost$("regState").textContent = error.message || "Tarif REG gagal dimuat.";
        cost$("packageState").textContent = error.message || "Harga paket gagal dimuat.";
        cost$("regState").hidden = false;
        cost$("packageState").hidden = false;
        return false;
    } finally {
        costState.loadingTariffs = false;
    }
}

async function loadClasses() {
    const { data, error } = await costDb.from("master_kelas")
        .select("kode,nama,tingkat")
        .eq("aktif", true)
        .order("tingkat", { ascending: true });
    if (error) throw error;
    costState.classes = data || [];
    const options = costState.classes.map((row) => `<option value="${costEscape(row.kode)}">${costEscape(row.nama || row.kode)}</option>`).join("");
    cost$("classCode").innerHTML = '<option value="">Pilih kelas</option>' + options;
    cost$("classCode").disabled = costState.classes.length === 0;
    cost$("addRegButton").disabled = costState.classes.length === 0;
    cost$("addPackageButton").disabled = costState.classes.length === 0;
    if (costState.tariffs.length) renderTariffs();
    if (!costState.classes.length) costMessage("Belum ada master kelas aktif yang dapat dipilih.", "error");
}

async function saveRegistrationFee(event) {
    event.preventDefault();
    const nominal = readAmount(cost$("registrationAmount").value);
    if (!Number.isSafeInteger(nominal) || nominal < 0) {
        costMessage("Nominal biaya pendaftaran harus berupa angka Rupiah yang valid.", "error");
        return;
    }
    const button = cost$("saveRegistrationButton");
    button.disabled = true;
    button.textContent = "Menyimpan...";
    try {
        const { error } = await costDb.rpc("owner_biaya_pendaftaran_update", { p_nominal: nominal });
        if (error) throw new Error(costRpcError(error, "owner_biaya_pendaftaran_update"));
        costMessage("Biaya pendaftaran berhasil disimpan.", "success");
        await loadRegistrationFee();
    } catch (error) {
        costMessage(error.message || "Biaya pendaftaran gagal disimpan.", "error");
    } finally {
        button.disabled = false;
        button.textContent = "Simpan Biaya";
    }
}

function openTariffDialog(mode) {
    costState.formMode = mode;
    costState.editTariffCode = null;
    cost$("tariffForm").reset();
    cost$("tariffFormMessage").textContent = "";
    const isPackage = mode === "PACKAGE";
    cost$("tariffCodeField").hidden = true;
    cost$("tariffClassField").hidden = false;
    cost$("tariffDialogTitle").textContent = isPackage ? "Tambah Harga Paket PRI/PRK" : "Tambah Tarif REG Bulanan";
    cost$("saveTariffButton").textContent = "Simpan Tarif";
    cost$("packageTypeField").hidden = !isPackage;
    cost$("packageType").required = isPackage;
    cost$("quantityField").hidden = !isPackage;
    cost$("packageQty").required = isPackage;
    cost$("classCode").required = true;
    cost$("packageQty").value = "1";
    cost$("classCode").value = "";
    cost$("tariffAmount").value = "";
    cost$("effectiveDate").value = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    cost$("tariffDialog").showModal();
}

function openEditTariff(code) {
    const tariff = costState.tariffs.find((row) => String(row.kode ?? "") === String(code));
    if (!tariff) {
        costMessage("Tarif yang dipilih tidak ditemukan. Muat ulang daftar tarif lalu coba lagi.", "error");
        return;
    }
    const tariffCode = String(tariff.kode ?? "");
    if (!tariffCode) {
        costMessage("Kode tarif tidak tersedia dari owner_tarif_list; tarif ini tidak dapat diedit.", "error");
        return;
    }
    costState.formMode = "EDIT";
    costState.editTariffCode = tariffCode;
    cost$("tariffForm").reset();
    cost$("tariffFormMessage").textContent = "";
    cost$("tariffDialogTitle").textContent = "Edit Tarif";
    cost$("tariffCode").value = tariffCode;
    cost$("tariffCodeField").hidden = false;
    cost$("packageTypeField").hidden = true;
    cost$("quantityField").hidden = true;
    cost$("tariffClassField").hidden = true;
    cost$("packageType").required = false;
    cost$("packageQty").required = false;
    cost$("classCode").required = false;
    cost$("tariffAmount").value = costDigits.format(Number(tariff.nominal) || 0);
    cost$("effectiveDate").value = String(tariff.tanggal_berlaku || "").slice(0, 10);
    cost$("saveTariffButton").textContent = "Simpan Perubahan";
    cost$("tariffDialog").showModal();
}

async function saveTariff(event) {
    event.preventDefault();
    const message = cost$("tariffFormMessage");
    const nominal = readAmount(cost$("tariffAmount").value);
    const effectiveDate = cost$("effectiveDate").value;
    if (!Number.isSafeInteger(nominal) || nominal <= 0) { message.textContent = "Nominal harus lebih besar dari Rp 0."; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) { message.textContent = "Tanggal mulai berlaku wajib diisi."; return; }

    if (costState.formMode === "EDIT") {
        if (!costState.editTariffCode) { message.textContent = "Kode tarif tidak tersedia. Tutup form dan pilih tarif kembali."; return; }
        const button = cost$("saveTariffButton");
        button.disabled = true;
        button.textContent = "Menyimpan...";
        message.textContent = "";
        try {
            const { error } = await costDb.rpc("owner_tarif_update", {
                p_kode: costState.editTariffCode,
                p_nominal: nominal,
                p_tanggal_berlaku: effectiveDate
            });
            if (error) throw new Error(costRpcError(error, "owner_tarif_update"));
            cost$("tariffDialog").close();
            costMessage("Tarif berhasil diperbarui.", "success");
            await loadTariffs();
        } catch (error) {
            message.textContent = error.message || "Tarif gagal diperbarui.";
        } finally {
            button.disabled = false;
            button.textContent = "Simpan Perubahan";
        }
        return;
    }

    const kind = costState.formMode === "REG" ? "REG" : cost$("packageType").value;
    const classCode = cost$("classCode").value;
    const qty = costState.formMode === "REG" ? 1 : Number(cost$("packageQty").value);
    if (!["REG", "PRI", "PRK"].includes(kind)) { message.textContent = "Pilih jenis tarif yang valid."; return; }
    if (!classCode || !costState.classes.some((row) => String(row.kode) === classCode)) { message.textContent = "Pilih kelas aktif dari daftar."; return; }
    if (!Number.isSafeInteger(qty) || qty < 1) { message.textContent = "Jumlah pertemuan harus berupa bilangan bulat minimal 1."; return; }
    if (!Number.isSafeInteger(nominal) || nominal <= 0) { message.textContent = "Nominal harus lebih besar dari Rp 0."; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) { message.textContent = "Tanggal mulai berlaku wajib diisi."; return; }

    const button = cost$("saveTariffButton");
    button.disabled = true;
    button.textContent = "Menyimpan...";
    message.textContent = "";
    try {
        const { error } = await costDb.rpc("owner_tarif_create", {
            p_jenis_bimbingan_kode: kind,
            p_kelas_kode: classCode,
            p_qty: qty,
            p_nominal: nominal,
            p_tanggal_berlaku: effectiveDate
        });
        if (error) throw new Error(costRpcError(error, "owner_tarif_create"));
        cost$("tariffDialog").close();
        costMessage("Tarif baru berhasil ditambahkan.", "success");
        await loadTariffs();
    } catch (error) {
        message.textContent = error.message || "Tarif gagal disimpan.";
    } finally {
        button.disabled = false;
        button.textContent = "Simpan Tarif";
    }
}

async function initCostPage() {
    const { data: { session }, error: sessionError } = await costDb.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.replace("index.html"); return; }
    const { data: staff, error } = await costDb.from("staff")
        .select("kode,nama,email,level")
        .eq("email", session.user.email)
        .maybeSingle();
    if (error) throw error;
    if (!staff || Number(staff.level) !== 4) {
        document.body.hidden = false;
        costMessage("Akses ditolak. Halaman Pengaturan Biaya hanya untuk Owner.", "error");
        window.setTimeout(() => window.location.replace("dashboard.html"), 1300);
        return;
    }
    costState.staff = staff;
    cost$("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    document.body.hidden = false;

    cost$("registrationForm").addEventListener("submit", (event) => { void saveRegistrationFee(event); });
    cost$("addRegButton").addEventListener("click", () => openTariffDialog("REG"));
    cost$("addPackageButton").addEventListener("click", () => openTariffDialog("PACKAGE"));
    [cost$("regTableWrap"), cost$("packageTableWrap")].forEach((container) => container.addEventListener("click", (event) => {
        const button = event.target.closest("[data-edit-tariff]");
        if (button) openEditTariff(button.dataset.editTariff);
    }));
    cost$("tariffForm").addEventListener("submit", (event) => { void saveTariff(event); });
    [cost$("registrationAmount"), cost$("tariffAmount")].forEach((input) => input.addEventListener("input", () => formatAmountInput(input)));
    document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => cost$("tariffDialog").close()));

    const results = await Promise.allSettled([loadClasses(), loadRegistrationFee(), loadTariffs()]);
    const classFailure = results[0].status === "rejected" ? results[0].reason : null;
    if (classFailure) costMessage(`Master kelas gagal dimuat: ${classFailure.message || "Periksa akses baca master_kelas."}`, "error");
}

initCostPage().catch((error) => {
    console.error("Pengaturan Biaya gagal dimuat:", error);
    document.body.hidden = false;
    costMessage(error.message || "Halaman Pengaturan Biaya gagal dimuat. Periksa sesi dan hak akses Owner.", "error");
});
