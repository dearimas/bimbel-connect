"use strict";
const SUPABASE_URL="https://ipnoshuvofomxwssamma.supabase.co", SUPABASE_KEY="sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY), $=id=>document.getElementById(id);
const state={items:[],kinds:new Map(),groups:new Map(),teachers:new Map()};
const esc=v=>String(v??"").replace(/[&<>\"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'\"':"&quot;","'":"&#39;"})[c]);
function jakartaDate(){const p=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit"}).formatToParts(new Date()).filter(x=>x.type!=="literal").map(x=>[x.type,x.value]));const n=Number(p.month),y=Number(p.year);return [p.year+"-"+p.month+"-01",p.year+"-"+p.month+"-"+String(new Date(Date.UTC(y,n,0)).getUTCDate()).padStart(2,"0")];}
const dateFmt=new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric"});
const formatDate=v=>v?dateFmt.format(new Date(v+"T12:00:00+07:00")):"—";
const dateTimeFmt=new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
const formatDateTime=v=>v?dateTimeFmt.format(new Date(v)):"—";
const localToday=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
function message(v){$("pageMessage").textContent=v||"";}
function logDatabaseError(error,category){const detail=String(error?.message||"").replace(/Bearer\s+\S+/gi,"Bearer [redacted]").replace(/sb_(?:publishable|secret)_[A-Za-z0-9_-]+/gi,"[key]").replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,"[token]").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[email]").replace(/https?:\/\/\S+/gi,"[url]").slice(0,240);console.warn("Rekap Bimbingan:",category,"kode=",error?.code||"-","status=",error?.status||"-","detail=",detail||"(tanpa detail)");}
function isMissingRpc(error){return error?.code==="PGRST202"||error?.code==="42883"||/could not find the function|function .*rekap_bimbingan.* does not exist|schema cache/i.test(error?.message||"");}
function safeErrorMessage(error){if(isMissingRpc(error))return "RPC rekap_bimbingan belum dipasang di database. Silakan hubungi administrator untuk menerapkan fungsi database yang diperlukan.";if(error?.code==="42501")return "Identitas login belum terhubung ke akun tentor atau Anda tidak memiliki akses rekap.";if(error instanceof TypeError||/fetch|network|failed to connect/i.test(error?.message||""))return "Koneksi ke layanan rekap gagal. Periksa jaringan lalu coba lagi.";return "Data rekap tidak dapat dimuat. Silakan hubungi administrator jika masalah berlanjut.";}
async function init(){const {data:{session},error}=await supabaseClient.auth.getSession();if(error){logDatabaseError(error,"session");throw new Error("Sesi login tidak dapat diperiksa. Silakan masuk kembali.");}if(!session){location.href="index.html";return;}const range=jakartaDate();$("rangeStart").value=range[0];$("rangeEnd").value=range[1];$("applyRange").addEventListener("click",load);$("recapBody").addEventListener("click",handleAttendanceClick);$("recapCards").addEventListener("click",handleAttendanceClick);document.querySelectorAll("[data-close-attendance]").forEach(button=>button.addEventListener("click",()=>$("attendanceDialog").close()));$("attendanceDialog").addEventListener("click",event=>{if(event.target===$("attendanceDialog"))$("attendanceDialog").close();});}
async function loadMasters(){
 const [kinds,groups,teachers]=await Promise.all([
  supabaseClient.from("master_jenis_bimbingan").select("kode,nama"),
  supabaseClient.from("kelompok_belajar").select("kode,jenis_bimbingan_kode,nama,tingkat,catatan"),
  supabaseClient.from("master_tentor").select("kode,nama")
 ]);
 for(const result of [kinds,groups,teachers])if(result.error)logDatabaseError(result.error,"master-read");
 state.kinds=new Map((kinds.data||[]).map(item=>[item.kode,item]));
 state.groups=new Map((groups.data||[]).map(item=>[item.kode,item]));
 state.teachers=new Map((teachers.data||[]).map(item=>[item.kode,item]));
}
function clockText(value){return value?String(value).slice(0,5):value;}
async function enrichItems(items){
 await loadMasters();
 const enriched=items.map(row=>{
  const groupCode=row.kelompok_belajar_kode??row.kelompok_kode;
  const group=state.groups.get(groupCode);
  const kindCode=row.jenis_bimbingan_kode||row.jenis_kode||group?.jenis_bimbingan_kode;
  const kind=state.kinds.get(kindCode);
  const teacher=state.teachers.get(row.tentor_kode);
  return {...row,
   jam_mulai:clockText(row.jam_mulai??row.waktu_mulai),
   jam_selesai:clockText(row.jam_selesai??row.waktu_selesai),
   jenis_bimbingan_kode:kindCode,
   jenis_bimbingan:row.jenis_bimbingan||row.jenis_nama||kind?.nama,
   kelompok_belajar_kode:groupCode,
   kelompok_belajar:row.kelompok_belajar||row.kelompok_nama||group?.nama,
   kelompok_tingkat:row.kelompok_tingkat??row.tingkat??group?.tingkat,
   kelompok_catatan:row.kelompok_catatan??row.catatan_kelompok??group?.catatan,
   tentor:row.tentor||row.tentor_nama||teacher?.nama,
   catatan:row.catatan??row.catatan_kbm,
   absensi:Array.isArray(row.absensi)?row.absensi:[]
  };
 });
 const missingCodes=[...new Set(enriched.flatMap(row=>row.absensi).filter(student=>!student.nama&&!student.siswa_nama&&!student.nama_siswa&&student.siswa_kode).map(student=>student.siswa_kode))];
 let studentNames=new Map();
 if(missingCodes.length){
  const {data,error}=await supabaseClient.from("master_siswa").select("kode,nama").in("kode",missingCodes);
  if(error)logDatabaseError(error,"student-name-read");
  else studentNames=new Map((data||[]).map(student=>[student.kode,student.nama]));
 }
 return enriched.map(row=>({...row,absensi:row.absensi.map(student=>({...student,nama:student.nama||student.siswa_nama||student.nama_siswa||studentNames.get(student.siswa_kode)||student.siswa_kode||"Siswa"}))}));
}
async function load(){const from=$("rangeStart").value,to=$("rangeEnd").value;if(!from||!to||from>to){message("Periksa tanggal awal dan akhir.");return;}message("");$("results").hidden=false;$("loadingState").hidden=false;$("loadingState").textContent="Memuat rekap…";$("emptyState").hidden=true;$("resultsContent").hidden=true;const button=$("applyRange");button.disabled=true;try{const {data,error}=await supabaseClient.rpc("rekap_bimbingan",{p_tanggal_awal:from,p_tanggal_akhir:to});if(error){logDatabaseError(error,isMissingRpc(error)?"rpc-missing":"database");$("loadingState").hidden=true;message(safeErrorMessage(error));return;}if(!data||!Array.isArray(data.items)){logDatabaseError({code:"INVALID_RPC_RESULT",message:"Unexpected response shape"},"rpc-response");$("loadingState").hidden=true;message("Format jawaban rekap tidak sesuai. Silakan hubungi administrator.");return;}state.items=await enrichItems(data.items);render();}catch(error){logDatabaseError(error,"network");$("loadingState").hidden=true;message(safeErrorMessage(error));}finally{button.disabled=false;}}
function badge(r){return r.jam_kosong?'<span class="recap-badge empty">JAM KOSONG</span>':'<span class="recap-badge normal">KBM</span>';}
function canEdit(r){return !r.batal&&r.tentor_kode&&r.created_at&&new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(r.created_at))===localToday();}
function editLink(r){return canEdit(r)?'<a class="small-action" href="kbm.html?edit='+esc(encodeURIComponent(r.kode))+'">Edit</a>':"—";}
function hasAttendanceSnapshot(r){return ["REG","PRK"].includes(r.jenis_bimbingan_kode)&&r.absensi.length>0;}
function attendanceButton(r){return hasAttendanceSnapshot(r)?'<button class="small-action" type="button" data-attendance-code="'+esc(r.kode)+'">Lihat Siswa</button>':"";}
function handleAttendanceClick(event){const button=event.target.closest("[data-attendance-code]");if(!button)return;const row=state.items.find(item=>item.kode===button.dataset.attendanceCode);if(row&&hasAttendanceSnapshot(row))openAttendance(row);}
function openAttendance(row){const students=row.absensi;const present=students.filter(student=>student.hadir===true).length;const absent=students.filter(student=>student.hadir===false).length;$("attendanceDialogTitle").textContent="Siswa · "+(row.kode||"");$("attendanceDialogSummary").innerHTML='<span><strong>'+students.length+'</strong> siswa</span><span><strong>'+present+'</strong> hadir</span><span><strong>'+absent+'</strong> tidak hadir</span>';$("attendanceDialogList").innerHTML=students.map(student=>'<li class="attendance-dialog-item"><span>'+esc(student.nama||student.siswa_nama||student.nama_siswa||student.siswa_kode||"Siswa")+'</span><strong class="attendance-status '+(student.hadir===true?"present":"absent")+'">'+(student.hadir===true?"Hadir":"Tidak hadir")+'</strong></li>').join("");$("attendanceDialog").showModal();}
function render(){const rows=state.items;$("loadingState").hidden=true;$("resultsContent").hidden=false;const active=rows.filter(r=>!r.batal).length,empty=rows.filter(r=>r.jam_kosong).length;$("summary").innerHTML='<div class="summary-card violet"><span>Total KBM</span><strong>'+rows.length+'</strong></div><div class="summary-card green"><span>KBM aktif</span><strong>'+active+'</strong></div><div class="summary-card amber"><span>Jam kosong</span><strong>'+empty+'</strong></div>';$("emptyState").hidden=rows.length>0;$("desktopTableWrap").hidden=rows.length===0;$("recapCards").hidden=rows.length===0;
const cells=rows.map(r=>'<tr class="'+(r.batal?"cancelled-row":r.jam_kosong?"empty-row":"normal-row")+'"><td>'+formatDate(r.tanggal)+'</td><td>'+esc(r.kode)+'</td><td>'+esc(r.jam_mulai||"—")+' – '+esc(r.jam_selesai||"—")+'</td><td>'+esc(r.jenis_bimbingan||"—")+'<div class="cell-secondary">'+esc(r.jenis_bimbingan_kode||"")+'</div></td><td>'+esc(r.kelompok_belajar||"—")+'<div class="cell-secondary">'+esc(r.kelompok_belajar_kode||"")+' · Tingkat '+esc(r.kelompok_tingkat??"—")+'</div><div class="cell-secondary">'+esc(r.kelompok_catatan||"")+'</div></td><td>'+esc(r.tentor||"—")+'<div class="cell-secondary">'+esc(r.tentor_kode||"")+'</div></td><td>'+esc(r.materi||"—")+'</td><td>'+esc(r.catatan||"—")+'</td><td>'+badge(r)+' '+(r.batal?'<span class="recap-badge cancelled">BATAL</span>':'<span class="recap-badge normal">AKTIF</span>')+'</td><td>'+formatDateTime(r.created_at)+'<div class="cell-secondary">'+esc(r.created_by||"—")+'</div></td><td>'+formatDateTime(r.updated_at)+'<div class="cell-secondary">'+esc(r.updated_by||"—")+'</div></td><td><div class="row-actions">'+attendanceButton(r)+editLink(r)+'</div></td></tr>').join("");$("recapBody").innerHTML=cells;$("recapCards").innerHTML=rows.map(r=>'<article class="recap-card '+(r.batal?"cancelled-card":r.jam_kosong?"empty-card":"normal-card")+'"><header><strong>'+formatDate(r.tanggal)+' · '+esc(r.kode)+'</strong>'+badge(r)+'</header><p>Waktu: '+esc(r.jam_mulai||"—")+' – '+esc(r.jam_selesai||"—")+'</p><p>Jenis bimbingan: '+esc(r.jenis_bimbingan||"—")+' ('+esc(r.jenis_bimbingan_kode||"—")+')</p><p>Kelompok belajar: '+esc(r.kelompok_belajar||"—")+' ('+esc(r.kelompok_belajar_kode||"—")+'), tingkat '+esc(r.kelompok_tingkat??"—")+'</p><p>Catatan kelompok: '+esc(r.kelompok_catatan||"—")+'</p><p>Tentor: '+esc(r.tentor||"—")+' ('+esc(r.tentor_kode||"—")+')</p><p>Materi: '+esc(r.materi||"—")+'</p><p>Catatan KBM: '+esc(r.catatan||"—")+'</p><p>Status: '+(r.batal?"Batal":"Aktif")+'</p><p>Dibuat: '+formatDateTime(r.created_at)+' · '+esc(r.created_by||"—")+'</p><p>Diperbarui: '+formatDateTime(r.updated_at)+' · '+esc(r.updated_by||"—")+'</p><div class="recap-card-actions">'+attendanceButton(r)+editLink(r)+'</div></article>').join("");}
init().catch(e=>{message(e?.message||"Halaman rekap tidak dapat dimuat. Silakan muat ulang atau hubungi administrator.");});
