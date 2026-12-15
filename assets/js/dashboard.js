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

                const levelTwoMenus =
                    menuGrid.querySelectorAll("[data-level-2-only]");

                const existingMenus =
                    menuGrid.querySelectorAll(".menu-card:not([data-level-2-only]):not([data-kbm-menu]):not([data-kbm-recap-menu]):not([data-izin-menu]):not([data-estimasi-fee-menu]):not([data-pembayaran-fee-menu]):not([data-transaksi-tentor-menu]):not([data-laporan-transaksi-tentor-menu])");

                const isLevelTwo =
                    Number(staff.level) === 2;

                levelTwoMenus.forEach((menu) => {
                    menu.hidden = !isLevelTwo;
                });

                existingMenus.forEach((menu) => {
                    menu.hidden = isLevelTwo;
                });

                const kbmMenu = menuGrid.querySelector("[data-kbm-menu]");
                if (kbmMenu) kbmMenu.hidden = ![1, 2, 3, 4].includes(Number(staff.level));
                const recapMenu = menuGrid.querySelector("[data-kbm-recap-menu]");
                if (recapMenu) recapMenu.hidden = ![1, 2, 3, 4].includes(Number(staff.level));
                const izinMenu = menuGrid.querySelector("[data-izin-menu]");
                if (izinMenu) izinMenu.hidden = ![2, 3, 4].includes(Number(staff.level));
                const pembayaranFeeMenu = menuGrid.querySelector("[data-pembayaran-fee-menu]");
                if (pembayaranFeeMenu) pembayaranFeeMenu.hidden = ![3, 4].includes(Number(staff.level));
                const transaksiTentorMenu = menuGrid.querySelector("[data-transaksi-tentor-menu]");
                if (transaksiTentorMenu) transaksiTentorMenu.hidden = ![3, 4].includes(Number(staff.level));
                const laporanTransaksiTentorMenu = menuGrid.querySelector("[data-laporan-transaksi-tentor-menu]");
                if (laporanTransaksiTentorMenu) laporanTransaksiTentorMenu.hidden = ![3, 4].includes(Number(staff.level));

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
