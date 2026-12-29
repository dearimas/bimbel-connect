/* =========================
           SUPABASE
        ========================== */

        const SUPABASE_URL =
            "https://ipnoshuvofomxwssamma.supabase.co";

        const SUPABASE_KEY =
            "sb_publishable_Q95e9ofqnDyPhavmx8GLSA_Dr3rnuj5";

        const supabaseClient =
            window.supabase.createClient(
                SUPABASE_URL,
                SUPABASE_KEY
            );

        const DEFAULT_AVATAR = document.getElementById("staffAvatar").src;
        const PROFILE_URL_TTL_SECONDS = 3600;
        const PROFILE_URL_REFRESH_MARGIN_MS = 60_000;
        const PROFILE_URL_FAILURE_CACHE_MS = 30_000;
        let profileUrlCache = null;
        let profileRequestId = 0;
        let profileGradeRequestId = 0;
        let currentProfileUserId = null;

        function resetStaffAvatar() {
            profileRequestId += 1;
            const avatar = document.getElementById("staffAvatar");
            avatar.onerror = null;
            avatar.src = DEFAULT_AVATAR;
        }

        async function loadStaffAvatar(staff, authUserId) {
            if (currentProfileUserId !== authUserId) return;

            const requestId = ++profileRequestId;
            const avatar = document.getElementById("staffAvatar");
            const filename = typeof staff.foto_profile === "string"
                ? staff.foto_profile.trim()
                : "";

            avatar.onerror = null;
            avatar.src = DEFAULT_AVATAR;
            if (!filename || requestId !== profileRequestId) return;

            const cacheKey = `${authUserId}:${staff.kode}:${filename}`;
            const now = Date.now();
            if (profileUrlCache?.key === cacheKey &&
                (profileUrlCache.failedUntil > now ||
                    (profileUrlCache.url && profileUrlCache.expiresAt - now > PROFILE_URL_REFRESH_MARGIN_MS))) {
                if (profileUrlCache.url) showProfileImage(avatar, profileUrlCache.url, requestId, cacheKey);
                return;
            }

            if (profileUrlCache?.key !== cacheKey || !profileUrlCache.promise) {
                const entry = { key: cacheKey, url: null, expiresAt: 0, failedUntil: 0, promise: null };
                entry.promise = supabaseClient.storage
                    .from("profile")
                    .createSignedUrl(filename, PROFILE_URL_TTL_SECONDS)
                    .then(({ data, error }) => {
                        if (error || !data?.signedUrl) throw error || new Error("Signed URL foto profil tidak tersedia.");
                        entry.url = data.signedUrl;
                        entry.expiresAt = Date.now() + PROFILE_URL_TTL_SECONDS * 1000;
                        return entry.url;
                    })
                    .catch((error) => {
                        entry.failedUntil = Date.now() + PROFILE_URL_FAILURE_CACHE_MS;
                        console.warn("Foto profil tidak dapat dimuat:", error);
                        return null;
                    })
                    .finally(() => { entry.promise = null; });
                profileUrlCache = entry;
            }

            const url = await profileUrlCache.promise;
            if (url && requestId === profileRequestId && currentProfileUserId === authUserId) {
                showProfileImage(avatar, url, requestId, cacheKey);
            }
        }

        function showProfileImage(avatar, url, requestId, cacheKey) {
            avatar.onerror = () => {
                if (requestId !== profileRequestId) return;
                avatar.onerror = null;
                avatar.src = DEFAULT_AVATAR;
                if (profileUrlCache?.key === cacheKey) {
                    profileUrlCache.url = null;
                    profileUrlCache.expiresAt = 0;
                    profileUrlCache.failedUntil = Date.now() + PROFILE_URL_FAILURE_CACHE_MS;
                }
            };
            avatar.src = url;
        }


        /* =========================
           LOAD USER + STAFF
        ========================== */

        async function loadLegacyStaffProfile() {

            const {
                data: {
                    session
                }
            } =
                await supabaseClient.auth.getSession();


            // Tidak login
            if (!session) {

                window.location.href =
                    "index.html";

                return;
            }


            const user =
                session.user;

            const email =
                user.email;


            /*
             * Ambil data staff berdasarkan email
             *
             * Struktur tabel:
             *
             * staff
             * ├── kode
             * ├── nama
             * ├── email
             * └── ...
             */

            const {
                data: staff,
                error
            } =
                await supabaseClient
                    .from("staff")
                    .select("kode, nama, email")
                    .eq("email", email)
                    .maybeSingle();

            console.log("EMAIL LOGIN:", email);
            console.log("DATA STAFF:", staff);
            console.log("ERROR STAFF:", error);

            if (error) {
                document.getElementById("staffName").textContent = "ERROR";
                document.getElementById("staffDetail").textContent = error.message;
                return;
            }

            if (!staff) {
                document.getElementById("staffName").textContent = "STAFF TIDAK DITEMUKAN";
                document.getElementById("staffDetail").textContent = email;
                return;
            }

            document.getElementById("staffName").textContent = staff.nama;
            document.getElementById("staffDetail").textContent =
                `${staff.kode} · ${staff.email}`;

            if (error) {

                console.error(
                    "Gagal mengambil data staff:",
                    error
                );

                document
                    .getElementById("staffName")
                    .textContent =
                    staff.nama || "Staff";

                document
                    .getElementById("staffDetail")
                    .textContent =
                    `${staff.kode || "-"} · ${staff.email || email}`;

                return;
            }


            if (!staff) {

                document
                    .getElementById("staffName")
                    .textContent =
                    "User";

                document
                    .getElementById("staffDetail")
                    .textContent =
                    email;

                console.warn(
                    "Data staff tidak ditemukan untuk:",
                    email
                );

                return;
            }


            // Tampilkan nama
            document
                .getElementById("staffName")
                .textContent =
                staff.nama || "User";


            // Tampilkan kode - email
            document
                .getElementById("staffDetail")
                .textContent =
                `${staff.kode || "-"} · ${staff.email || email}`;

        }


        async function loadStaffProfile() {

            try {

                const {
                    data: {
                        session
                    },
                    error: sessionError
                } =
                    await supabaseClient.auth.getSession();


                if (sessionError) {

                    throw sessionError;

                }


                if (!session) {

                    window.location.href =
                        "index.html";

                    return;

                }

                if (currentProfileUserId !== session.user.id) {
                    profileUrlCache = null;
                    currentProfileUserId = session.user.id;
                    resetStaffAvatar();
                }


                const email =
                    session.user.email;

                const {
                    data: staff,
                    error
                } =
                    await supabaseClient
                        .from("staff")
                        .select("kode, nama, email, level, foto_profile")
                        .eq("email", email)
                        .maybeSingle();


                if (error) {

                    console.error(
                        "Gagal mengambil data staff:",
                        error
                    );

                    document.getElementById("staffName").textContent =
                        "Profil staff tidak dapat dimuat";

                    document.getElementById("staffDetail").textContent =
                        email;

                    return;

                }


                if (!staff) {

                    console.warn(
                        "Data staff tidak ditemukan untuk:",
                        email
                    );

                    document.getElementById("staffName").textContent =
                        "Staff tidak ditemukan";

                    document.getElementById("staffDetail").textContent =
                        email;

                    return;

                }


                document.getElementById("staffName").textContent =
                    staff.nama;

                document.getElementById("staffDetail").textContent =
                    `${staff.kode} · ${staff.email}`;

                void loadStaffAvatar(staff, session.user.id);

                const menuGrid =
                    document.getElementById("menuGrid");

                const currentLevel = Number(staff.level);
                const gradeElement = document.getElementById("staffGrade");
                const gradeRequestId = ++profileGradeRequestId;
                gradeElement.hidden = true;
                gradeElement.replaceChildren();
                if (currentLevel !== 4 && staff.kode) {
                    const { data: teacher, error: gradeError } = await supabaseClient
                        .from("master_tentor")
                        .select("grade_fee,istraining")
                        .eq("kode", staff.kode)
                        .maybeSingle();
                    if (gradeRequestId !== profileGradeRequestId) return;
                    if (gradeError) {
                        console.warn("Grade tentor tidak dapat dimuat:", gradeError);
                    } else {
                        const grade = String(teacher?.grade_fee || "").trim().toUpperCase();
                        const starsByGrade = { A: 5, "B+": 4.5, B: 4, "C+": 3.5, C: 3, D: 2 };
                        const stars = starsByGrade[grade];
                        const indicators = [];
                        if (stars) {
                            const rating = document.createElement("span");
                            rating.className = "profile-grade-stars";
                            rating.setAttribute("aria-label", `${stars} dari 5 bintang`);
                            for (let index = 0; index < Math.floor(stars); index += 1) {
                                const star = document.createElement("span");
                                star.textContent = "★";
                                rating.append(star);
                            }
                            if (stars % 1) {
                                const halfStar = document.createElement("span");
                                halfStar.className = "half-star";
                                halfStar.textContent = "★";
                                rating.append(halfStar);
                            }
                            indicators.push(rating);
                        }
                        if (teacher?.istraining === true || String(teacher?.istraining).toLowerCase() === "true") {
                            const training = document.createElement("span");
                            training.className = "profile-training-badge";
                            training.setAttribute("aria-label", "Status training");
                            training.innerHTML = '<span aria-hidden="true">&#127891;</span><span>TRAINING</span>';
                            indicators.push(training);
                        }
                        if (indicators.length) {
                            // Replace in one operation so repeated auth/profile loads
                            // cannot accumulate duplicate indicators.
                            gradeElement.replaceChildren(...indicators);
                            gradeElement.hidden = false;
                        }
                    }
                }
                menuGrid.querySelectorAll(".menu-card[data-access-level]").forEach((menu) => {
                    const requiredLevel = Number(menu.dataset.accessLevel);
                    const isHierarchicalLevel = [2, 3, 4].includes(currentLevel);
                    const isAllowedLegacyLevel = currentLevel === 1 && menu.hasAttribute("data-allow-level-1");
                    menu.hidden = !(
                        (isHierarchicalLevel && currentLevel >= requiredLevel) ||
                        isAllowedLegacyLevel
                    );
                });
                menuGrid.querySelectorAll(".menu-section").forEach((section) => {
                    section.hidden = !section.querySelector(".menu-card:not([hidden])");
                    const heading = section.querySelector(".menu-section-title");
                    if (heading) heading.hidden = currentLevel === 2 && heading.textContent.trim() === "Operasional Tentor";
                });

                menuGrid.hidden = false;

            } catch (error) {

                console.error(
                    "Gagal memeriksa sesi atau memuat staff:",
                    error
                );

                document.getElementById("staffName").textContent =
                    "Profil tidak dapat dimuat";

                document.getElementById("staffDetail").textContent =
                    "Silakan muat ulang halaman.";

            }

        }


        /* =========================
           LOGOUT
        ========================== */

        async function logout() {

            const {
                error
            } =
                await supabaseClient.auth.signOut();


            if (error) {

                console.error(
                    "Logout gagal:",
                    error
                );

                alert(
                    "Logout gagal. Silakan coba lagi."
                );

                return;
            }


            window.location.href =
                "index.html";

        }

        supabaseClient.auth.onAuthStateChange((event, session) => {
            if (event === "SIGNED_OUT" || !session) {
                currentProfileUserId = null;
                profileUrlCache = null;
                resetStaffAvatar();
                return;
            }

            if (event === "SIGNED_IN" && session.user.id !== currentProfileUserId) {
                currentProfileUserId = null;
                profileUrlCache = null;
                resetStaffAvatar();
                window.setTimeout(() => { void loadStaffProfile(); }, 0);
            }
        });


        document
            .getElementById("logoutButtonTop")
            .addEventListener(
                "click",
                logout
            );


        /* =========================
           START
        ========================== */

        loadStaffProfile();
