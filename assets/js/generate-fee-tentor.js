"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const digitsFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const TRANSACTION_TYPES = { 2: "Transport", 4: "Bonus", 6: "Reimbursement", 7: "Honorarium" };
const state = {
    staff: null,
    tentors: [],
    rows: [],
    baseline: [],
    loadedKey: "",
    loadedSelection: null,
    periodPaid: false,
    paymentStatusKnown: false,
    hasValidationHistory: false,
    saving: false,
    loadingId: 0,
    revisionTarget: null,
    rejectionTarget: null,
};

function escapeHtml(value) {
    return String(value ?? "-").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function setMessage(message, type = "") {
    $("pageMessage").textContent = message;
    $("pageMessage").className = `page-message${type ? ` ${type}` : ""}`;
}

function parseRpcData(data) {
    if (typeof data === "string") {
        try { return JSON.parse(data); } catch (_) { return data; }
    }
    return data;
}

function rpcSaveSucceeded(data) {
    const result = parseRpcData(data);
    if (result === true || String(result || "").trim().toLowerCase() === "success") return true;
    return Boolean(result && typeof result === "object" &&
        (result.success === true || String(result.success).toLowerCase() === "true" || String(result.status || "").toLowerCase() === "success"));
}

function getRows(data, rpcName) {
    const result = parseRpcData(data);
    if (Array.isArray(result)) return result;
    if (result && typeof result === "object") {
        for (const key of ["items", "tentor", "rows", "data"]) {
            if (Array.isArray(result[key])) return result[key];
        }
    }
    if (result == null) return [];
    throw new Error(`Format data RPC ${rpcName} tidak sesuai.`);
}

function selectedPeriod() {
    const month = Number($("month").value);
    const year = Number($("year").value);
    const monthPart = String(month).padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();
    return {
        start: `${year}-${monthPart}-01`,
        end: `${year}-${monthPart}-${String(lastDay).padStart(2, "0")}`,
        label: new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date(year, month - 1, 1))
    };
}

function selectionSnapshot() {
    const period = selectedPeriod();
    const tentorKode = $("teacherSelect").value;
    return { ...period, tentorKode, key: `${period.start}|${tentorKode}` };
}

function isDirty() {
    if (state.rows.length !== state.baseline.length) return true;
    return state.rows.some((row) => {
        const original = state.baseline.find((item) => item.id === row.id);
        return !original || row.status !== original.status || row.revisedAmount !== original.revisedAmount ||
            row.reason !== original.reason || row.rejectionReason !== original.rejectionReason || row.cancelled !== original.cancelled;
    });
}

function isCurrentViewEditable() {
    return Boolean(state.loadedKey) && state.loadedKey === selectionSnapshot().key && !state.periodPaid && state.paymentStatusKnown && !state.saving;
}

function money(value) {
    return currency.format(Number(value) || 0);
}

function cloneRows(rows) {
    return rows.map((row) => ({ ...row }));
}

function rowValue(row) {
    const amount = decisionAmount(row);
    return row.source === "kasbon" ? -Math.abs(amount) : amount;
}

function decisionAmount(row) {
    if (row.status === "rejected") return 0;
    if (row.status === "revised") {
        const revisedAmount = Number(row.revisedAmount);
        return Number.isSafeInteger(revisedAmount) && revisedAmount > 0 ? revisedAmount : 0;
    }
    return Number(row.originalAmount) || 0;
}

function draftTotals(rows = state.rows) {
    const activeRows = rows.filter((row) => !row.cancelled);
    const entitled = activeRows.filter((row) => !["kasbon", "added"].includes(row.source) && ["acc", "revised"].includes(row.status))
        .reduce((sum, row) => sum + decisionAmount(row), 0);
    const kasbon = activeRows.filter((row) => row.source === "kasbon" && ["acc", "revised"].includes(row.status))
        .reduce((sum, row) => sum + decisionAmount(row), 0);
    const added = activeRows.filter((row) => row.source === "added" && row.status === "acc")
        .reduce((sum, row) => sum + decisionAmount(row), 0);
    return { entitled: entitled + added, kasbon, payable: entitled + added - kasbon };
}

