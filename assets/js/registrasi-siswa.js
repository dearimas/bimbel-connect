"use strict";

const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { lastSuccessfulPayload: null };
const CLASS_ORDER = ["PAUD", "TK A", "TK B", "SD 1", "SD 2", "SD 3", "SD 4", "SD 5", "SD 6", "SMP 1", "SMP 2", "SMP 3", "SMA 1", "SMA 2", "SMA 3", "SMK Reg", "UTBK"];

function todayJakarta() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date()).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function showMessage(message, type = "error") {
    const element = $("pageMessage");
    element.textContent = message;
    element.className = `page-message${type ? ` ${type}` : ""}`;
}

function errorMessage(error) {
    const message = error?.message || "Registrasi tidak dapat diproses. Silakan coba lagi.";
    if (error?.code === "PGRST202" || error?.code === "42883" || /could not find the function|function .* does not exist|schema cache/i.test(message)) {
        return "Fungsi registrasi siswa belum tersedia. Hubungi administrator.";
    }
    if (error?.code === "42501" || /permission|not allowed|akses ditolak/i.test(message)) {
        return "Akun ini tidak memiliki akses untuk mendaftarkan siswa.";
    }
    return message;
}

async function loadMasters() {
    const [kelasResult, jenisResult] = await Promise.all([
        supabaseClient.from("master_kelas").select("kode,nama").eq("aktif", true),
        supabaseClient.from("master_jenis_bimbingan").select("kode,nama,urutan").eq("aktif", true).order("urutan", { ascending: true })
    ]);
    if (kelasResult.error) throw kelasResult.error;
    if (jenisResult.error) throw jenisResult.error;
    const classRank = new Map(CLASS_ORDER.map((name, index) => [name.toLocaleLowerCase("id-ID"), index]));
    const kelas = (kelasResult.data || [])
        .map((row) => ({ row, rank: classRank.get(String(row.nama || "").trim().toLocaleLowerCase("id-ID")) }))
        .filter((item) => item.rank !== undefined)
        .sort((a, b) => a.rank - b.rank)
        .map((item) => item.row);
    const jenis = jenisResult.data || [];
    $("kelasKode").innerHTML = '<option value="">Pilih kelas</option>' + kelas.map((row) =>
        `<option value="${escapeHtml(row.kode)}">${escapeHtml(row.nama || row.kode)}</option>`).join("");
    $("pilihanBimbingan").innerHTML = '<option value="">Pilih bimbingan</option>' + jenis.map((row) =>
        `<option value="${escapeHtml(row.kode)}">${escapeHtml(row.nama || row.kode)}</option>`).join("");
    if (!kelas.length) $("kelasKode").disabled = true;
    if (!jenis.length) $("pilihanBimbingan").disabled = true;
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function collectPayload() {
    const value = (id) => $(id).value.trim();
    return {
        p_nama: value("nama"),
        p_tanggal_daftar: value("tanggalDaftar"),
        p_kelas_kode: value("kelasKode"),
        p_pilihan_bimbingan: value("pilihanBimbingan"),
        p_jenis_kelamin: value("jenisKelamin"),
        p_tempat_lahir: value("tempatLahir") || null,
        p_tanggal_lahir: value("tanggalLahir") || null,
        p_alamat: value("alamat") || null,
        p_sekolah: value("sekolah") || null,
        p_nama_ortu: value("namaOrangTua") || null,
        p_no_hp_ortu: value("noHpOrangTua") || null,
        p_no_hp: value("noHpSiswa") || null,
        p_email: value("email") || null,
        p_catatan: value("catatan") || null,
        p_panggilan: value("namaPanggilan") || null,
        p_alamat_ortu: value("alamatOrangTua") || null,
        p_kota: value("kota") || null,
        p_foto: null
    };
}

function validatePayload(payload) {
    if (!payload.p_nama) return "Nama siswa wajib diisi.";
    if (!payload.p_tanggal_daftar) return "Tanggal pendaftaran wajib diisi.";
    if (!payload.p_kelas_kode) return "Pilih kelas siswa.";
    if (!payload.p_pilihan_bimbingan) return "Pilih jenis bimbingan.";
    if (!payload.p_jenis_kelamin) return "Pilih jenis kelamin.";
    if (!payload.p_no_hp) return "Nomor HP siswa wajib diisi.";
    if (!payload.p_no_hp_ortu) return "Nomor HP orang tua wajib diisi.";
    if (payload.p_email && !$("email").validity.valid) return "Format email tidak valid.";
    return "";
}

function displayResult(result) {
    const row = Array.isArray(result) ? result[0] : result;
    if (!row?.kode_siswa || !row?.nomor_pendaftaran || !row?.kode_tagihan) {
        throw new Error("Registrasi tersimpan, tetapi format hasil RPC tidak lengkap. Hubungi administrator sebelum mencoba mengirim ulang.");
    }
    $("resultKodeSiswa").textContent = row.kode_siswa;
    $("resultNomorPendaftaran").textContent = row.nomor_pendaftaran;
    $("resultKodeTagihan").textContent = row.kode_tagihan;
    $("successPanel").hidden = false;
    $("successPanel").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitRegistration(event) {
    event.preventDefault();
    $("formMessage").textContent = "";
    const payload = collectPayload();
    const validation = validatePayload(payload);
    if (validation) { $("formMessage").textContent = validation; return; }
    const fingerprint = JSON.stringify(payload);
    if (fingerprint === state.lastSuccessfulPayload && !window.confirm("Data yang sama sudah berhasil didaftarkan. Kirim registrasi yang sama sekali lagi?")) return;

    const button = $("submitButton");
    button.disabled = true;
    button.textContent = "Mendaftarkan...";
    try {
        const { data, error } = await supabaseClient.rpc("registrasi_siswa_create", payload);
        if (error) throw error;
        state.lastSuccessfulPayload = fingerprint;
        displayResult(data);
        showMessage("Registrasi berhasil disimpan.", "success");
    } catch (error) {
        $("formMessage").textContent = errorMessage(error);
    } finally {
        button.disabled = false;
        button.textContent = "Daftarkan siswa";
    }
}

async function init() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session) { window.location.href = "index.html"; return; }
    const { data: staff, error } = await supabaseClient.from("staff")
        .select("kode,nama,email,level").eq("email", session.user.email).maybeSingle();
    if (error) throw error;
    if (!staff || ![3, 4].includes(Number(staff.level))) { window.location.replace("dashboard.html"); return; }
    $("profileDetail").textContent = `${staff.nama || staff.kode} · Level ${staff.level}`;
    $("tanggalDaftar").value = todayJakarta();
    await loadMasters();
    $("submitButton").disabled = $("kelasKode").disabled || $("pilihanBimbingan").disabled;
    $("registrationForm").addEventListener("submit", submitRegistration);
}

init().catch((error) => showMessage(errorMessage(error)));
