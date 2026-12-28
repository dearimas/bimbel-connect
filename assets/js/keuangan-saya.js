"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const rupiah = new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
});
const dateFormatter = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta"
});
const state = {
    requestId: 0,
    transactions: [],
    selectedCategory: null,
    groups: new Map(),
    kbmGroups: new Map()
};
const CATEGORIES = [
    {
        id: "kbm",
        label: "Fee KBM",
        summaryKey: "kbm",
        summaryCardId: "summaryKbmCard",
        summaryValueId: "summaryKbm",
        referenceLabel: "Kode KBM/Referensi",
        referenceFields: ["kode_kbm", "kbm_kode", "referensi", "kode"]
    },
    {
        id: "transport",
        label: "Transport",
        summaryKey: "transport",
        summaryCardId: "summaryTransportCard",
        summaryValueId: "summaryTransport",
        referenceLabel: "Referensi",
        referenceFields: ["referensi", "kode_referensi", "kode"]
    },
    {
        id: "reimbursement",
        label: "Reimbursement",
        summaryKey: "reimbursement",
        summaryCardId: "summaryReimbursementCard",
        summaryValueId: "summaryReimbursement",
        referenceLabel: "Referensi",
        referenceFields: ["referensi", "kode_referensi", "kode"]
    },
    {
        id: "bonus",
        label: "Bonus",
        summaryKey: "bonus",
        summaryCardId: "summaryBonusCard",
        summaryValueId: "summaryBonus",
        referenceLabel: "Referensi",
        referenceFields: ["referensi", "kode_referensi", "kode"]
    },
    {
        id: "honorarium",
        label: "Honorarium",
        summaryKey: "honorarium",
        summaryCardId: "summaryHonorariumCard",
        summaryValueId: "summaryHonorarium",
        referenceLabel: "Referensi",
        referenceFields: ["referensi", "kode_referensi", "kode"]
    }
];