function renderSummary() {
    const activeRows = state.rows.filter((row) => !row.cancelled);
    const approvedRows = activeRows.filter((row) => row.status === "acc");
    const revisedRows = activeRows.filter((row) => row.status === "revised");
    const rejectedRows = activeRows.filter((row) => row.status === "rejected");
    const approvedRowsExcludingAdded = approvedRows.filter((row) => row.source !== "kasbon" && row.source !== "added");
    const approved = approvedRowsExcludingAdded.reduce((sum, row) => sum + rowValue(row), 0);
    const revised = revisedRows.filter((row) => row.source !== "kasbon").reduce((sum, row) => sum + rowValue(row), 0);
    const addedRows = activeRows.filter((row) => row.source === "added");
    const kasbon = draftTotals(activeRows).kasbon;
    $("summaryApproved").textContent = `${approvedRowsExcludingAdded.length} · ${money(approved)}`;
    $("summaryRevised").textContent = `${revisedRows.length} · ${money(revised)}`;
    $("summaryRejected").textContent = `${rejectedRows.length} · ${money(rejectedRows.reduce((sum, row) => sum + Math.abs(rowValue(row)), 0))}`;
    $("summaryAdded").textContent = `${addedRows.length} · ${money(addedRows.reduce((sum, row) => sum + rowValue(row), 0))}`;
    $("summaryKasbon").textContent = money(kasbon);
    $("summaryFinal").textContent = money(state.periodPaid ? 0 : draftTotals(activeRows).payable);
}

function statusMarkup(row) {
    if (state.periodPaid) return '<span class="validation-status paid">Sudah dibayar</span>';
    if (!state.paymentStatusKnown) return '<span class="validation-status unavailable">Status pembayaran tidak diketahui</span>';
    if (row.cancelled) return '<span class="validation-status cancelled">Dibatalkan</span>';
    if (row.status === "acc") return `<span class="validation-status approved">${row.source === "added" ? "ACC · tambahan" : row.validatedStatus === "ACC" ? "Sudah Divalidasi" : "ACC"}</span>`;
    if (row.status === "revised") return '<span class="validation-status revised">REVISI</span>';
    if (row.status === "rejected") return '<span class="validation-status rejected">DITOLAK</span>';
    return '<span class="validation-status pending">Belum Divalidasi</span>';
}

function renderTransactions() {
    const canEdit = isCurrentViewEditable();
    const liveRows = state.rows;
    if (!state.loadedKey) {
        $("transactionList").textContent = "Pilih periode dan tentor, lalu tampilkan transaksi.";
        $("openAddDialog").disabled = true;
    } else if (state.loadedKey !== selectionSnapshot().key) {
        const note = isDirty()
            ? "Filter berubah. Draft tetap dipertahankan; reset draft sebelum memuat pilihan lain."
            : "Filter berubah. Data yang terlihat masih dari pilihan sebelumnya; tampilkan pilihan baru untuk memuat ulang.";
        $("transactionList").innerHTML = `<p class="draft-preserved-note">${note}</p>` + renderTransactionRows(liveRows, false);
        $("openAddDialog").disabled = true;
    } else if (!liveRows.length) {
        $("transactionList").textContent = "Tidak ada transaksi pada periode ini.";
        $("openAddDialog").disabled = !canEdit;
    } else {
        $("transactionList").innerHTML = renderTransactionRows(liveRows, canEdit);
        $("openAddDialog").disabled = !canEdit;
    }
    $("resetDraftButton").disabled = !state.loadedKey || !isDirty() || state.periodPaid || state.saving;
    $("validationHistoryNotice").hidden = !state.hasValidationHistory;
    const hasPending = state.rows.some((row) => !row.cancelled && row.status === "pending");
    $("saveDraftButton").disabled = !canEdit || hasPending || state.saving;
    $("approveAllButton").disabled = !canEdit || eligibleBulkRows(["pending", "rejected", "revised"]).length === 0;
    $("rejectAllButton").disabled = !canEdit || eligibleBulkRows(["pending", "acc", "revised"]).length === 0;
    renderSummary();
}

