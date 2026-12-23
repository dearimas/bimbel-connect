"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { staff: null, studentNames: new Map() };
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

function showUnavailable(id, message) {
    $(id).textContent = message;
    $(id).hidden = false;
}

function field(row, names) {
    for (const name of names) {
        if (row[name] !== undefined && row[name] !== null && row[name] !== "") return row[name];
    }
    return "—";
}

function studentCode(row) {
    return field(row, ["siswa_kode", "kode_siswa", "siswa"]);
}

function studentName(row) {
    const direct = field(row, ["siswa_nama", "nama_siswa", "nama"]);
    if (direct !== "—") return direct;
    const code = studentCode(row);
    return state.studentNames.get(String(code)) || "—";
}

function dateValue(value) {
    if (value === "—") return value;
    const date = String(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return String(value);
    return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Jakarta" })
        .format(new Date(`${date}T00:00:00+07:00`));
}

function loadPurchaseRows(rows) {
    const body = $("purchaseRows");
    body.innerHTML = rows.map((row) => {
        const cancelled = field(row, ["batal", "dibatalkan", "status_pembatalan"]);
        const cancellationText = cancelled === "—" ? "—"
            : (cancelled === true || /^(true|batal|dibatalkan)$/i.test(String(cancelled)) ? "Dibatalkan"
                : (cancelled === false || /^(false|aktif|tidak batal)$/i.test(String(cancelled)) ? "Aktif" : String(cancelled)));
        return `<tr><td>${esc(dateValue(field(row, ["tanggal", "tanggal_pembelian", "created_at"])))}</td><td>${esc(field(row, ["kode_transaksi", "transaksi_kode", "kode"]))}</td><td>${esc(studentName(row))}</td><td>${esc(field(row, ["jumlah_paket", "jumlah", "paket"]))}</td><td>${esc(field(row, ["nominal", "total_nominal", "harga"]))}</td><td>${esc(field(row, ["catatan", "keterangan"]))}</td><td>${esc(cancellationText)}</td></tr>`;
    }).join("");
    $("purchaseTableWrap").hidden = rows.length === 0;
    $("purchaseState").hidden = rows.length > 0;
    if (!rows.length) showUnavailable("purchaseState", "Belum ada data pembelian paket.");
}

function loadMutationRows(rows) {
    const body = $("mutationRows");
    body.innerHTML = rows.map((row) => `<tr><td>${esc(dateValue(field(row, ["tanggal", "tanggal_mutasi", "created_at"])))}</td><td>${esc(field(row, ["kode_mutasi", "kode", "refno"]))}</td><td>${esc(studentName(row))}</td><td>${esc(field(row, ["jenis"]))}</td><td>${esc(field(row, ["jumlah", "jumlah_paket", "nominal"]))}</td><td>${esc(field(row, ["keterangan", "catatan"]))}</td><td>${esc(field(row, ["petugas_nama", "petugas", "created_by"]))}</td></tr>`).join("");
    $("mutationTableWrap").hidden = rows.length === 0;
    $("mutationState").hidden = rows.length > 0;
    if (!rows.length) showUnavailable("mutationState", "Belum ada data mutasi saldo paket.");
}

async function loadData() {
    const results = await Promise.all([
        supabaseClient.from("paket_siswa").select("*"),
        supabaseClient.from("saldo_paket").select("*")
    ]);
    const [purchases, mutations] = results;

    const codes = [...new Set(results.flatMap((result) =>
        !result.error && Array.isArray(result.data) ? result.data.map(studentCode) : []
    ).filter((code) => code !== "—").map(String))];
    if (codes.length) {
        const { data, error } = await supabaseClient.from("master_siswa").select("kode,nama").in("kode", codes);
        if (!error) state.studentNames = new Map((data || []).map((student) => [String(student.kode), student.nama]));
    }

    if (purchases.error) {
        showUnavailable("purchaseState", "Riwayat pembelian belum tersedia untuk akun ini atau tabel paket_siswa tidak dapat dibaca.");
    } else {
        loadPurchaseRows(purchases.data || []);
    }
    if (mutations.error) {
        showUnavailable("mutationState", "Riwayat mutasi belum tersedia untuk akun ini atau tabel saldo_paket tidak dapat dibaca.");
    } else {
        loadMutationRows(mutations.data || []);
    }
}

async function init() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.href = "index.html"; return; }

    const { data: staff, error } = await supabaseClient.from("staff")
        .select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (error) throw error;
    if (!staff || Number(staff.level) !== 4) { window.location.replace("dashboard.html"); return; }
    state.staff = staff;
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    await loadData();
}

init().catch((error) => {
    console.error("Manajemen paket gagal dimuat:", error);
    $("pageMessage").textContent = "Halaman manajemen paket belum dapat dimuat. Periksa sesi dan hak akses akun.";
});