function escapeHtml(value) {
    return String(value ?? "—").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function currentJakartaMonth() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit"
    }).formatToParts(new Date())
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}`;
}

function formatMoney(value) {
    if (value == null || value === "") return "—";
    const amount = Number(value);
    return Number.isFinite(amount) ? rupiah.format(amount) : "—";
}

function hasPositiveAmount(value) {
    const amount = Number(value);
    return Number.isFinite(amount) && amount > 0;
}

function formatDate(value) {
    if (value == null || value === "") return "—";
    const datePart = String(value).slice(0, 10);
    const date = new Date(`${datePart}T12:00:00+07:00`);
    return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

function parseResponse(data) {
    if (typeof data === "string") {
        try {
            data = JSON.parse(data);
        } catch {
            throw new Error("Format data RPC tidak sesuai.");
        }
    }

    if (!data || typeof data !== "object" || Array.isArray(data) ||
        !data.ringkasan || typeof data.ringkasan !== "object" ||
        !Array.isArray(data.transaksi) ||
        !Object.prototype.hasOwnProperty.call(data, "pembayaran") ||
        (data.pembayaran != null &&
            (typeof data.pembayaran !== "object" || Array.isArray(data.pembayaran)))) {
        throw new Error("Format data RPC tidak sesuai.");
    }

    if (data.transaksi.some((transaction) =>
        !transaction || typeof transaction !== "object" || Array.isArray(transaction))) {
        throw new Error("Format riwayat transaksi tidak sesuai.");
    }

    return data;
}

function isKasbonType(transaction) {
    const typeFields = [
        "jenis_transaksi",
        "jenis_transaksi_kode",
        "jenis_transaksi_id",
        "jenis_id",
        "jenis_kode",
        "jenis"
    ];
    return typeFields.some((field) => String(transaction[field] ?? "").trim() === "3") ||
        /^kas\s*bon$/i.test(String(transaction.jenis_nama ?? "").trim());
}

function showError(message) {
    $("loadingState").hidden = true;
    $("financeContent").hidden = true;
    $("pageMessage").textContent = message;
    $("retryButton").hidden = false;
}

function renderSummary(summary) {
    $("summaryTotalBersih").textContent = formatMoney(summary.total_bersih);
    CATEGORIES.forEach((category) => {
        const amount = summary[category.summaryKey];
        $(category.summaryCardId).hidden = !hasPositiveAmount(amount);
        $(category.summaryValueId).textContent = formatMoney(amount);
    });
}

function firstValue(record, fields) {
    for (const field of fields) {
        if (record[field] != null && record[field] !== "") return record[field];
    }
    return null;
}

async function loadGroups(transactions) {
    const references = [...new Set(transactions
        .filter((transaction) => transactionCategory(transaction) === "kbm")
        .map((transaction) => firstValue(transaction, CATEGORIES[0].referenceFields))
        .filter((reference) => reference != null)
        .map(String))];

    const [groupsResult, kbmResult] = await Promise.all([
        supabaseClient
            .from("kelompok_belajar")
            .select("kode,nama,tingkat"),
        references.length
            ? supabaseClient
                .from("kbm")
                .select("kode,kelompok_belajar_kode")
                .in("kode", references)
            : Promise.resolve({ data: [], error: null })
    ]);

    if (groupsResult.error) {
        console.warn("Keuangan Saya: kelompok belajar tidak dapat dimuat.", groupsResult.error?.code || "unknown");
    }

    if (kbmResult.error) {
        console.warn("Keuangan Saya: kelompok pada transaksi KBM tidak dapat dimuat.", kbmResult.error?.code || "unknown");
    }

    return {
        groups: new Map((groupsResult.data || []).map((group) => [String(group.kode), group])),
        kbmGroups: new Map((kbmResult.data || []).map((row) => [
            String(row.kode),
            row.kelompok_belajar_kode
        ]))
    };
}

function resolveGroup(transaction) {
    const nestedGroup = typeof transaction.kelompok_belajar === "object"
        ? transaction.kelompok_belajar
        : null;
    const code = firstValue(transaction, [
        "kelompok_belajar_kode",
        "kelompok_kode",
        "kode_kelompok",
        "kelompok_belajar_kode_kbm"
    ]) || state.kbmGroups.get(String(firstValue(transaction, CATEGORIES[0].referenceFields))) ||
        (typeof transaction.kelompok_belajar === "string" &&
            state.groups.has(String(transaction.kelompok_belajar))
            ? transaction.kelompok_belajar
            : nestedGroup?.kode);
    const masterGroup = code != null ? state.groups.get(String(code)) : null;
    const name = nestedGroup?.nama
        || firstValue(transaction, [
            "kelompok_belajar_nama",
            "kelompok_nama",
            "nama_kelompok",
            "kelompok_belajar_nama_kbm"
        ])
        || masterGroup?.nama
        || (typeof transaction.kelompok_belajar === "string"
            && !state.groups.has(String(transaction.kelompok_belajar))
            ? transaction.kelompok_belajar
            : null);
    const level = nestedGroup?.tingkat
        || firstValue(transaction, [
            "kelompok_tingkat",
            "tingkat_kelompok",
            "tingkat"
        ])
        || masterGroup?.tingkat
        || null;

    if (!name && !code) return null;

    const levelText = level != null && level !== ""
        ? (/kelas/i.test(String(level)) ? String(level) : `Kelas ${String(level)}`)
        : null;
    const parts = [name, levelText].filter(Boolean);
    if (code != null && code !== "") parts.push(`(${String(code)})`);
    return parts.join(" · ");
}

function renderPayment(payment) {
    const isPaid = payment != null;
    $("paymentStatus").textContent = isPaid ? "Sudah Dibayar" : "Belum Dibayar";
    $("paymentStatus").classList.toggle("empty", !isPaid);
    $("unpaidMessage").hidden = isPaid;
    $("paymentDetails").hidden = !isPaid;

    if (!isPaid) return;

    $("paymentCode").textContent = firstValue(payment, [
        "kode",
        "pembayaran_kode",
        "kode_pembayaran"
    ]) ?? "—";
    $("paymentDate").textContent = formatDate(firstValue(payment, [
        "tanggal_bayar",
        "tanggal_pembayaran",
        "tanggal"
    ]));
    $("paymentAmount").textContent = formatMoney(payment.nominal_transfer);
    const method = String(payment.metode_pembayaran || "").toLowerCase();
    $("paymentMethod").textContent = method ? method.toUpperCase() : "Tidak tercatat";
    const isTransfer = method === "transfer";
    $("paymentBankRow").hidden = !isTransfer;
    $("paymentAccountRow").hidden = !isTransfer;
    $("paymentAccountNameRow").hidden = !isTransfer;
    if (isTransfer) {
        $("paymentBank").textContent = firstValue(payment, ["bank_rekening"]) ?? "—";
        $("paymentAccount").textContent = firstValue(payment, ["no_rekening"]) ?? "—";
        $("paymentAccountName").textContent = firstValue(payment, ["nama_rekening"]) ?? "—";
    }
}

function transactionCategory(transaction) {
    if (isKasbonType(transaction)) return null;

    const typeFields = [
        "jenis_nama",
        "jenis_transaksi_nama",
        "jenis_transaksi",
        "jenis",
        "kategori",
        "tipe"
    ];
    const type = typeFields
        .map((field) => String(transaction[field] ?? "").trim().toLowerCase())
        .join(" ");

    if (/\breimburse(?:ment)?\b/.test(type)) return "reimbursement";
    if (/\bhonorarium\b/.test(type)) return "honorarium";
    if (/\btransport(?:asi)?\b/.test(type)) return "transport";
    if (/\bbonus\b/.test(type)) return "bonus";
    if (/\bkbm\b/.test(type)) return "kbm";
    return null;
}

function updateCategoryButtonState() {
    $("categoryButtons").querySelectorAll("button[data-category]").forEach((button) => {
        const isSelected = button.dataset.category === state.selectedCategory;
        button.setAttribute("aria-expanded", String(isSelected));
        button.classList.toggle("selected", isSelected);
    });
}

function closeCategoryDetail() {
    state.selectedCategory = null;
    $("categoryDetail").hidden = true;
    $("categoryDetailTitle").textContent = "";
    $("categoryDetailList").innerHTML = "";
    $("emptyCategoryDetail").hidden = true;
    updateCategoryButtonState();
}

function renderCategoryButtons(summary) {
    const categories = CATEGORIES.filter((category) =>
        hasPositiveAmount(summary[category.summaryKey]));
    $("emptyCategories").hidden = categories.length > 0;
    $("categoryButtons").innerHTML = categories.map((category) => `
        <button
            class="category-button category-${category.id}"
            type="button"
            data-category="${category.id}"
            aria-controls="categoryDetail"
            aria-expanded="false"
        >
            <span>Detail ${escapeHtml(category.label)}</span>
            <strong>${escapeHtml(formatMoney(summary[category.summaryKey]))}</strong>
        </button>
    `).join("");
    closeCategoryDetail();
}

function renderCategoryDetail(category) {
    const rows = state.transactions.filter((transaction) =>
        transactionCategory(transaction) === category.id);
    $("categoryDetailTitle").textContent = `Detail ${category.label}`;
    $("categoryDetail").hidden = false;
    $("emptyCategoryDetail").hidden = rows.length > 0;

    if (rows.length === 0) {
        $("categoryDetailList").innerHTML = "";
        return;
    }

    $("categoryDetailList").innerHTML = rows.map((transaction) => {
        const details = [
            { label: "Tanggal", value: formatDate(transaction.tanggal) },
            {
                label: category.referenceLabel,
                value: firstValue(transaction, category.referenceFields)
            }
        ];

        let group = null;
        if (category.id === "kbm") {
            group = resolveGroup(transaction);
        } else {
            details.push({
                label: "Catatan",
                value: firstValue(transaction, ["catatan", "keterangan"])
            });
        }

        details.push({ label: "Nominal", value: formatMoney(transaction.nominal) });
        if (group != null) {
            details.push({
                label: "Kelompok belajar",
                value: group,
                className: "category-group-detail"
            });
        }

        return `
            <article class="category-transaction-card category-${category.id}">
                <dl>
                    ${details.map((detail) => `
                        <div${detail.className ? ` class="${detail.className}"` : ""}>
                            <dt>${escapeHtml(detail.label)}</dt>
                            <dd>${escapeHtml(detail.value)}</dd>
                        </div>
                    `).join("")}
                </dl>
            </article>
        `;
    }).join("");
}

function render(data) {
    renderSummary(data.ringkasan);
    renderPayment(data.pembayaran);
    state.transactions = data.transaksi.filter((transaction) => !isKasbonType(transaction));
    renderCategoryButtons(data.ringkasan);
    $("pageMessage").textContent = "";
    $("retryButton").hidden = true;
    $("loadingState").hidden = true;
    $("financeContent").hidden = false;
}

function selectCategory(categoryId) {
    const category = CATEGORIES.find((item) => item.id === categoryId);
    if (!category) return;

    state.selectedCategory = category.id;
    renderCategoryDetail(category);
    updateCategoryButtonState();
}

async function loadPeriod() {
    const period = $("periodInput").value;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
        state.requestId += 1;
        showError("Pilih bulan dan tahun yang valid.");
        return;
    }

    const requestId = ++state.requestId;
    $("pageMessage").textContent = "";
    $("retryButton").hidden = true;
    $("financeContent").hidden = true;
    $("loadingState").textContent = "Memuat data keuangan...";
    $("loadingState").hidden = false;

    try {
        const { data, error } = await supabaseClient.rpc(
            "keuangan_tentor_saya",
            { p_periode: `${period}-01` }
        );
        if (error) throw error;

        const response = parseResponse(data);
        if (requestId === state.requestId) {
            state.transactions = response.transaksi.filter((transaction) => !isKasbonType(transaction));
            const groups = await loadGroups(state.transactions);
            if (requestId === state.requestId) {
                state.groups = groups.groups;
                state.kbmGroups = groups.kbmGroups;
                render(response);
            }
        }
    } catch (error) {
        console.error("Keuangan Saya: data tidak dapat dimuat.", error?.code || "unknown");
        if (requestId === state.requestId) {
            showError("Data keuangan tidak dapat dimuat. Periksa koneksi lalu coba lagi.");
        }
    }
}

async function init() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) {
        window.location.href = "index.html";
        return;
    }

    const { data: staff, error: staffError } = await supabaseClient
        .from("staff")
        .select("level")
        .eq("email", session.user.email)
        .maybeSingle();
    if (staffError) throw staffError;

    $("loadingState").hidden = true;
    if (!staff || ![2, 3, 4].includes(Number(staff.level))) {
        $("pageMessage").textContent = "Halaman ini hanya tersedia untuk tentor.";
        return;
    }

    $("periodFilter").hidden = false;
    if (!$("periodInput").value) $("periodInput").value = currentJakartaMonth();
    await loadPeriod();
}

function handleInitError(error) {
    console.error("Keuangan Saya: sesi atau akses tidak dapat diverifikasi.", error?.code || "unknown");
    showError("Sesi atau akses tidak dapat diverifikasi. Muat ulang halaman atau masuk kembali.");
}

$("periodInput").addEventListener("change", loadPeriod);
$("categoryButtons").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-category]");
    if (button) selectCategory(button.dataset.category);
});
$("closeCategoryDetail").addEventListener("click", closeCategoryDetail);
$("retryButton").addEventListener("click", () => {
    if ($("periodInput").value) {
        void loadPeriod();
        return;
    }
    void init().catch(handleInitError);
});

init().catch(handleInitError);