function renderTransactionRows(rows, canEdit) {
    return rows.map((row) => {
        const value = rowValue(row);
        const actionsAllowed = canEdit && !row.cancelled && row.source !== "added";
        const reference = row.reference ? `<span class="transaction-reference">Referensi: ${escapeHtml(row.reference)}</span>` : "";
        const reason = [row.status === "revised" && row.reason ? `<p class="revision-reason"><strong>Alasan revisi:</strong> ${escapeHtml(row.reason)}</p>` : "", row.status === "rejected" && row.rejectionReason ? `<p class="revision-reason"><strong>Alasan penolakan:</strong> ${escapeHtml(row.rejectionReason)}</p>` : ""].join("");
        const validationLabel = row.validatedStatus
            ? `<p class="revision-reason"><strong>Validasi terakhir:</strong> ${escapeHtml(row.validatedStatus)}${row.validatedAmount == null ? "" : ` · Nominal hasil validasi ${money(row.validatedAmount)}`}${row.validatedStatus === "REVISI" && row.validatedReason ? `<br><strong>Alasan:</strong> ${escapeHtml(row.validatedReason)}` : ""}${row.validatedStatus === "DITOLAK" && row.validatedReason ? `<br><strong>Alasan:</strong> ${escapeHtml(row.validatedReason)}` : ""}</p>`
            : "";
        const hasRevision = Number(row.revisedAmount) > 0;
        const amount = hasRevision && ["revised", "rejected", "acc"].includes(row.status)
            ? `<div class="transaction-amount-comparison"><span>Nominal awal <strong>${money(row.originalAmount)}</strong></span><span>Nominal revisi <strong>${money(row.revisedAmount)}</strong></span></div>`
            : `<div class="transaction-amount"><span>${row.source === "kasbon" ? "Pengurang" : row.source === "added" ? "Nominal tambahan" : "Nominal estimasi"}</span><strong>${money(value)}</strong></div>`;
        const actionButtons = actionsAllowed
            ? `<div class="transaction-actions"><button type="button" class="small-action" data-action="acc" data-row-id="${escapeHtml(row.id)}" ${row.status === "acc" ? "disabled" : ""}>ACC</button><button type="button" class="small-action" data-action="revise" data-row-id="${escapeHtml(row.id)}" ${row.source === "added" || !["pending", "revised"].includes(row.status) ? "disabled" : ""}>${row.status === "revised" ? "Ubah Revisi" : "Revisi"}</button><button type="button" class="small-action reject-action" data-action="reject" data-row-id="${escapeHtml(row.id)}" ${row.status === "rejected" ? "disabled" : ""}>Tolak</button></div>`
            : "";
        return `<article class="validation-transaction ${row.source === "kasbon" ? "kasbon-transaction" : ""}"><div class="transaction-main"><div class="transaction-title-line"><h3>${escapeHtml(row.type)}</h3>${statusMarkup(row)}</div><p class="transaction-date">${escapeHtml(row.date || "-")}</p><p class="transaction-description">${escapeHtml(row.description || "Tanpa keterangan")}</p>${reference}${validationLabel}${reason}</div><div class="transaction-side">${amount}${actionButtons}</div></article>`;
    }).join("");
}

function mapBonusType(row) {
    const raw = row.jenis ?? row.jenis_transaksi ?? row.jenis_kode ?? row.p_jenis;
    if (TRANSACTION_TYPES[Number(raw)]) return TRANSACTION_TYPES[Number(raw)];
    const text = String(row.jenis_nama || row.jenis_transaksi_nama || raw || "").toLowerCase();
    if (text.includes("transport")) return "Transport";
    if (text.includes("reimburse")) return "Reimbursement";
    if (text.includes("honorarium")) return "Honorarium";
    return "Bonus";
}

function mapInitialRows(estimateTeacher, bonusRows, kasbonRows = []) {
    const rows = [];
    for (const item of Array.isArray(estimateTeacher?.items) ? estimateTeacher.items : []) {
        const itemType = String(item.tipe_data || "").toUpperCase();
        if (!["KBM", "KOMPENSASI_JAM_KOSONG"].includes(itemType)) continue;
        const isJamKosong = item.jam_kosong === true || item.jam_kosong === "true" || item.jam_kosong === 1 || itemType === "KOMPENSASI_JAM_KOSONG";
        rows.push({
            id: `kbm:${item.kode || item.kbm_kode || rows.length}`,
            source: "kbm",
            reference: item.kode || item.kbm_kode || "",
            date: item.tanggal || "",
            type: isJamKosong ? "Kompensasi Jam Kosong" : "Fee KBM",
            description: [item.jenis_bimbingan, item.kelompok_belajar, item.materi, item.catatan].filter(Boolean).join(" · "),
            originalAmount: Number(isJamKosong
                ? item.estimasi_kompensasi ?? item.nominal_kompensasi ?? item.kompensasi ?? item.estimasi_fee
                : item.estimasi_fee) || 0,
            status: "pending",
            cancelled: false
        });
    }
    for (const item of bonusRows) {
        rows.push({
            id: `bonus:${item.kode || item.id || rows.length}`,
            source: "bonus",
            reference: item.kode || "",
            date: item.tanggal || "",
            type: mapBonusType(item),
            description: item.catatan || item.keterangan || "",
            originalAmount: Number(item.nominal) || 0,
            status: "pending",
            cancelled: item.batal === true
        });
    }
    for (const item of kasbonRows) {
        rows.push({
            id: `kasbon:${item.kode}`,
            source: "kasbon",
            reference: item.kode || "",
            date: item.tanggal || "",
            type: "Kas bon",
            description: item.catatan || item.keterangan || item.referensi || "Kas bon",
            originalAmount: Math.abs(Number(item.nominal) || 0),
            status: "pending",
            cancelled: false
        });
    }
    return rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.type.localeCompare(b.type, "id"));
}

