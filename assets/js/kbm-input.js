"use strict";
const SUPABASE_URL = "https://ipnoshuvofomxwssamma.supabase.co";
const SUPABASE_KEY = "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const state = { actor: null, isAdmin: false, groups: [], attendance: [] };
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const todayJakarta = () => { const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).filter(part=>part.type!=="literal").map(part=>[part.type,part.value])); return `${parts.year}-${parts.month}-${parts.day}`; };
const KBM_DATE_ERROR = "Tanggal KBM hanya boleh hari ini atau maksimal 2 hari sebelumnya. Tanggal dikembalikan ke hari ini.";
function shiftDate(isoDate, days) { const date = new Date(`${isoDate}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); }
function allowedKbmDate(isoDate) { const today = todayJakarta(); return Boolean(isoDate) && isoDate >= shiftDate(today, -2) && isoDate <= today; }
function setDateBounds() { const today = todayJakarta(); $("formDate").min = shiftDate(today, -2); $("formDate").max = today; }
function rejectInvalidDate() { $("formMessage").textContent = KBM_DATE_ERROR; $("formDate").value = todayJakarta(); }
function friendlyError(error) { const message = error?.message || "Terjadi kesalahan."; if (error?.code === "PGRST202" || error?.code === "42883" || /function .* does not exist|could not find the function|schema cache/i.test(message)) return "RPC backend KBM tidak ditemukan. Periksa deployment fungsi RPC."; if (/tanggal kbm hanya boleh|tanggal kbm hanya dapat diinput|tanggal.*lebih dari dua hari|tanggal.*masa depan/i.test(message)) return KBM_DATE_ERROR; if (/duplicate|ux_kbm_jadwal_aktif/i.test(message)) return "Jadwal kelompok pada jam mulai tersebut sudah terdaftar."; return message; }

async function loadActor() {
    const { data, error } = await supabaseClient.rpc("kbm_actor");
    if (error) throw error;
    if (Array.isArray(data) && data.length !== 1) {
        throw new Error("RPC kbm_actor tidak mengembalikan tepat satu identitas.");
    }
    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.actor_kode || ![2, 3, 4].includes(Number(result.actor_level))) {
        throw new Error("RPC kbm_actor tidak mengembalikan identitas KBM yang valid.");
    }
    if (Number(result.actor_level) === 2 && !result.actor_tentor_kode) {
        throw new Error("Identitas tentor akun level 2 belum tersedia dari kbm_actor.");
    }
    return {
        kode: result.actor_kode,
        level: Number(result.actor_level),
        tentorKode: result.actor_tentor_kode || null
    };
}

async function initInput() {
    $("saveKbmButton").disabled=true;
    $("formTentorWrap").hidden=true;
    setDateBounds();
    $("formDate").value=todayJakarta();
    bindInput();
    const { data:{user}, error:userError } = await supabaseClient.auth.getUser();
    if (userError) throw userError;
    if (!user) { location.href = "index.html"; return; }
    state.actor = await loadActor();
    state.isAdmin = [3, 4].includes(state.actor.level);
    $("formTentorWrap").hidden = !state.isAdmin;
    $("profileDetail").textContent = `${user.email || "Akun"} · ${state.actor.kode}`;
    await Promise.all([loadKinds(),loadTeachers()]);
    $("saveKbmButton").disabled=false;
}
async function loadKinds() {
    const { data,error }=await supabaseClient.from("master_jenis_bimbingan").select("kode,nama,urutan,aktif").eq("aktif",true).order("urutan",{ascending:true});
    if(error) throw error;
    $("formJenis").innerHTML='<option value="">Pilih jenis bimbingan</option>'+(data||[]).map(k=>`<option value="${esc(k.kode)}">${esc(k.nama)} (${esc(k.kode)})</option>`).join("");
}
async function loadTeachers() {
    const select=$("formTentor");
    if(!state.isAdmin) {
        $("formTentorWrap").hidden=true;
        select.disabled=true;
        return;
    }

    select.disabled = true;
    select.innerHTML = '<option value="">Memuat tentor...</option>';
    const {data:tentors,error}=await supabaseClient.rpc("kbm_list_active_tentors");
    if(error) throw error;
    if(!Array.isArray(tentors)) throw new Error("Format daftar tentor dari kbm_list_active_tentors tidak valid.");
    // RPC contract: tentor_kode and tentor_nama. Keep all returned tentors, with or without web accounts.
    const teachers=tentors.map(t=>({kode:t.tentor_kode ?? t.kode,nama:t.tentor_nama ?? t.nama}));
    select.innerHTML='<option value="">Pilih tentor</option>'+teachers.map(t=>`<option value="${esc(t.kode)}">${esc(t.nama || t.kode)} (${esc(t.kode)})</option>`).join("");
    select.disabled=false;
}
async function loadGroups(kind) {
    const select=$("formKelompok"); select.disabled=true; select.innerHTML='<option value="">Memuat kelompok...</option>';
    if(!kind){select.innerHTML='<option value="">Pilih jenis terlebih dahulu</option>';$("groupHint").textContent="Pilih jenis untuk memuat kelompok aktif.";return;}
    const {data,error}=await supabaseClient.from("kelompok_belajar").select("kode,jenis_bimbingan_kode,nama,aktif").eq("aktif",true).eq("jenis_bimbingan_kode",kind).order("nama",{ascending:true});
    if(error){select.innerHTML='<option value="">Tidak dapat memuat kelompok</option>';$("groupHint").textContent=friendlyError(error);return;}
    state.groups=data||[]; select.innerHTML='<option value="">Pilih kelompok belajar</option>'+state.groups.map(g=>`<option value="${esc(g.kode)}">${esc(g.nama)} (${esc(g.kode)})</option>`).join(""); select.disabled=false;
    $("groupHint").textContent=state.groups.length?`${state.groups.length} kelompok aktif tersedia.`:"Belum ada kelompok aktif untuk jenis ini.";
}
const supportsAttendance = (kind) => ["REG", "PRK"].includes(kind);
function renderAttendance(){const section=$("attendanceSection"),visible=supportsAttendance($("formJenis").value)&&$("formKelompok").value&&!$("formJamKosong").checked;section.hidden=!visible;if(!visible)return;const present=state.attendance.filter(s=>s.hadir).length,absent=state.attendance.length-present;$("attendanceTotal").textContent=`${state.attendance.length} siswa`;$("attendanceSummary").textContent=`${present} hadir · ${absent} tidak hadir`;$("attendanceList").innerHTML=state.attendance.map((s,i)=>`<label class="attendance-item"><input type="checkbox" data-attendance-index="${i}" ${s.hadir?"checked":""}><span>${esc(s.nama)}</span><small>${s.hadir?"Hadir":"Tidak hadir"}</small></label>`).join("")||'<p class="attendance-empty">Tidak ada anggota aktif di kelompok ini.</p>';$("attendanceList").querySelectorAll("input").forEach(input=>input.addEventListener("change",()=>{const s=state.attendance[Number(input.dataset.attendanceIndex)];s.hadir=input.checked;input.closest("label").querySelector("small").textContent=input.checked?"Hadir":"Tidak hadir";renderAttendanceCounts();}));}
function renderAttendanceCounts(){const present=state.attendance.filter(s=>s.hadir).length;$("attendanceSummary").textContent=`${present} hadir · ${state.attendance.length-present} tidak hadir`;}
async function loadAttendance(groupCode){state.attendance=[];renderAttendance();if(!groupCode||!supportsAttendance($("formJenis").value))return;$("attendanceHint").textContent="Memuat anggota aktif...";const {data:members,error}=await supabaseClient.from("kelompok_belajar_anggota").select("siswa_kode").eq("kelompok_belajar_kode",groupCode).eq("aktif",true);if(error)throw error;const codes=[...new Set((members||[]).map(m=>m.siswa_kode).filter(Boolean))];if(!codes.length){$("attendanceHint").textContent="Anggota aktif kelompok ini.";renderAttendance();return;}const {data:students,error:studentError}=await supabaseClient.from("master_siswa").select("kode,nama").in("kode",codes).order("nama",{ascending:true});if(studentError)throw studentError;state.attendance=(students||[]).map(s=>({siswa_kode:s.kode,nama:s.nama||s.kode,hadir:true}));$("attendanceHint").textContent="Centang siswa yang hadir.";renderAttendance();}
function applyEmptyRules(){const empty=$("formJamKosong").checked;$("formEnd").required=!empty;$("formMateri").required=!empty;if(empty){$("formEnd").value="";$("endTimeButton").textContent="Opsional";}else if(!$("formEnd").value)$("endTimeButton").textContent="Pilih jam";renderAttendance();}
async function validateInput(){
    const date=$("formDate").value,kind=$("formJenis").value,groupCode=$("formKelompok").value,tentor=$("formTentor").value,start=$("formStart").value,end=$("formEnd").value,empty=$("formJamKosong").checked,materi=$("formMateri").value.trim();
    if(!allowedKbmDate(date)){rejectInvalidDate();return KBM_DATE_ERROR;}
    if(!state.isAdmin&&!state.actor.tentorKode)return "Pemetaan tentor belum tervalidasi. Muat ulang halaman atau hubungi administrator.";
    if(!kind||!groupCode||(state.isAdmin&&!tentor)||!start)return "Lengkapi tanggal, jenis, kelompok, tentor, dan jam mulai.";
    const group=state.groups.find(g=>g.kode===groupCode);if(!group||!group.aktif||group.jenis_bimbingan_kode!==kind)return "Kelompok tidak aktif atau tidak sesuai jenis bimbingan.";
    if(!empty&&(!end||!materi))return "Jam selesai dan materi wajib diisi untuk KBM biasa.";
    if(end&&end<=start)return "Jam selesai harus lebih besar daripada jam mulai.";
    // Final duplicate validation is enforced transactionally by the database unique partial index.
    return "";
}
async function submitInput(event){
    event.preventDefault(); const submit=$("saveKbmButton"); $("formMessage").textContent=""; $("pageMessage").textContent="";
    let validation;try{validation=await validateInput();}catch(error){$("formMessage").textContent=friendlyError(error);return;}if(validation){$("formMessage").textContent=validation;return;}
    const empty=$("formJamKosong").checked;const attendance=!empty&&supportsAttendance($("formJenis").value)?state.attendance.map(({siswa_kode,hadir})=>({siswa_kode,hadir})):[];const args={p_tanggal:$("formDate").value,p_jenis_kode:$("formJenis").value,p_kelompok_kode:$("formKelompok").value,p_tentor_kode:state.isAdmin?$("formTentor").value:null,p_jam_mulai:$("formStart").value,p_jam_selesai:empty?null:$("formEnd").value,p_jam_kosong:empty,p_materi:$("formMateri").value.trim()||null,p_catatan:$("formCatatan").value.trim()||null,p_izin_refno:$("formIzinRefno").value.trim()||null,p_absensi:attendance};
    submit.disabled=true;submit.textContent="Menyimpan...";
    try{const {data,error}=await supabaseClient.rpc("kbm_create_with_izin",args);if(error)throw error;$("pageMessage").textContent=`KBM ${data||""} berhasil disimpan.`;$("kbmForm").reset();setDateBounds();$("formDate").value=todayJakarta();$("formKelompok").innerHTML='<option value="">Pilih jenis terlebih dahulu</option>';$("formKelompok").disabled=true;$("formIzinRefno").value="";$("formStart").value="";$("formEnd").value="";$("startTimeButton").textContent="Pilih jam";$("endTimeButton").textContent="Pilih jam";applyEmptyRules();window.scrollTo({top:0,behavior:"smooth"});}
    catch(error){if(/tanggal kbm hanya boleh|tanggal kbm hanya dapat diinput/i.test(error?.message||""))rejectInvalidDate();else $("formMessage").textContent=friendlyError(error);}finally{submit.disabled=false;submit.textContent="Simpan KBM";}
}
function bindInput(){
    $("formJenis").addEventListener("change",e=>{ state.attendance=[];$("formKelompok").value="";loadGroups(e.target.value);renderAttendance(); });
    $("formKelompok").addEventListener("change",()=>loadAttendance($("formKelompok").value).catch(error=>{$("formMessage").textContent=friendlyError(error);}));
    $("formDate").addEventListener("change",()=>{ if(!allowedKbmDate($("formDate").value))rejectInvalidDate();else $("formMessage").textContent=""; });
    $("formJamKosong").addEventListener("change",applyEmptyRules);$("kbmForm").addEventListener("submit",submitInput);
    $("startTimeButton").addEventListener("click",()=>openTimePicker("startTimeButton","formStart"));$("endTimeButton").addEventListener("click",()=>openTimePicker("endTimeButton","formEnd"));
    document.querySelector("[data-close-time]").addEventListener("click",()=>$("timeDialog").close());
}
let pickerState;
function openTimePicker(buttonId,inputId){const value=$(inputId).value||"09:00";const [hour,minute]=value.split(":").map(Number);pickerState={buttonId,inputId,hour,minute,mode:"hour"};$("timeDialog").showModal();drawClock();}
function drawClock(){
    const hourMode=pickerState.mode==="hour";$("timePickerCaption").textContent=hourMode?"Pilih jam":"Pilih menit";$("hourPreview").textContent=String(pickerState.hour).padStart(2,"0");$("minutePreview").textContent=String(pickerState.minute).padStart(2,"0");$("hourPreview").classList.toggle("active",hourMode);$("minutePreview").classList.toggle("active",!hourMode);
    const values=hourMode?Array.from({length:24},(_,i)=>i):Array.from({length:12},(_,i)=>i*5),face=$("clockFace"),radius=face.clientWidth*.4,innerRadius=face.clientWidth*.2,center=face.clientWidth/2;
    $("clockNumbers").innerHTML=values.map((value,index)=>{const slot=hourMode?value%12:index,r=hourMode&&value>=12?innerRadius:radius,angle=slot/12*Math.PI*2-Math.PI/2,x=center+Math.cos(angle)*r,y=center+Math.sin(angle)*r,selected=hourMode?value===pickerState.hour:value===pickerState.minute;return `<button type="button" class="clock-number ${selected?"selected":""}" data-clock-value="${value}" style="left:${x}px;top:${y}px">${String(value).padStart(2,"0")}</button>`;}).join("");
    const current=hourMode?pickerState.hour:pickerState.minute,rotation=(hourMode?current%12/12:current/60)*360,length=hourMode&&current>=12?innerRadius-13:radius-13;$("clockHand").style.height=`${length}px`;$("clockHand").style.transform=`translate(-50%,-100%) rotate(${rotation}deg)`;
    $("clockNumbers").onclick=e=>{const button=e.target.closest("[data-clock-value]");if(!button)return;const n=Number(button.dataset.clockValue);if(hourMode){pickerState.hour=n;pickerState.mode="minute";}else pickerState.minute=n;drawClock();};$("hourPreview").onclick=()=>{pickerState.mode="hour";drawClock();};$("minutePreview").onclick=()=>{pickerState.mode="minute";drawClock();};
}
$("clockFace").addEventListener("pointerup",event=>{if(!pickerState||event.target.closest(".clock-number"))return;const rect=$("clockFace").getBoundingClientRect(),dx=event.clientX-rect.left-rect.width/2,dy=event.clientY-rect.top-rect.height/2;let angle=Math.atan2(dy,dx)+Math.PI/2;if(angle<0)angle+=Math.PI*2;if(pickerState.mode==="hour"){const slot=Math.round(angle/(Math.PI/6))%12;pickerState.hour=(Math.hypot(dx,dy)<rect.width*.29?slot+12:slot)%24;pickerState.mode="minute";}else pickerState.minute=(Math.round(angle/(Math.PI*2)*12)%12)*5;drawClock();});
$("confirmTime").addEventListener("click",()=>{const value=`${String(pickerState.hour).padStart(2,"0")}:${String(pickerState.minute).padStart(2,"0")}`;$(pickerState.inputId).value=value;$(pickerState.buttonId).textContent=value;$("timeDialog").close();});
window.addEventListener("resize",()=>{if($("timeDialog").open&&pickerState)drawClock();});
initInput().catch(error=>{$("formMessage").textContent=friendlyError(error);});
