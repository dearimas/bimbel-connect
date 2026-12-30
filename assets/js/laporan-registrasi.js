(() => {
  "use strict";

  const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
  const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
  const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  const $ = (id) => document.getElementById(id);
  const state = { rows: [], busy: false, staff: null };
  const formatMoney = (value) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value) || 0);
  const formatDate = (value) => {
    if (!value) return "-";
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric" }).format(date);
  };
  const numeric = (value) => Number(value) || 0;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = String(text); if (className) el.className = className; return el; };

  async function authorize() {
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (!data.session) { window.location.replace("index.html"); return false; }
    const { data: staff, error: staffError } = await db.from("staff").select("kode,nama,email,level").eq("email", data.session.user.email).maybeSingle();
    if (staffError) throw staffError;
    if (![3, 4].includes(Number(staff?.level))) { window.location.replace("dashboard.html"); return false; }
    state.staff = staff;
    $("userLabel").textContent = `${staff.nama || staff.email} · ${Number(staff.level) === 3 ? "Admin Harian" : "Owner"}`;
    $("reportContent").hidden = false;
    return true;
  }

  async function loadMasters() {
    const [classResult, typeResult] = await Promise.all([
      db.from("master_kelas").select("kode,nama,tingkat").eq("aktif", true).order("tingkat", { ascending: true }).order("nama", { ascending: true }),
      db.from("master_jenis_bimbingan").select("kode,nama,urutan").eq("aktif", true).order("urutan", { ascending: true }).order("nama", { ascending: true })
    ]);
    if (classResult.error) throw classResult.error;
    if (typeResult.error) throw typeResult.error;
    for (const [select, rows] of [[$("kelasFilter"), classResult.data || []], [$("jenisFilter"), typeResult.data || []]]) {
      rows.forEach((item) => { const option = document.createElement("option"); option.value = item.kode; option.textContent = item.nama || item.kode; select.append(option); });
    }
  }

  function filters() {
    return { start: $("tanggalMulai").value || null, end: $("tanggalSelesai").value || null, kelas: $("kelasFilter").value || null, jenis: $("jenisFilter").value || null, status: $("statusFilter").value || "SEMUA", search: $("searchFilter").value.trim() || null };
  }
  function filterDescription(f) {
    const parts = [];
    if (f.start || f.end) parts.push(`Tanggal: ${f.start ? formatDate(f.start) : "awal"} – ${f.end ? formatDate(f.end) : "terkini"}`);
    if (f.kelas) parts.push(`Kelas: ${$("kelasFilter").selectedOptions[0]?.textContent || f.kelas}`);
    if (f.jenis) parts.push(`Jenis: ${$("jenisFilter").selectedOptions[0]?.textContent || f.jenis}`);
    if (f.status !== "SEMUA") parts.push(`Status: ${$("statusFilter").selectedOptions[0]?.textContent || f.status}`);
    if (f.search) parts.push(`Pencarian: ${f.search}`);
    return parts.length ? parts.join(" · ") : "Semua tanggal dan seluruh data";
  }

  function renderRecap(targetId, key, labelKey, rows, statusMode = false) {
    const target = $(targetId); target.replaceChildren();
    const totals = new Map();
    rows.forEach((row) => { const code = statusMode ? String(row[key] || "BELUM_DIBUAT") : String(row[key] || "-"), label = statusMode ? ({ BELUM_DIBUAT: "Tagihan Belum Dibuat", BELUM_BAYAR: "Belum Bayar", SEBAGIAN: "Sebagian", LUNAS: "Lunas" }[code] || code) : String(row[labelKey] || code); const item = totals.get(code) || { label, count: 0 }; item.count += 1; totals.set(code, item); });
    if (!totals.size) { target.append(node("p", "Tidak ada data.", "muted")); return; }
    [...totals.values()].sort((a, b) => a.label.localeCompare(b.label, "id")).forEach((item) => { const line = node("div", undefined, "recap-item"); line.append(node("span", item.label), node("strong", item.count)); target.append(line); });
  }

  function render(rows, f) {
    state.rows = rows;
    $("totalPendaftar").textContent = new Intl.NumberFormat("id-ID").format(rows.length);
    $("totalTagihan").textContent = formatMoney(rows.reduce((sum, row) => sum + numeric(row.nominal_tagihan), 0));
    $("totalTerbayar").textContent = formatMoney(rows.reduce((sum, row) => sum + numeric(row.total_terbayar), 0));
    $("totalSisa").textContent = formatMoney(rows.reduce((sum, row) => sum + numeric(row.sisa_tagihan), 0));
    renderRecap("kelasRecap", "kelas_kode", "kelas_nama", rows);
    renderRecap("jenisRecap", "jenis_bimbingan_kode", "jenis_bimbingan_nama", rows);
    renderRecap("statusRecap", "status_pembayaran", "", rows, true);
    const body = $("reportTableBody"); body.replaceChildren();
    if (!rows.length) { const tr = node("tr"); const td = node("td", "Tidak ada data registrasi sesuai filter.", "empty-state"); td.colSpan = 10; tr.append(td); body.append(tr); }
    rows.forEach((row, index) => {
      const tr = document.createElement("tr");
      [index + 1, row.nomor_pendaftaran || "-", row.nama || "-", formatDate(row.tanggal_daftar), row.kelas_nama || row.kelas_kode || "-", row.jenis_bimbingan_nama || row.jenis_bimbingan_kode || "-", formatMoney(row.nominal_tagihan), formatMoney(row.total_terbayar), formatMoney(row.sisa_tagihan)].forEach((value, i) => tr.append(node("td", value, i >= 6 ? "currency" : "")));
      const status = String(row.status_pembayaran || "BELUM_DIBUAT").toUpperCase();
      const statusCell = document.createElement("td"); const badge = node("span", ({ BELUM_DIBUAT: "Tagihan Belum Dibuat", BELUM_BAYAR: "Belum Bayar", SEBAGIAN: "Sebagian", LUNAS: "Lunas" }[status] || status), `badge status-${status.toLowerCase()}`); statusCell.append(badge);
      if (numeric(row.kelebihan_bayar) > 0) statusCell.append(node("span", `Kelebihan bayar: ${formatMoney(row.kelebihan_bayar)}`, "overpayment"));
      tr.append(statusCell); body.append(tr);
    });
    $("periodeLabel").textContent = `Periode laporan: ${f.start ? formatDate(f.start) : "semua tanggal"} sampai ${f.end ? formatDate(f.end) : "semua tanggal"}`;
    $("filterCaption").textContent = filterDescription(f);
  }

  async function loadReport() {
    if (state.busy) return;
    state.busy = true; $("applyFilter").disabled = true; $("reportMessage").textContent = "Memuat data laporan…";
    const f = filters();
    try {
      if (f.start && f.end && f.start > f.end) throw new Error("Tanggal mulai tidak boleh melewati tanggal selesai.");
      const { data, error } = await db.rpc("laporan_registrasi_siswa_list", { p_tanggal_mulai: f.start, p_tanggal_selesai: f.end, p_kelas_kode: f.kelas, p_jenis_bimbingan_kode: f.jenis, p_status_pembayaran: f.status, p_search: f.search });
      if (error) throw error;
      render(Array.isArray(data) ? data : [], f); $("reportMessage").textContent = "";
    } catch (error) { console.error("Gagal memuat laporan registrasi:", error); $("reportMessage").textContent = `Laporan gagal dimuat: ${error.message || "Terjadi kesalahan."}`; render([], f); }
    finally { state.busy = false; $("applyFilter").disabled = false; }
  }

  function csvCell(value) { const text = String(value ?? ""); return `"${text.replace(/"/g, '""')}"`; }
  function exportCsv() {
    const headings = ["Nomor pendaftaran", "Kode siswa", "Nama siswa", "Tanggal pendaftaran", "Kelas", "Jenis bimbingan", "Jumlah tagihan", "Tagihan pendaftaran", "Terbayar", "Sisa", "Kelebihan bayar", "Status pembayaran"];
    const lines = [headings, ...state.rows.map((row) => [row.nomor_pendaftaran, row.siswa_kode, row.nama, row.tanggal_daftar, row.kelas_nama || row.kelas_kode, row.jenis_bimbingan_nama || row.jenis_bimbingan_kode, row.jumlah_tagihan, row.nominal_tagihan, row.total_terbayar, row.sisa_tagihan, row.kelebihan_bayar, row.status_pembayaran])].map((line) => line.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF", lines], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "laporan-registrasi-siswa.csv"; link.click(); URL.revokeObjectURL(url);
  }

  $("filterForm").addEventListener("submit", (event) => { event.preventDefault(); void loadReport(); });
  $("resetFilter").addEventListener("click", () => { $("filterForm").reset(); $("statusFilter").value = "SEMUA"; void loadReport(); });
  $("printReport").addEventListener("click", () => window.print());
  $("exportCsv").addEventListener("click", exportCsv);
  (async () => { try { if (await authorize()) { await loadMasters(); await loadReport(); } } catch (error) { console.error("Gagal menyiapkan laporan registrasi:", error); $("reportMessage").textContent = `Halaman gagal dimuat: ${error.message || "Terjadi kesalahan."}`; } })();
})();