function validationSource(source) {
    const value = String(source || "").trim().toUpperCase();
    return ({ KBM: "kbm", BONUS: "bonus", KASBON: "kasbon" })[value] || "";
}

function applyValidationHistory(rows, historyRows) {
    const history = new Map();
    historyRows.forEach((item) => {
        const source = validationSource(item.sumber ?? item.source);
        if (source) history.set(`${source}|${String(item.referensi ?? item.reference ?? "")}`, item);
    });
    rows.forEach((row) => {
        const previous = history.get(`${row.source}|${String(row.reference || "")}`);
        if (!previous) return;
        const status = String(previous.status || "").trim().toUpperCase();
        if (!["ACC", "REVISI", "DITOLAK"].includes(status)) return;
        row.status = ({ ACC: "acc", REVISI: "revised", DITOLAK: "rejected" })[status];
        row.validatedStatus = status;
        row.validatedAmount = previous.nominal_final == null ? null : Number(previous.nominal_final);
        row.validatedReason = String(previous.alasan || "").trim();
        if (status === "REVISI" && Number.isSafeInteger(row.validatedAmount) && row.validatedAmount > 0) {
            row.revisedAmount = row.validatedAmount;
            row.reason = row.validatedReason;
        } else {
            delete row.revisedAmount;
            delete row.reason;
        }
        if (status === "DITOLAK") row.rejectionReason = row.validatedReason;
        else delete row.rejectionReason;
    });
}

async function loadValidation(event, { force = false } = {}) {
    if (state.saving) return;
    if (event) event.preventDefault();
    if (isDirty() && !force) {
        const original = state.loadedSelection;
        setMessage("Draft masih aktif. Gunakan Reset/Batal sebelum memuat periode atau tentor lain.", "error");
        if (original) {
            $("month").value = original.month;
            $("year").value = original.year;
            $("teacherSelect").value = original.tentorKode;
        }
        renderTransactions();
        return;
    }

    const requestId = ++state.loadingId;
    const selection = selectionSnapshot();
    if (!selection.tentorKode) {
        setMessage("Pilih tentor aktif terlebih dahulu.", "error");
        return;
    }
    setMessage("");
    state.loadedKey = "";
    state.rows = [];
    state.baseline = [];
    state.hasValidationHistory = false;
    state.periodPaid = false;
    state.paymentStatusKnown = false;
    $("periodPaymentStatus").hidden = true;
    renderSummary();
    $("transactionList").textContent = "Memuat rincian transaksi, status pembayaran, dan kas bon...";
    $("loadButton").disabled = true;
    $("openAddDialog").disabled = true;
    $("saveDraftButton").disabled = true;
    try {
        const [estimateResponse, bonusResponse, paymentResponse, validationResponse] = await Promise.all([
            db.rpc("estimasi_fee_tentor_semua", { p_tanggal_awal: selection.start, p_tanggal_akhir: selection.end }),
            db.from("tentor_bonus").select("*").eq("tentor_kode", selection.tentorKode).gte("tanggal", selection.start).lte("tanggal", selection.end).order("tanggal", { ascending: true }),
            db.rpc("pembayaran_tentor_rekap", { p_periode: selection.start }),
            db.rpc("validasi_fee_tentor_riwayat", { p_tentor_kode: selection.tentorKode, p_periode: selection.start })
        ]);
        if (requestId !== state.loadingId || selection.key !== selectionSnapshot().key) return;
        if (estimateResponse.error) throw estimateResponse.error;
        if (bonusResponse.error) throw bonusResponse.error;
        if (paymentResponse.error) throw paymentResponse.error;
        if (validationResponse.error) throw validationResponse.error;

        const estimateRows = getRows(estimateResponse.data, "estimasi_fee_tentor_semua");
        const estimateTeacher = estimateRows.find((row) => String(row.tentor_kode ?? row.kode ?? "") === String(selection.tentorKode));
        if (!estimateTeacher) throw new Error("Data estimasi tentor terpilih tidak ditemukan.");
        const paymentRows = getRows(paymentResponse.data, "pembayaran_tentor_rekap");
        const payment = paymentRows.find((row) => String(row.tentor_kode ?? "") === String(selection.tentorKode));
        const { data: kasbonData, error: kasbonError } = await db.rpc("tentor_kasbon_list", {
            p_periode: selection.start,
            p_tentor_kode: selection.tentorKode
        });
        if (kasbonError) throw new Error(`Rincian kode kasbon tidak dapat dimuat: ${kasbonError.message}`);
        const kasbonRows = getRows(kasbonData, "tentor_kasbon_list");

        state.rows = mapInitialRows(estimateTeacher, bonusResponse.data || [], kasbonRows || []);
        const validationRows = getRows(validationResponse.data, "validasi_fee_tentor_riwayat");
        state.hasValidationHistory = validationRows.length > 0;
        applyValidationHistory(state.rows, validationRows);
        state.baseline = cloneRows(state.rows);
        state.loadedKey = selection.key;
        state.loadedSelection = { month: $("month").value, year: $("year").value, tentorKode: selection.tentorKode };
        state.paymentStatusKnown = Boolean(payment);
        state.periodPaid = payment?.sudah_dibayar === true || payment?.sudah_dibayar === "true";
        if (!state.periodPaid) {
            try {
                const stored = JSON.parse(localStorage.getItem(draftStorageKey()) || "null");
                const saved = Array.isArray(stored) ? stored : stored?.rows;
                const baseIds = new Set(state.baseline.map((row) => row.id));
                const keepStoredRows = !Array.isArray(stored) || validationRows.length === 0;
                if (keepStoredRows && Array.isArray(saved) && saved.filter((row) => row.source !== "added").every((row) => baseIds.has(row.id)) && state.baseline.every((row) => saved.some((item) => item.id === row.id))) {
                    state.rows = saved;
                    state.rows.forEach((row) => {
                        if (row.status !== "revised") {
                            delete row.revisedAmount;
                            delete row.reason;
                        }
                    });
                    if (!Array.isArray(stored) && stored?.saved === true) state.baseline = cloneRows(state.rows);
                }
            } catch (_) { /* Abaikan draft browser yang tidak dapat dibaca. */ }
        }
        $("previewPeriod").textContent = `${selection.label} · ${estimateTeacher.tentor || estimateTeacher.nama || selection.tentorKode} (${selection.tentorKode})`;
        $("transactionPanel").hidden = false;
        $("periodPaymentStatus").hidden = false;
        $("periodPaymentStatus").className = `period-payment-status ${state.periodPaid ? "paid" : state.paymentStatusKnown ? "unpaid" : "unknown"}`;
        $("periodPaymentStatus").textContent = state.periodPaid
            ? "Periode tentor ini sudah dibayar. Validasi, tambahan, revisi, dan simpan dinonaktifkan."
            : state.paymentStatusKnown
                ? "Periode belum dibayar. Perubahan validasi hanya berupa draft sementara."
                : "Status pembayaran tentor tidak ditemukan; tindakan validasi dinonaktifkan.";
        renderTransactions();
    } catch (error) {
        if (requestId !== state.loadingId) return;
        state.loadedKey = "";
        $("transactionList").textContent = "Data transaksi gagal dimuat.";
        setMessage(error?.message || "Validasi fee gagal dimuat.", "error");
    } finally {
        if (requestId === state.loadingId) $("loadButton").disabled = false;
    }
}

function applyAcc(row) {
    if (!["pending", "rejected", "revised"].includes(row.status) && !(row.source === "added" && row.status === "added")) return;
    row.status = "acc";
    delete row.revisedAmount;
    delete row.reason;
    delete row.rejectionReason;
    persistDraft();
    renderTransactions();
}

function eligibleBulkRows(statuses) {
    return state.rows.filter((row) => !row.cancelled && row.source !== "added" && statuses.includes(row.status));
}

function openRevision(row) {
    state.revisionTarget = row;
    $("revisionOriginal").textContent = money(row.originalAmount);
    $("revisionAmount").value = digitsFormat.format(row.status === "revised" ? row.revisedAmount : row.originalAmount);
    $("revisionReason").value = row.status === "revised" ? row.reason : "";
    $("revisionDialog").showModal();
}

function parseAmount(value) {
    const digits = String(value || "").replace(/\D/g, "");
    const amount = Number(digits);
    return Number.isSafeInteger(amount) && amount > 0 ? amount : NaN;
}

function resetDraft() {
    if (!state.loadedKey || state.periodPaid) return;
    if (!window.confirm("Batalkan semua keputusan, revisi, penolakan, dan transaksi tambahan pada draft ini?")) return;
    state.rows = cloneRows(state.baseline);
    clearSavedDraft();
    setMessage("Semua perubahan draft dibatalkan.", "success");
    renderTransactions();
}

function saveDraft() {
    if (!isCurrentViewEditable() || state.rows.some((row) => !row.cancelled && row.status === "pending")) return;

    const items = [];
    for (const row of state.rows) {
        if (row.source === "added" || row.cancelled) continue;
        if (!row.reference) {
            setMessage("Simpan dibatalkan: salah satu transaksi tidak memiliki kode referensi.", "error");
            return;
        }
        const item = {
            sumber: row.source === "kbm" ? "KBM" : row.source === "bonus" ? "BONUS" : "KASBON",
            referensi: row.reference,
            status: ({ acc: "ACC", revised: "REVISI", rejected: "DITOLAK" })[row.status]
        };
        // Apply the exact same status-based amount rule used by the on-screen summary.
        const effectiveAmount = decisionAmount(row);
        if (!Number.isSafeInteger(effectiveAmount) || effectiveAmount < 0) {
            setMessage("Nominal transaksi tidak valid. Draft tidak disimpan.", "error");
            return;
        }
        if (row.status === "revised") {
            const revisedAmount = Number(row.revisedAmount);
            const reason = String(row.reason || "").trim();
            if (!Number.isSafeInteger(revisedAmount) || revisedAmount <= 0 || !reason) {
                setMessage("Setiap transaksi REVISI wajib memiliki nominal revisi dan alasan.", "error");
                return;
            }
            item.revised_amount = effectiveAmount;
            item.reason = reason;
        }
        if (row.status === "rejected") {
            const reason = String(row.rejectionReason || "").trim();
            if (!reason) {
                setMessage("Setiap transaksi DITOLAK wajib memiliki alasan.", "error");
                return;
            }
            item.reason = reason;
        }
        if (!item.status) {
            setMessage("Masih ada transaksi yang belum memiliki keputusan valid.", "error");
            return;
        }
        items.push(item);
    }

    const tambahan = state.rows.filter((row) => row.source === "added").map((row) => ({
        jenis: ({ Transport: 2, Bonus: 4, Reimbursement: 6, Honorarium: 7 })[row.type],
        tanggal: row.date,
        nominal: Number(row.originalAmount),
        catatan: String(row.description || "").trim()
    }));
    if (tambahan.some((row) => !row.jenis || !row.tanggal || !Number.isSafeInteger(row.nominal) || row.nominal <= 0)) {
        setMessage("Data transaksi tambahan tidak valid. Periksa jenis, tanggal, dan nominal.", "error");
        return;
    }

    const selection = selectionSnapshot();
    state.saving = true;
    renderTransactions();
    $("loadButton").disabled = true;
    [$("month"), $("year"), $("teacherSelect")].forEach((field) => { field.disabled = true; });
    setMessage("Menyimpan validasi fee...");
    db.rpc("validasi_fee_tentor_simpan", {
        p_tentor_kode: selection.tentorKode,
        p_periode: selection.start,
        p_items: items,
        p_tambahan: tambahan
    }).then(({ data, error }) => {
        if (error) throw error;
        if (!rpcSaveSucceeded(data)) throw new Error("RPC validasi_fee_tentor_simpan belum mengonfirmasi keberhasilan. Filter dan draft tetap dipertahankan.");
        resetAfterSuccessfulSave();
        setMessage("Validasi fee berhasil disimpan. Filter dan draft telah direset.", "success");
    }).catch((error) => {
        state.saving = false;
        $("loadButton").disabled = false;
        [$("month"), $("year"), $("teacherSelect")].forEach((field) => { field.disabled = false; });
        renderTransactions();
        setMessage(error?.message || "Validasi fee gagal disimpan.", "error");
    });
}

function resetAfterSuccessfulSave() {
    const oldDraftKey = draftStorageKey();
    if (oldDraftKey) {
        try { localStorage.removeItem(oldDraftKey); } catch (_) { /* Reset layar tetap dilakukan jika storage tidak tersedia. */ }
    }

    const now = new Date();
    $("month").value = String(now.getMonth() + 1);
    $("year").value = String(now.getFullYear());
    $("teacherSelect").value = "";
    [$("month"), $("year"), $("teacherSelect")].forEach((field) => { field.disabled = false; });
    $("loadButton").disabled = false;

    state.rows = [];
    state.baseline = [];
    state.loadedKey = "";
    state.hasValidationHistory = false;
    state.loadedSelection = null;
    state.periodPaid = false;
    state.paymentStatusKnown = false;
    state.saving = false;
    state.revisionTarget = null;
    state.rejectionTarget = null;

    $("previewPeriod").textContent = "Pilih periode dan tentor untuk memuat rincian.";
    $("periodPaymentStatus").hidden = true;
    $("transactionPanel").hidden = true;
    renderTransactions();
}

function draftStorageKey() { return state.loadedKey && state.staff?.kode ? `validasi-fee-tentor:${state.staff.kode}:${state.loadedKey}` : ""; }

function persistDraft() {
    const key = draftStorageKey();
    if (!key || !state.baseline.length) return;
    try { localStorage.setItem(key, JSON.stringify({ version: 2, rows: state.rows })); } catch (_) { /* Draft tetap aktif di halaman jika storage tidak tersedia. */ }
}

function clearSavedDraft() {
    const key = draftStorageKey();
    if (key) localStorage.removeItem(key);
}

function applyBulkApproval() {
    if (!isCurrentViewEditable()) return;
    const targets = eligibleBulkRows(["pending", "rejected", "revised"]);
    if (!targets.length) return;
    targets.forEach((row) => {
        row.status = "acc";
        delete row.revisedAmount;
        delete row.reason;
        delete row.rejectionReason;
    });
    persistDraft();
    renderTransactions();
}

function openRejectDialog(row = null) {
    if (!isCurrentViewEditable()) return;
    state.rejectionTarget = row;
    $("rejectionContext").textContent = row ? `${row.type} · ${row.date || "tanpa tanggal"} · ${money(rowValue(row))}` : "Alasan ini akan diterapkan ke semua transaksi BELUM DIPERIKSA, ACC, dan REVISI.";
    $("rejectionForm").reset();
    $("rejectionOtherWrap").hidden = true;
    $("rejectionOther").required = false;
    $("rejectionDialog").showModal();
}

function applyRejection(reason) {
    const targets = state.rejectionTarget
        ? [state.rejectionTarget]
        : eligibleBulkRows(["pending", "acc", "revised"]);
    targets.forEach((row) => {
        row.status = "rejected";
        delete row.revisedAmount;
        delete row.reason;
        row.rejectionReason = reason;
    });
    state.rejectionTarget = null;
    persistDraft();
    renderTransactions();
}

function openAddDialog() {
    if (!isCurrentViewEditable()) return;
    const period = selectedPeriod();
    $("addDate").min = period.start;
    $("addDate").max = period.end;
    $("addDate").value = period.start;
    $("addForm").reset();
    $("addDate").value = period.start;
    $("addDialog").showModal();
}

function closeDialog(id) {
    const dialog = $(id);
    if (dialog?.open) dialog.close();
}

function handleTransactionActions(event) {
    const button = event.target.closest("button[data-action][data-row-id]");
    if (!button || !isCurrentViewEditable()) return;
    const row = state.rows.find((item) => item.id === button.dataset.rowId);
    if (!row || row.cancelled) return;
    if (button.dataset.action === "acc") applyAcc(row);
    if (button.dataset.action === "revise" && ["pending", "revised"].includes(row.status) && row.source !== "added") openRevision(row);
    if (button.dataset.action === "reject" && row.status !== "rejected") openRejectDialog(row);
}

function invalidatePendingLoad() {
    state.loadingId += 1;
    $("loadButton").disabled = false;
    if (state.loadedKey && state.loadedKey !== selectionSnapshot().key) {
        setMessage(isDirty()
            ? "Filter berubah. Draft tetap berada di halaman; reset draft sebelum memuat pilihan lain."
            : "Filter berubah. Tampilkan pilihan baru untuk memuat data periode dan tentor tersebut.", isDirty() ? "error" : "");
    }
    renderTransactions();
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
    document.body.hidden = false;
    $("validationContent").hidden = false;
    $("loadingState").hidden = true;

    $("validationFilterForm").addEventListener("submit", (event) => { void loadValidation(event); });
    $("transactionList").addEventListener("click", handleTransactionActions);
    $("openAddDialog").addEventListener("click", openAddDialog);
    $("approveAllButton").addEventListener("click", applyBulkApproval);
    $("rejectAllButton").addEventListener("click", () => openRejectDialog());
    $("resetDraftButton").addEventListener("click", resetDraft);
    $("saveDraftButton").addEventListener("click", saveDraft);
    [$("month"), $("year"), $("teacherSelect")].forEach((field) => field.addEventListener("change", invalidatePendingLoad));

    $("revisionForm").addEventListener("submit", (event) => {
        event.preventDefault();
        const row = state.revisionTarget;
        const amount = parseAmount($("revisionAmount").value);
        const reason = $("revisionReason").value.trim();
        if (!row || !isCurrentViewEditable() || !["pending", "revised"].includes(row.status)) return;
        if (!Number.isSafeInteger(amount)) { setMessage("Nominal revisi harus lebih besar dari Rp 0.", "error"); return; }
        if (!reason) { setMessage("Alasan revisi wajib diisi.", "error"); return; }
        row.status = "revised";
        row.revisedAmount = amount;
        row.reason = reason;
        persistDraft();
        closeDialog("revisionDialog");
        setMessage("");
        renderTransactions();
    });
    $("rejectionReasonType").addEventListener("change", () => {
        const isOther = $("rejectionReasonType").value === "Lainnya";
        $("rejectionOtherWrap").hidden = !isOther;
        $("rejectionOther").required = isOther;
        if (!isOther) $("rejectionOther").value = "";
    });
    $("rejectionForm").addEventListener("submit", (event) => {
        event.preventDefault();
        if (!isCurrentViewEditable()) return;
        const choice = $("rejectionReasonType").value;
        const other = $("rejectionOther").value.trim();
        if (choice === "Lainnya" && !other) { setMessage("Keterangan alasan penolakan wajib diisi.", "error"); return; }
        applyRejection(choice === "Lainnya" ? `Lainnya: ${other}` : choice);
        closeDialog("rejectionDialog");
        setMessage("");
    });
    $("addForm").addEventListener("submit", (event) => {
        event.preventDefault();
        const period = selectedPeriod();
        const date = $("addDate").value;
        const amount = parseAmount($("addAmount").value);
        if (!isCurrentViewEditable()) return;
        if (!date || date < period.start || date > period.end) { setMessage("Tanggal tambahan harus berada dalam periode yang dipilih.", "error"); return; }
        if (!Number.isSafeInteger(amount)) { setMessage("Nominal tambahan harus lebih besar dari Rp 0.", "error"); return; }
        const type = TRANSACTION_TYPES[Number($("addType").value)];
        state.rows.push({
            id: `added:${Date.now()}:${state.rows.length}`,
            source: "added",
            reference: "Draft baru",
            date,
            type,
            description: $("addNote").value.trim(),
            originalAmount: amount,
            status: "acc",
            cancelled: false
        });
        persistDraft();
        closeDialog("addDialog");
        $("addForm").reset();
        setMessage("");
        renderTransactions();
    });
    $("revisionAmount").addEventListener("input", (event) => { event.target.value = digitsFormat.format(Number(event.target.value.replace(/\D/g, "")) || 0); });
    $("addAmount").addEventListener("input", (event) => { event.target.value = digitsFormat.format(Number(event.target.value.replace(/\D/g, "")) || 0); });
    document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => closeDialog(button.dataset.closeDialog)));
}

initialize().catch((error) => {
    document.body.hidden = false;
    $("loadingState").hidden = true;
    setMessage(error?.message || "Halaman Validasi Fee Tentor gagal dimuat.", "error");
});
