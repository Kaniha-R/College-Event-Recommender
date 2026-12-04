/* =========================================================
   TrackFest — static single-page application
   Hash routing (#/dashboard) so refresh never 404s on Netlify.
   ========================================================= */
(function () {
    "use strict";

    var S = window.CPStore;
    var R = window.CPRecommender;
    var appEl = document.getElementById("app");
    var navEl = document.getElementById("navActions");
    var alertEl = document.getElementById("alertArea");

    var pendingFlash = [];
    var dashState = { category: "All", q: "", sort: "date", showRecoOnly: false };
    var dashCache = null;

    /* ======================= helpers ======================= */
    function esc(v) {
        return String(v === null || v === undefined ? "" : v)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    function safeUrl(u) {
        if (!u) { return ""; }
        try {
            var x = new URL(u);
            return (x.protocol === "http:" || x.protocol === "https:") ? x.href : "";
        } catch (e) { return ""; }
    }
    function safeImg(src) {
        if (!src) { return ""; }
        if (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+\/=]+$/.test(src)) { return src; }
        if (/^assets\/images\/[A-Za-z0-9._-]+$/.test(src)) { return src; }
        return "";
    }
    function roleLabel(role) { return role === "college" ? "Institution" : role.charAt(0).toUpperCase() + role.slice(1); }
    function dateRange(ev) {
        return esc(ev.event_date) + (ev.event_end_date && ev.event_end_date !== ev.event_date ? " to " + esc(ev.event_end_date) : "");
    }
    function endDate(ev) { return ev.event_end_date || ev.event_date; }
    function withCount(ev) {
        var c = {}; Object.keys(ev).forEach(function (k) { c[k] = ev[k]; });
        c.reg_count = S.regCount(ev.event_id);
        return c;
    }
    function isFull(ev) { return ev.capacity !== null && ev.capacity !== undefined && ev.capacity !== "" && ev.reg_count >= ev.capacity; }
    function hasCapacity(ev) { return ev.capacity !== null && ev.capacity !== undefined && ev.capacity !== ""; }
    function homeFor(user) {
        if (!user) { return "#/login/student"; }
        return user.role === "college" ? "#/institute" : (user.role === "admin" ? "#/admin" : "#/dashboard");
    }
    var redirected = false;
    function go(hash) {
        if (location.hash === hash) { route(); } else { location.hash = hash; }
        redirected = true;
    }
    function statusBadge(status) {
        var cls = { Published: "bg-success", Draft: "bg-secondary", Completed: "bg-info", Cancelled: "bg-danger" }[status] || "bg-secondary";
        return '<span class="badge ' + cls + '">' + esc(status || "Published") + "</span>";
    }
    function flash(type, message) { pendingFlash.push({ type: type, message: message }); }
    function showFlashes() {
        alertEl.innerHTML = pendingFlash.map(function (f) {
            return '<div class="alert alert-' + f.type + ' alert-dismissible fade show" role="alert">' + esc(f.message) +
                '<button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button></div>';
        }).join("");
        pendingFlash = [];
    }
    function flashNow(type, message) { flash(type, message); showFlashes(); window.scrollTo({ top: 0, behavior: "smooth" }); }
    function emptyState(emoji, text, actionHtml) {
        return '<div class="empty-state"><span class="emoji">' + emoji + "</span><div>" + text + "</div>" + (actionHtml ? '<div class="mt-3">' + actionHtml + "</div>" : "") + "</div>";
    }
    function formData(form) {
        var out = {}, fd = new FormData(form);
        fd.forEach(function (v, k) {
            if (k === "interests") { (out.interests = out.interests || []).push(v); } else { out[k] = typeof v === "string" ? v.trim() : v; }
        });
        return out;
    }
    function storageWarning() {
        flashNow("danger", "Browser storage is full or blocked, so this change could not be saved permanently. Try removing large poster images or clearing site data.");
    }

    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    /* ---------- confirm dialog ---------- */
    function confirmDialog(message, okLabel, title) {
        return new Promise(function (resolve) {
            var el = document.getElementById("confirmModal");
            var modal = bootstrap.Modal.getOrCreateInstance(el);
            var ok = document.getElementById("confirmOk");
            var decided = false;
            document.getElementById("confirmMessage").textContent = message;
            document.getElementById("confirmTitle").textContent = title || "Please confirm";
            ok.textContent = okLabel || "Confirm";
            function onOk() { decided = true; cleanup(); modal.hide(); resolve(true); }
            function onHidden() { cleanup(); if (!decided) { resolve(false); } }
            function cleanup() { ok.removeEventListener("click", onOk); el.removeEventListener("hidden.bs.modal", onHidden); }
            ok.addEventListener("click", onOk);
            el.addEventListener("hidden.bs.modal", onHidden);
            modal.show();
        });
    }

    /* ---------- poster reading / compression ---------- */
    function readPoster(file) {
        return new Promise(function (resolve, reject) {
            if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) { reject(new Error("Poster must be a PNG, JPG, JPEG or WEBP image.")); return; }
            if (file.size > 6 * 1024 * 1024) { reject(new Error("Poster image must be smaller than 6 MB.")); return; }
            var fr = new FileReader();
            fr.onerror = function () { reject(new Error("Could not read the selected image.")); };
            fr.onload = function () {
                var img = new Image();
                img.onerror = function () { reject(new Error("The selected file is not a valid image.")); };
                img.onload = function () {
                    var max = 900, scale = Math.min(1, max / Math.max(img.width, img.height));
                    var c = document.createElement("canvas");
                    c.width = Math.max(1, Math.round(img.width * scale));
                    c.height = Math.max(1, Math.round(img.height * scale));
                    var ctx = c.getContext("2d");
                    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height);
                    ctx.drawImage(img, 0, 0, c.width, c.height);
                    resolve(c.toDataURL("image/jpeg", 0.8));
                };
                img.src = fr.result;
            };
            fr.readAsDataURL(file);
        });
    }

    /* ======================= navigation bar ======================= */
    /* ======================= navigation bar ======================= */
    function renderNav(user) {
        var current = (location.hash.replace(/^#\/?/, "") || "").split("/")[0];

        function navLink(href, label, activeKeys) {
            var isActive = activeKeys.indexOf(current) !== -1;
            return '<a href="' + href + '" class="nav-link tf-nav-link' + (isActive ? " active" : "") + '">' + label + "</a>";
        }

        if (!user) {
            if (current === "login" || current === "register" || current === "") {
                navEl.innerHTML = '<span class="text-light opacity-75 small">College Event Recommender</span>';
            } else {
                navEl.innerHTML =
                    '<div class="d-flex align-items-center gap-2">' +
                    '<a href="#/login/student" class="btn btn-sm btn-outline-light">Login</a>' +
                    '<a href="#/register/student" class="btn btn-sm btn-primary fw-semibold">Register</a>' +
                    "</div>";
            }
            return;
        }

        var links = "";

        if (user.role === "college") {
            links = navLink("#/institute", "Dashboard", ["institute"]);
        } else if (user.role === "admin") {
            links =
                navLink("#/dashboard", "Events", ["dashboard"]) +
                navLink("#/admin", "Admin Panel", ["admin"]) +
                navLink("#/profile", "My Profile", ["profile"]);
        } else {
            links =
                navLink("#/dashboard", "Events", ["dashboard"]) +
                navLink("#/profile", "My Profile", ["profile"]);
        }

        navEl.innerHTML =
            '<div class="navbar-nav flex-lg-row gap-1 gap-lg-2">' + links + "</div>" +
            '<div class="d-flex align-items-center flex-wrap gap-2 ms-lg-2 pt-2 pt-lg-0 tf-nav-right">' +
            '<span class="tf-user-pill" title="' + esc(user.email) + '">' +
            '<span class="tf-user-dot"></span>' +
            esc(user.name) + ' <span class="opacity-75">(' + roleLabel(user.role) + ")</span>" +
            "</span>" +
            '<button type="button" class="btn btn-sm btn-outline-danger tf-logout-btn" data-action="logout">Logout</button>' +
            "</div>";
    }

    /* ======================= LOGIN ======================= */
    var DEMO = {
        student: { who: "Student", id: "student@trackfest.demo", pw: "student123" },
        institution: { who: "Institution", id: "institution@trackfest.demo", pw: "inst123" },
        admin: { who: "Admin", id: "System Admin", pw: "admin123" }
    };

    function pageLogin(portal) {
        if (["student", "institution", "admin"].indexOf(portal) === -1) { portal = "student"; }
        var titles = { student: "Student Sign In", institution: "Institution Sign In", admin: "System Admin Sign In" };
        var subs = {
            student: "Discover personalized campus events and enroll in seconds.",
            institution: "Publish campus events and manage your institution's listings.",
            admin: "Manage users, institutions, events, and student enrollments."
        };
        var btn = { student: "Login as Student", institution: "Login as Institution", admin: "Login as Admin" };
        function tab(p, label) {
            return '<li class="nav-item"><a class="nav-link ' + (portal === p ? "active" : "") + '" href="#/login/' + p + '">' + label + "</a></li>";
        }
        var d = DEMO[portal];
        var idField = portal === "admin"
            ? '<div class="mb-3"><label class="form-label" for="loginName">Admin Name</label>' +
              '<input type="text" id="loginName" name="name" class="form-control" placeholder="e.g., System Admin" autocomplete="username" required></div>'
            : '<div class="mb-3"><label class="form-label" for="loginEmail">' + (portal === "institution" ? "Institution Email" : "College Email") + "</label>" +
              '<input type="email" id="loginEmail" name="email" class="form-control" autocomplete="username" required></div>';
        var footer = portal === "admin"
            ? '<p class="text-center text-muted mt-3 mb-0 small">Restricted to authorized system administrators.</p>'
            : '<p class="text-center mt-3 mb-0 small">' + (portal === "institution"
                ? 'New institution or club lead? <a href="#/register/institution">Register Institution</a>'
                : 'New student? <a href="#/register/student">Register as Student</a>') + "</p>";

        appEl.innerHTML =
            '<div class="row justify-content-center mt-4"><div class="col-md-6 col-lg-5"><div class="card no-hover p-4">' +
            '<ul class="nav nav-pills nav-fill mb-4 gap-1 bg-light p-1 rounded">' + tab("student", "Student") + tab("institution", "Institution") + tab("admin", "Admin") + "</ul>" +
            '<h3 class="mb-1 fw-bold text-center">' + titles[portal] + "</h3>" +
            '<p class="text-muted small text-center mb-4">' + subs[portal] + "</p>" +
            '<form data-form="login" novalidate><input type="hidden" name="portal" value="' + portal + '">' + idField +
            '<div class="mb-3"><label class="form-label" for="loginPw">Password</label>' +
            '<input type="password" id="loginPw" name="password" class="form-control" autocomplete="current-password" required></div>' +
            '<button type="submit" class="btn btn-primary w-100">' + btn[portal] + "</button></form>" + footer +
            '<div class="demo-box mt-4"><div class="fw-semibold mb-1">Demo ' + d.who + " account</div>" +
            (portal === "admin" ? "Name" : "Email") + ": <code>" + esc(d.id) + "</code><br>Password: <code>" + esc(d.pw) + "</code>" +
            '<div class="mt-2"><button type="button" class="btn btn-sm btn-outline-primary" data-action="fill-demo" data-portal="' + portal + '">Fill demo credentials</button></div></div>' +
            '<p class="storage-note text-center mt-3 mb-0">Accounts and events are saved in this browser only (LocalStorage). They are not shared with other users or devices.</p>' +
            "</div></div></div>";
    }

    function doLogin(form) {
        var f = formData(form), portal = f.portal, user = null;
        if (!f.password) { return flashNow("danger", "Please enter your password."); }
        if (portal === "admin") {
            if (!f.name) { return flashNow("danger", "Please enter the admin name."); }
            user = S.users().filter(function (u) { return u.role === "admin" && u.name.toLowerCase() === f.name.toLowerCase(); })[0];
        } else {
            if (!EMAIL_RE.test(f.email || "")) { return flashNow("danger", "Please enter a valid email address."); }
            user = S.findUserByEmail(f.email);
            var wanted = portal === "institution" ? "college" : "student";
            if (user && user.role !== wanted) {
                return flashNow("danger", "This account is registered as " + roleLabel(user.role) + ". Use the " + roleLabel(user.role) + " tab to sign in.");
            }
        }
        if (!user || user.password_hash !== S.hash(f.password)) { return flashNow("danger", "Invalid credentials. Please check and try again."); }
        S.setSession(user.user_id);
        flash("success", "Welcome back, " + user.name + "!");
        go(homeFor(user));
    }

    /* ======================= REGISTER ======================= */
    function pageRegister(portal) {
        var inst = portal === "institution";
        var interestsHtml = S.INTEREST_OPTIONS.map(function (it, i) {
            return '<div class="form-check form-check-inline border rounded px-3 py-1 bg-light"><input class="form-check-input" type="checkbox" name="interests" value="' +
                esc(it) + '" id="int_' + i + '"><label class="form-check-label" for="int_' + i + '">' + esc(it) + "</label></div>";
        }).join("");
        appEl.innerHTML =
            '<div class="row justify-content-center"><div class="col-md-8 col-lg-7"><div class="card no-hover p-4">' +
            '<h3 class="mb-1 fw-bold">' + (inst ? "Create Institution Account" : "Create Student Account") + "</h3>" +
            '<p class="text-muted small mb-3">' + (inst
                ? "Register as a college or club organizer to publish events and reach interested students."
                : "Register as a student to get AI-powered event recommendations tailored to your interests.") + "</p>" +
            '<form data-form="register" novalidate><input type="hidden" name="role" value="' + (inst ? "college" : "student") + '">' +
            '<div class="row g-3">' +
            '<div class="col-12"><label class="form-label" for="regName">' + (inst ? "Coordinator / Contact Name" : "Full Name") + '</label><input type="text" id="regName" name="name" class="form-control" maxlength="80" required></div>' +
            '<div class="col-md-6"><label class="form-label" for="regEmail">' + (inst ? "Official Institution Email" : "Student Email") + '</label><input type="email" id="regEmail" name="email" class="form-control" maxlength="120" autocomplete="email" required></div>' +
            '<div class="col-md-6"><label class="form-label" for="regPw">Password <span class="text-muted small">(min 6 characters)</span></label><input type="password" id="regPw" name="password" class="form-control" minlength="6" autocomplete="new-password" required></div>' +
            '<div class="col-12"><label class="form-label" for="regCollege">' + (inst ? "Institution / Organization Name" : "College / Institution Name") + '</label><input type="text" id="regCollege" name="college_name" class="form-control" maxlength="150" placeholder="e.g., Mount Zion College of Engineering and Technology" required></div>' +
            (inst ? "" :
                '<div class="col-md-8"><label class="form-label" for="regDept">Department</label><input type="text" id="regDept" name="department" class="form-control" maxlength="80" placeholder="e.g., AI &amp; Data Science"></div>' +
                '<div class="col-md-4"><label class="form-label" for="regYear">Year</label><select id="regYear" name="year" class="form-select"><option value="1">1st Year</option><option value="2">2nd Year</option><option value="3">3rd Year</option><option value="4">4th Year</option></select></div>' +
                '<div class="col-12"><label class="form-label fw-semibold">Select Your Interests (Powers AI Recommendations)</label><div class="d-flex flex-wrap gap-2">' + interestsHtml + "</div></div>") +
            '</div><button type="submit" class="btn btn-primary w-100 mt-4">' + (inst ? "Register Institution" : "Register Student") + "</button></form>" +
            '<p class="text-center mt-3 mb-0 small">Already have an account? <a href="#/login/' + (inst ? "institution" : "student") + '">Sign in</a></p>' +
            "</div></div></div>";
    }

    function doRegister(form) {
        var f = formData(form), role = f.role === "college" ? "college" : "student";
        if (!f.name || f.name.length < 2) { return flashNow("danger", "Please enter your full name (at least 2 characters)."); }
        if (!EMAIL_RE.test(f.email || "")) { return flashNow("danger", "Please enter a valid email address."); }
        if (!f.password || f.password.length < 6) { return flashNow("danger", "Password must be at least 6 characters long."); }
        if (!f.college_name || f.college_name.length < 2) { return flashNow("danger", "Please enter your college / institution name."); }
        if (S.findUserByEmail(f.email)) { return flashNow("danger", "An account with this email already exists. Please sign in instead."); }
        var user = S.createUser({
            name: f.name, email: f.email, password: f.password, role: role, college_name: f.college_name,
            department: role === "student" ? (f.department || "") : "",
            year: role === "student" ? f.year : null,
            interests: role === "student" ? (f.interests || []) : []
        });
        S.setSession(user.user_id);
        flash("success", "Account created successfully. Welcome to TrackFest, " + user.name + "!");
        go(homeFor(user));
    }

    /* ======================= EVENT CARDS / STUDENT DASHBOARD ======================= */
    function visibleEvents() {
        var t = S.today();
        return S.events().filter(function (e) { return e.status === "Published" && endDate(e) >= t; }).map(withCount);
    }
    function myRegistrations(userId) {
        return S.registrations().filter(function (r) { return r.user_id === userId; });
    }
    function enrollButton(ev, user, enrolled, outline) {
        if (!user || user.role !== "student") { return ""; }
        if (enrolled[ev.event_id]) { return '<span class="badge bg-success">Enrolled &#10003;</span>'; }
        if (isFull(ev)) { return '<span class="badge bg-danger">Event Full</span>'; }
        return '<button type="button" class="btn btn-sm ' + (outline ? "btn-outline-primary" : "btn-primary") + '" data-action="enroll" data-id="' + esc(ev.event_id) + '">Enroll Now</button>';
    }
    function eventCard(ev, user, enrolled, opts) {
        opts = opts || {};
        var img = safeImg(ev.image_path), url = safeUrl(ev.website_url);
        var matchBadge = opts.match ? '<span class="badge match-badge">' + ev.match_score + "% Match</span>" : "";
        return '<div class="col-md-6 col-lg-4"><div class="card h-100 overflow-hidden' + (opts.rec ? " border-primary border-opacity-25" : "") + '">' +
            (img ? '<img src="' + esc(img) + '" class="card-img-top event-poster" alt="' + esc(ev.title) + ' poster" loading="lazy">' : "") +
            '<div class="p-3 d-flex flex-column flex-grow-1">' +
            '<div class="d-flex justify-content-between align-items-start mb-2"><span class="badge ' + (opts.rec ? "bg-secondary" : "bg-dark") + '">' + esc(ev.category) + "</span>" + matchBadge + "</div>" +
            (opts.match ? '<div class="match-meter mb-2"><span style="width:' + ev.match_score + '%"></span></div>' : "") +
            '<h5 class="fw-bold mb-1">' + esc(ev.title) + "</h5>" +
            '<small class="text-muted mb-2">&#127963; ' + esc(ev.college_name) + "</small>" +
            '<p class="text-muted small flex-grow-1">' + esc(ev.description) + "</p>" +
            '<div class="mb-2"><small class="text-primary fw-semibold">Tags: ' + esc(ev.tags) + "</small>" +
            (hasCapacity(ev) ? '<small class="text-muted d-block mt-1">Seats: ' + ev.reg_count + " / " + esc(ev.capacity) + "</small>" : "") + "</div>" +
            '<div class="d-flex justify-content-between align-items-center border-top pt-2 mt-2 gap-2 flex-wrap">' +
            '<small class="text-muted">' + dateRange(ev) + " | " + esc(ev.venue) + "</small>" +
            '<div class="d-flex align-items-center gap-2">' +
            (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline-secondary">Website</a>' : "") +
            enrollButton(ev, user, enrolled, !opts.rec) + "</div></div></div></div></div>";
    }

    function applyDashboardView() {
        var allSec = document.getElementById("allEventsSection");
        var recoSec = document.getElementById("recoSection");
        var toggleBtn = document.getElementById("toggleRecoBtn");
        if (!allSec || !recoSec) { return; }

        if (dashState.showRecoOnly) {
            allSec.classList.add("d-none");
            recoSec.classList.remove("d-none");
            if (toggleBtn) {
                toggleBtn.classList.remove("btn-outline-primary");
                toggleBtn.classList.add("btn-primary");
            }
        } else {
            recoSec.classList.add("d-none");
            allSec.classList.remove("d-none");
            if (toggleBtn) {
                toggleBtn.classList.remove("btn-primary");
                toggleBtn.classList.add("btn-outline-primary");
            }
        }
    }

    function pageDashboard(user) {
        var isStudent = user.role === "student";
        var catButtons = ["All"].concat(S.CATEGORIES).map(function (c) {
            return '<button type="button" class="btn btn-sm ' + (dashState.category === c ? "active" : "") + '" data-action="set-category" data-cat="' + esc(c) + '">' + esc(c) + "</button>";
        }).join("");

        var recoBtnHtml = isStudent
            ? '<button type="button" class="btn btn-sm btn-outline-primary d-flex align-items-center gap-2" id="toggleRecoBtn" data-action="toggle-reco">' +
              '<span>&#10024; Recommended For You</span>' +
              '<span class="badge bg-primary text-white" id="recoCountBadge">0</span>' +
              "</button>"
            : "";

        appEl.innerHTML =
            /* ALL UPCOMING EVENTS SECTION AT THE TOP */
            '<div id="allEventsSection">' +
            '<div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">' +
            '<h4 class="fw-bold mb-0">All Upcoming Campus Events</h4>' +
            '<div class="d-flex align-items-center flex-wrap gap-2">' +
            '<div class="category-filter" id="categoryFilter">' + catButtons + "</div>" +
            recoBtnHtml +
            "</div></div>" +
            '<div class="row g-2 mb-3"><div class="col-md-8"><input type="search" id="eventSearch" class="form-control" placeholder="Search by title, description, tags, venue or college" value="' + esc(dashState.q) + '" aria-label="Search events"></div>' +
            '<div class="col-md-4"><select id="eventSort" class="form-select" aria-label="Sort events">' +
            '<option value="date">Sort: Soonest first</option><option value="date-desc">Sort: Latest first</option><option value="title">Sort: Title A-Z</option>' +
            (isStudent ? '<option value="match">Sort: Best AI match</option>' : "") + "</select></div></div>" +
            '<div class="small text-muted mb-3" id="eventCount"></div><div class="row g-4" id="eventGrid"></div>' +
            "</div>" +
            /* RECOMMENDED SECTION (HIDDEN BY DEFAULT; SHOWN ALONE WHEN BUTTON CLICKED) */
            (isStudent ? '<div id="recoSection" class="d-none"></div>' : "");

        document.getElementById("eventSort").value = dashState.sort;
        if (document.getElementById("eventSort").value !== dashState.sort) { dashState.sort = "date"; document.getElementById("eventSort").value = "date"; }

        var all = visibleEvents();
        var enrolled = {};
        var mine = isStudent ? myRegistrations(user.user_id) : [];
        mine.forEach(function (r) { enrolled[r.event_id] = true; });
        var past = mine.map(function (r) { return S.getEvent(r.event_id); }).filter(Boolean);
        var pool = all.filter(function (e) { return !enrolled[e.event_id] && !isFull(e); });
        dashCache = { user: user, all: all, enrolled: enrolled, scores: {} };

        if (isStudent) {
            var rec = R.recommend(user, pool, past, 3);
            R.recommend(user, all, past, 999).results.forEach(function (e) { dashCache.scores[e.event_id] = e.match_score; });
            var badge = document.getElementById("recoCountBadge");
            if (badge) { badge.textContent = rec.results.length; }
            renderRecommendations(user, rec, enrolled);
        }
        renderEventGrid();
        applyDashboardView();
    }

    function renderRecommendations(user, rec, enrolled) {
        var el = document.getElementById("recoSection");
        if (!el) { return; }
        var subtitle = rec.basis === "interests"
            ? 'Ranked by TF-IDF &amp; Cosine Similarity based on your interests: <strong>' + esc(user.interests.join(", ")) + "</strong>"
            : 'Ranked by TF-IDF &amp; Cosine Similarity based on your <strong>Past Registrations</strong>';
        var body;
        if (rec.basis === "none") {
            body = '<div class="card no-hover p-3">' + emptyState("&#10024;", "Pick a few interests to unlock personalized AI recommendations.",
                '<a href="#/profile" class="btn btn-sm btn-primary">Choose My Interests</a>') + "</div>";
        } else if (!rec.results.length) {
            body = '<div class="card no-hover p-3">' + emptyState("&#128269;", "No matching upcoming events right now. Check back soon or update your interests.",
                '<a href="#/profile" class="btn btn-sm btn-outline-primary">Update Interests</a>') + "</div>";
        } else {
            body = '<div class="row g-4">' + rec.results.map(function (ev) { return eventCard(ev, user, enrolled, { rec: true, match: true }); }).join("") + "</div>";
        }
        el.innerHTML =
            '<div class="mb-5">' +
            '<div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">' +
            '<div><h4 class="fw-bold mb-0">&#10024; Recommended For You</h4><small class="text-muted">' + subtitle + "</small></div>" +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-action="back-to-all">&larr; Back to All Events</button>' +
            "</div>" + body + "</div>";
    }

    function renderEventGrid() {
        var grid = document.getElementById("eventGrid");
        if (!grid || !dashCache) { return; }
        var q = dashState.q.toLowerCase(), list = dashCache.all.filter(function (e) {
            if (dashState.category !== "All" && e.category !== dashState.category) { return false; }
            if (!q) { return true; }
            return [e.title, e.description, e.tags, e.venue, e.college_name, e.category].join(" ").toLowerCase().indexOf(q) !== -1;
        });
        var sc = dashCache.scores;
        list.sort(function (a, b) {
            switch (dashState.sort) {
                case "date-desc": return a.event_date < b.event_date ? 1 : -1;
                case "title": return a.title.localeCompare(b.title);
                case "match": return (sc[b.event_id] || 0) - (sc[a.event_id] || 0) || (a.event_date < b.event_date ? -1 : 1);
                default: return a.event_date < b.event_date ? -1 : (a.event_date > b.event_date ? 1 : 0);
            }
        });
        document.getElementById("eventCount").textContent = list.length + (list.length === 1 ? " event" : " events") + " found";
        if (!list.length) {
            var filtered = dashState.category !== "All" || dashState.q;
            grid.innerHTML = '<div class="col-12"><div class="card no-hover">' + emptyState("&#128197;",
                filtered ? "No events match your search or filters." : "No upcoming events have been published yet.",
                filtered ? '<button type="button" class="btn btn-sm btn-outline-primary" data-action="clear-filters">Clear filters</button>' : "") + "</div></div>";
            return;
        }
        var showMatch = dashState.sort === "match";
        grid.innerHTML = list.map(function (e) {
            var c = e; if (showMatch && sc[e.event_id]) { c = Object.assign({}, e, { match_score: sc[e.event_id] }); }
            return eventCard(c, dashCache.user, dashCache.enrolled, { match: showMatch && !!sc[e.event_id] });
        }).join("");
    }

    /* ---------- enrollment ---------- */
    function openEnroll(eventId) {
        var user = S.currentUser(), ev = S.getEvent(eventId);
        if (!user || user.role !== "student") { return; }
        if (!ev) { return flashNow("danger", "This event no longer exists."); }
        document.getElementById("enrollForm").reset();
        document.getElementById("enrollError").classList.add("d-none");
        document.getElementById("enrollEventId").value = eventId;
        document.getElementById("modalEventTitle").textContent = "Enroll: " + ev.title;
        document.getElementById("modalEventMeta").textContent = ev.college_name + " \u2022 " + ev.event_date;
        document.getElementById("enrollName").value = user.name;
        document.getElementById("enrollDept").value = (user.department || "N/A") + " (Year " + (user.year || "-") + ")";
        document.getElementById("enrollCollege").value = user.college_name || "";
        bootstrap.Modal.getOrCreateInstance(document.getElementById("enrollModal")).show();
    }
    function enrollError(msg) {
        var el = document.getElementById("enrollError");
        el.textContent = msg; el.classList.remove("d-none");
    }
    function doEnroll(form) {
        var user = S.currentUser(), f = formData(form);
        if (!user || user.role !== "student") { return enrollError("Only logged-in students can enroll."); }
        var ev = S.getEvent(f.event_id);
        if (!ev) { return enrollError("This event no longer exists."); }
        if (ev.status !== "Published" || endDate(ev) < S.today()) { return enrollError("This event is not open for enrollment."); }
        if (!f.student_college || f.student_college.length < 2) { return enrollError("Please enter your college / institute name."); }
        if (!/^[A-Za-z0-9][A-Za-z0-9\-\/ ]{2,29}$/.test(f.roll_number || "")) { return enrollError("Enter a valid roll / registration number (3-30 letters, digits, - or /)."); }
        var digits = (f.phone || "").replace(/\D/g, "");
        if (!/^\+?[0-9\s\-]{7,20}$/.test(f.phone || "") || digits.length < 7 || digits.length > 15) { return enrollError("Enter a valid phone number (7-15 digits)."); }
        var regs = S.registrations();
        if (regs.some(function (r) { return r.event_id === ev.event_id && r.user_id === user.user_id; })) { return enrollError("You are already enrolled in this event."); }
        if (regs.some(function (r) { return r.event_id === ev.event_id && String(r.roll_number).toLowerCase() === f.roll_number.toLowerCase(); })) {
            return enrollError("This roll number is already registered for this event.");
        }
        if (hasCapacity(ev) && S.regCount(ev.event_id) >= ev.capacity) { return enrollError("Sorry, this event is full."); }
        var saved = S.addRegistration({
            event_id: ev.event_id, user_id: user.user_id, student_college: f.student_college, roll_number: f.roll_number,
            phone: f.phone, team_name: f.team_name || "", notes: f.notes || ""
        });
        bootstrap.Modal.getOrCreateInstance(document.getElementById("enrollModal")).hide();
        if (!saved) { return storageWarning(); }
        flash("success", "You are enrolled in \"" + ev.title + "\". See it under My Profile.");
        route();
    }

    /* ======================= PROFILE ======================= */
    function pageProfile(user) {
        var isOrg = user.role !== "student";
        var events = S.events(), regs = S.registrations();
        var created = events.filter(function (e) { return e.created_by === user.user_id; }).map(withCount);
        var enrollments = regs.filter(function (r) { return r.user_id === user.user_id; }).map(function (r) {
            var ev = events.filter(function (e) { return e.event_id === r.event_id; })[0] || {};
            return { reg: r, ev: ev };
        });
        var interests = user.interests || [];
        var stats = isOrg
            ? '<div class="border rounded px-3 py-2 bg-light text-center"><div class="fw-bold fs-5 mb-0">' + created.length + '</div><small class="text-muted">Published Events</small></div>' +
              '<a href="#/create-event" class="btn btn-primary align-self-center">+ Post Event</a>'
            : '<div class="border rounded px-3 py-2 bg-light text-center"><div class="fw-bold fs-5 mb-0">' + enrollments.length + '</div><small class="text-muted">Enrolled Events</small></div>' +
              '<div class="border rounded px-3 py-2 bg-light text-center"><div class="fw-bold fs-5 mb-0">' + interests.length + '</div><small class="text-muted">Interests</small></div>';

        var studentFields = isOrg ? "" :
            '<div class="row g-3 mb-3"><div class="col-md-8"><label class="form-label small fw-semibold" for="pDept">Department</label>' +
            '<input type="text" id="pDept" name="department" class="form-control" maxlength="80" value="' + esc(user.department) + '" placeholder="e.g., AI &amp; Data Science"></div>' +
            '<div class="col-md-4"><label class="form-label small fw-semibold" for="pYear">Year</label><select id="pYear" name="year" class="form-select"><option value="">Select</option>' +
            [1, 2, 3, 4].map(function (y) { return '<option value="' + y + '"' + (user.year === y ? " selected" : "") + ">" + y + ["st", "nd", "rd", "th"][y - 1] + " Year</option>"; }).join("") + "</select></div></div>" +
            '<div class="mb-3"><label class="form-label small fw-semibold d-block">Interests <span class="text-muted fw-normal">(Updates AI Recommendations)</span></label><div class="d-flex flex-wrap gap-2 mt-1">' +
            S.INTEREST_OPTIONS.map(function (it, i) {
                return '<label class="interest-chip" for="prof_int_' + i + '"><input class="form-check-input m-0" type="checkbox" name="interests" value="' + esc(it) + '" id="prof_int_' + i + '"' + (interests.indexOf(it) !== -1 ? " checked" : "") + "><span>" + esc(it) + "</span></label>";
            }).join("") + "</div></div>";

        var right;
        if (isOrg) {
            right = created.length ? '<div class="list-group list-group-flush">' + created.map(function (ev) {
                var img = safeImg(ev.image_path), url = safeUrl(ev.website_url);
                return '<div class="list-group-item px-0 py-3 d-flex align-items-center justify-content-between gap-3 flex-wrap"><div class="d-flex align-items-center gap-3">' +
                    (img ? '<img src="' + esc(img) + '" alt="' + esc(ev.title) + '" class="rounded thumb-56">' : "") +
                    '<div><div class="fw-bold">' + esc(ev.title) + ' <span class="badge bg-dark ms-1">' + esc(ev.category) + '</span> ' + statusBadge(ev.status) + "</div>" +
                    '<small class="text-muted">' + dateRange(ev) + " &bull; " + esc(ev.venue) + " &bull; " + ev.reg_count + " / " + (hasCapacity(ev) ? esc(ev.capacity) : "&infin;") + " enrolled</small></div></div>" +
                    '<div class="d-flex align-items-center gap-2 flex-shrink-0">' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline-secondary">Website</a>' : "") +
                    '<a href="#/edit-event/' + esc(ev.event_id) + '" class="btn btn-sm btn-outline-primary">Edit</a></div></div>';
            }).join("") + "</div>" : emptyState("&#128221;", "You haven't posted any events yet.", '<a href="#/create-event" class="btn btn-sm btn-primary">+ Post Your First Event</a>');
        } else {
            right = enrollments.length ? '<div class="table-responsive"><table class="table table-hover align-middle mb-0"><thead class="table-light"><tr><th>Event</th><th>Roll No</th><th>Team</th><th>Date</th><th></th></tr></thead><tbody>' +
                enrollments.map(function (x) {
                    var ev = x.ev, r = x.reg;
                    return "<tr><td><div class=\"fw-semibold\">" + esc(ev.title || "(Event removed)") + "</div><small class=\"text-muted\">" + esc(ev.college_name || "") + " &bull; " + esc(ev.venue || "") + "</small>" +
                        (ev.status && ev.status !== "Published" ? " " + statusBadge(ev.status) : "") + "</td>" +
                        '<td><span class="badge bg-secondary">' + esc(r.roll_number) + "</span></td><td><small>" + esc(r.team_name || "Solo") + "</small></td>" +
                        '<td><small class="text-nowrap">' + (ev.event_date ? dateRange(ev) : "-") + "</small></td>" +
                        '<td class="text-end"><button type="button" class="btn btn-sm btn-outline-danger" data-action="cancel-enrollment" data-id="' + esc(r.reg_id) + '">Cancel</button></td></tr>';
                }).join("") + "</tbody></table></div>"
                : emptyState("&#127915;", "You haven't enrolled in any events yet.", '<a href="#/dashboard" class="btn btn-sm btn-outline-primary">Explore Events</a>');
        }

        appEl.innerHTML =
            '<div class="card no-hover p-4 mb-4"><div class="d-flex justify-content-between align-items-center flex-wrap gap-3"><div class="d-flex align-items-center gap-3">' +
            '<div class="profile-avatar">' + esc((user.name || "U").charAt(0).toUpperCase()) + "</div><div>" +
            '<div class="d-flex align-items-center gap-2 flex-wrap"><h4 class="fw-bold mb-0">' + esc(user.name) + '</h4><span class="badge bg-dark">' + roleLabel(user.role) + "</span></div>" +
            '<div class="text-muted small mt-1">' + esc(user.email) + (user.college_name ? " &bull; " + esc(user.college_name) : "") + "</div>" +
            (!isOrg && (user.department || user.year) ? '<div class="text-secondary small mt-1">' + esc(user.department || "Department N/A") + (user.year ? " &bull; Year " + user.year : "") + "</div>" : "") +
            '</div></div><div class="d-flex gap-2 flex-wrap">' + stats + "</div></div></div>" +
            '<div class="row g-4 align-items-start"><div class="col-lg-5"><div class="card no-hover p-4"><h5 class="fw-bold mb-3">Edit Profile Details</h5>' +
            '<form data-form="profile" novalidate>' +
            '<div class="mb-3"><label class="form-label small fw-semibold" for="pName">' + (user.role === "college" ? "Coordinator / Contact Name" : "Full Name") + '</label><input type="text" id="pName" name="name" class="form-control" maxlength="80" value="' + esc(user.name) + '" required></div>' +
            '<div class="mb-3"><label class="form-label small fw-semibold">Email (Read-Only)</label><input type="email" class="form-control bg-light" value="' + esc(user.email) + '" readonly></div>' +
            '<div class="mb-3"><label class="form-label small fw-semibold" for="pCollege">' + (user.role === "college" ? "Institution / Organization Name" : "College / Institute Name") + '</label><input type="text" id="pCollege" name="college_name" class="form-control" maxlength="150" value="' + esc(user.college_name) + '" required></div>' +
            studentFields + '<button type="submit" class="btn btn-primary w-100 mt-2">Save Profile Changes</button></form></div></div>' +
            '<div class="col-lg-7"><div class="card no-hover p-4"><div class="d-flex justify-content-between align-items-center mb-3"><h5 class="fw-bold mb-0">' +
            (isOrg ? "My Published Events" : "My Event Enrollments") + "</h5>" + (isOrg ? "" : '<a href="#/dashboard" class="btn btn-sm btn-outline-primary">Browse Events</a>') + "</div>" + right + "</div></div></div>";
    }

    function doProfile(form) {
        var user = S.currentUser(), f = formData(form);
        if (!user) { return; }
        if (!f.name || f.name.length < 2) { return flashNow("danger", "Name must be at least 2 characters."); }
        if (!f.college_name || f.college_name.length < 2) { return flashNow("danger", "Please enter your college / institution name."); }
        var patch = { name: f.name, college_name: f.college_name };
        if (user.role === "student") {
            patch.department = f.department || "";
            patch.year = f.year ? Number(f.year) : null;
            patch.interests = f.interests || [];
        }
        S.updateUser(user.user_id, patch);
        flash("success", "Profile updated successfully.");
        route();
    }

    /* ======================= INSTITUTION DASHBOARD ======================= */
    function registrationRows(regs, withEvent) {
        var users = S.users(), events = S.events();
        return regs.map(function (r) {
            var u = users.filter(function (x) { return x.user_id === r.user_id; })[0] || {};
            var e = events.filter(function (x) { return x.event_id === r.event_id; })[0] || {};
            return { reg: r, student: u, event: e };
        });
    }

    function pageInstitute(user, selectedId) {
        var events = S.events().filter(function (e) { return e.created_by === user.user_id; }).map(withCount);
        var ids = events.map(function (e) { return e.event_id; });
        if (selectedId && ids.indexOf(selectedId) === -1) { selectedId = ""; }
        var counts = { Draft: 0, Published: 0, Completed: 0, Cancelled: 0 };
        events.forEach(function (e) { counts[e.status] = (counts[e.status] || 0) + 1; });
        var total = events.reduce(function (n, e) { return n + e.reg_count; }, 0);
        var allRegs = S.registrations().filter(function (r) { return ids.indexOf(r.event_id) !== -1; });
        var shownRegs = registrationRows(allRegs.filter(function (r) { return !selectedId || r.event_id === selectedId; }));
        shownRegs.sort(function (a, b) { return a.reg.registered_at < b.reg.registered_at ? 1 : -1; });

        var rows = events.map(function (ev) {
            var img = safeImg(ev.image_path), url = safeUrl(ev.website_url);
            var pct = hasCapacity(ev) ? Math.min(100, Math.round(ev.reg_count / ev.capacity * 100)) : 0;
            return "<tr><td><div class=\"d-flex align-items-center gap-3\">" +
                (img ? '<img src="' + esc(img) + '" alt="' + esc(ev.title) + '" class="rounded flex-shrink-0 thumb-56">' : '<div class="rounded bg-light border d-flex align-items-center justify-content-center text-muted small flex-shrink-0 thumb-56">No Img</div>') +
                '<div><div class="fw-bold">' + esc(ev.title) + '</div><div class="d-flex align-items-center gap-2 flex-wrap mt-1"><span class="badge bg-dark">' + esc(ev.category) + "</span>" +
                (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" class="small text-decoration-none">Website &#8599;</a>' : "") + "</div></div></div></td>" +
                '<td><div class="small fw-semibold">' + dateRange(ev) + "</div><small class=\"text-muted\">" + esc(ev.venue) + "</small></td>" +
                '<td><div class="fw-semibold">' + ev.reg_count + " / " + (hasCapacity(ev) ? esc(ev.capacity) : "Unlimited") + (isFull(ev) ? ' <span class="badge bg-danger ms-1">Full</span>' : "") + "</div>" +
                (hasCapacity(ev) ? '<div class="progress mt-1" style="height:6px;max-width:140px;"><div class="progress-bar ' + (pct >= 100 ? "bg-danger" : "bg-primary") + '" style="width:' + pct + '%"></div></div>' : "") + "</td>" +
                "<td>" + statusSelect(ev) + "</td>" +
                '<td class="text-end"><div class="d-inline-flex gap-1 flex-wrap justify-content-end">' +
                '<a href="#/institute/' + esc(ev.event_id) + '" class="btn btn-sm btn-outline-secondary">Registrations (' + ev.reg_count + ")</a>" +
                '<a href="#/edit-event/' + esc(ev.event_id) + '" class="btn btn-sm btn-outline-primary">Edit</a>' +
                '<button type="button" class="btn btn-sm btn-outline-danger" data-action="delete-event" data-id="' + esc(ev.event_id) + '">Delete</button></div></td></tr>';
        }).join("") || '<tr><td colspan="5">' + emptyState("&#128221;", "You haven't created any events yet.", '<a href="#/create-event" class="btn btn-sm btn-primary">Create your first event</a>') + "</td></tr>";

        var regRows = shownRegs.map(function (x) {
            var r = x.reg, u = x.student, e = x.event;
            return "<tr><td><div class=\"fw-semibold\">" + esc(e.title) + "</div><small class=\"text-muted\">" + esc(e.event_date) + "</small></td>" +
                '<td><div class="fw-semibold">' + esc(u.name || "Unknown") + "</div><small class=\"text-muted\">" + esc(u.email || "") + "</small></td>" +
                "<td><div>" + esc(r.student_college) + "</div><small class=\"text-muted\">" + esc(u.department || "N/A") + (u.year ? " &bull; Year " + u.year : "") + "</small></td>" +
                '<td><span class="badge bg-secondary">' + esc(r.roll_number) + "</span></td><td>" + esc(r.phone) + "</td><td>" + esc(r.team_name || "Solo") + "</td>" +
                '<td><small class="text-muted">' + esc(r.notes || "-") + '</small></td><td><small class="text-nowrap">' + esc(r.registered_at) + "</small></td></tr>";
        }).join("") || '<tr><td colspan="8" class="text-center py-4 text-muted">No student registrations found for the selected filter.</td></tr>';

        appEl.innerHTML =
            '<div class="d-flex justify-content-between align-items-center flex-wrap gap-3 mb-4"><div><h3 class="fw-bold mb-1">Institution Dashboard</h3>' +
            '<p class="text-muted small mb-0">' + esc(user.college_name || user.name) + " &bull; Manage your own events, capacity, status, and student registrations</p></div>" +
            '<div class="d-flex gap-2 flex-wrap"><a href="#/profile" class="btn btn-outline-dark">Update Institution Profile</a><a href="#/create-event" class="btn btn-primary">+ Create Event</a></div></div>' +
            '<div class="row g-3 mb-4">' +
            kpi("Total My Events", events.length, "") + kpi("Published Events", counts.Published, "text-success") + kpi("Total Registrations", total, "text-primary") +
            '<div class="col-md-3 col-sm-6"><div class="card no-hover p-3"><small class="text-muted">Draft / Completed / Cancelled</small><div class="fw-bold mt-1"><span class="badge bg-secondary">' + counts.Draft +
            ' Draft</span> <span class="badge bg-info text-dark">' + counts.Completed + ' Done</span> <span class="badge bg-danger">' + counts.Cancelled + " Cancelled</span></div></div></div></div>" +
            '<div class="card no-hover p-4 mb-4"><div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3"><h5 class="fw-bold mb-0">My Institution Events</h5><small class="text-muted">Showing only events created by your account</small></div>' +
            '<div class="table-responsive"><table class="table table-hover align-middle mb-0"><thead class="table-light"><tr><th>Event</th><th>Dates &amp; Venue</th><th>Registrations / Capacity</th><th>Status</th><th class="text-end">Actions</th></tr></thead><tbody>' + rows + "</tbody></table></div></div>" +
            '<div class="card no-hover p-4" id="registrationsSection"><div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3"><div><h5 class="fw-bold mb-0">Student Registration Details</h5>' +
            '<small class="text-muted">View enrolled students and their submission details for your events</small></div>' +
            '<div class="d-flex align-items-center gap-2"><select id="regFilter" class="form-select form-select-sm" aria-label="Filter registrations by event"><option value="">All My Events (' + total + ")</option>" +
            events.map(function (ev) { return '<option value="' + esc(ev.event_id) + '"' + (selectedId === ev.event_id ? " selected" : "") + ">" + esc(ev.title) + " (" + ev.reg_count + ")</option>"; }).join("") + "</select>" +
            (selectedId ? '<a href="#/institute" class="btn btn-sm btn-outline-secondary">Reset</a>' : "") + "</div></div>" +
            '<div class="table-responsive"><table class="table table-sm table-hover align-middle mb-0"><thead class="table-light"><tr><th>Event</th><th>Student</th><th>College &amp; Dept</th><th>Roll No</th><th>Phone</th><th>Team</th><th>Notes</th><th>Registered At</th></tr></thead><tbody>' + regRows + "</tbody></table></div></div>";

        if (selectedId) { var sec = document.getElementById("registrationsSection"); if (sec) { sec.scrollIntoView(); } }
    }
    function kpi(label, value, cls) {
        return '<div class="col-md-3 col-sm-6"><div class="card no-hover p-3"><small class="text-muted">' + label + '</small><h3 class="fw-bold mb-0 ' + cls + '">' + value + "</h3></div></div>";
    }
    function statusSelect(ev) {
        return '<select class="form-select form-select-sm" style="min-width:125px;" data-action="change-status" data-id="' + esc(ev.event_id) + '" aria-label="Event status">' +
            S.EVENT_STATUSES.map(function (st) { return '<option value="' + st + '"' + (ev.status === st ? " selected" : "") + ">" + st + "</option>"; }).join("") + "</select>";
    }

    /* ======================= CREATE / EDIT EVENT ======================= */
    function pageEventForm(user, eventId) {
        var ev = null, edit = !!eventId;
        if (edit) {
            ev = S.getEvent(eventId);
            if (!ev) { flash("danger", "That event could not be found."); return go(homeFor(user)); }
            if (user.role !== "admin" && ev.created_by !== user.user_id) { flash("danger", "You can only edit events created by your own account."); return go(homeFor(user)); }
        }
        var d = ev || { college_name: user.role === "college" ? (user.college_name || "") : "", title: "", category: "Hackathon", status: "Published", capacity: "", tags: "", description: "", event_date: "", event_end_date: "", venue: "", website_url: "", image_path: "" };
        var img = safeImg(d.image_path);
        appEl.innerHTML =
            '<div class="row justify-content-center"><div class="col-lg-8"><div class="card no-hover p-4">' +
            '<div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2"><h4 class="fw-bold mb-0">' + (edit ? "Edit Event" : "Publish New Event (College / Institute Portal)") + "</h4>" +
            '<a href="' + (user.role === "college" ? "#/institute" : "#/admin") + '" class="btn btn-sm btn-outline-secondary">Back to Dashboard</a></div>' +
            '<form data-form="event" data-edit-id="' + esc(eventId || "") + '" novalidate>' +
            '<div class="mb-3"><label class="form-label fw-semibold" for="evCollege">Organizing College / Institute Name</label><input type="text" id="evCollege" name="college_name" class="form-control" maxlength="150" value="' + esc(d.college_name) + '" required></div>' +
            '<div class="mb-3"><label class="form-label fw-semibold" for="evTitle">Event Title</label><input type="text" id="evTitle" name="title" class="form-control" maxlength="150" value="' + esc(d.title) + '" required></div>' +
            '<div class="row g-3 mb-3"><div class="col-md-4"><label class="form-label fw-semibold" for="evCat">Category</label><select id="evCat" name="category" class="form-select" required>' +
            S.CATEGORIES.map(function (c) { return '<option value="' + c + '"' + (d.category === c ? " selected" : "") + ">" + c + "</option>"; }).join("") + "</select></div>" +
            '<div class="col-md-4"><label class="form-label fw-semibold" for="evStatus">Event Status</label><select id="evStatus" name="status" class="form-select" required>' +
            S.EVENT_STATUSES.map(function (c) { return '<option value="' + c + '"' + (d.status === c ? " selected" : "") + ">" + c + "</option>"; }).join("") + "</select></div>" +
            '<div class="col-md-4"><label class="form-label fw-semibold" for="evCap">Max Capacity <span class="text-muted fw-normal">(Optional)</span></label><input type="number" id="evCap" name="capacity" min="1" max="100000" step="1" class="form-control" placeholder="Unlimited" value="' + esc(d.capacity === null ? "" : d.capacity) + '"></div></div>' +
            '<div class="mb-3"><label class="form-label fw-semibold" for="evImage">Event Poster / Banner Image <span class="text-muted fw-normal">(Optional: PNG, JPG, JPEG, WEBP)</span></label>' +
            '<input type="file" id="evImage" name="event_image" class="form-control" accept=".png,.jpg,.jpeg,.webp">' +
            (img ? '<div class="d-flex align-items-center gap-3 mt-2 p-2 bg-light rounded border"><img src="' + esc(img) + '" alt="Current poster" class="rounded thumb-56"><div class="small"><div class="fw-semibold">Current poster uploaded</div>' +
                '<div class="form-check mt-1"><input class="form-check-input" type="checkbox" name="remove_image" value="1" id="removeImageCheck"><label class="form-check-label text-danger" for="removeImageCheck">Remove current poster</label></div></div></div>' : "") + "</div>" +
            '<div class="mb-3"><label class="form-label fw-semibold" for="evTags">Keywords / Tags (comma-separated for AI matching)</label><input type="text" id="evTags" name="tags" class="form-control" maxlength="250" placeholder="e.g., AI/ML, Python, Hackathon" value="' + esc(d.tags) + '" required></div>' +
            '<div class="mb-3"><label class="form-label fw-semibold" for="evDesc">Description</label><textarea id="evDesc" name="description" rows="3" maxlength="1000" class="form-control" required>' + esc(d.description) + "</textarea></div>" +
            '<div class="row g-3 mb-3"><div class="col-md-4"><label class="form-label fw-semibold" for="eventStartDate">Event Start Date</label><input type="date" name="event_date" id="eventStartDate" class="form-control" value="' + esc(d.event_date) + '" required></div>' +
            '<div class="col-md-4"><label class="form-label fw-semibold" for="eventEndDate">Event End Date <span class="text-muted fw-normal">(Optional)</span></label><input type="date" name="event_end_date" id="eventEndDate" class="form-control" value="' + esc(d.event_end_date) + '"></div>' +
            '<div class="col-md-4"><label class="form-label fw-semibold" for="evVenue">Venue</label><input type="text" id="evVenue" name="venue" class="form-control" maxlength="150" placeholder="e.g., Main Auditorium" value="' + esc(d.venue) + '" required></div></div>' +
            '<div class="mb-3"><label class="form-label fw-semibold" for="evUrl">Event Website Link <span class="text-muted fw-normal">(Optional)</span></label><input type="url" id="evUrl" name="website_url" class="form-control" maxlength="500" placeholder="https://example.com/event" value="' + esc(d.website_url) + '"></div>' +
            '<button type="submit" class="btn btn-primary w-100">' + (edit ? "Save Event Changes" : "Save / Publish Event") + "</button></form></div></div></div>";

        var start = document.getElementById("eventStartDate"), end = document.getElementById("eventEndDate");
        function syncEnd() {
            if (start.value) { end.min = start.value; if (end.value && end.value < start.value) { end.value = start.value; } } else { end.removeAttribute("min"); }
        }
        start.addEventListener("change", syncEnd); syncEnd();
    }

    function doEvent(form) {
        var user = S.currentUser();
        if (!user || user.role === "student") { return; }
        var f = formData(form), editId = form.getAttribute("data-edit-id"), existing = editId ? S.getEvent(editId) : null;
        if (editId && !existing) { flash("danger", "That event no longer exists."); return go(homeFor(user)); }
        if (existing && user.role !== "admin" && existing.created_by !== user.user_id) { flash("danger", "You cannot edit this event."); return go(homeFor(user)); }

        if (!f.college_name) { return flashNow("danger", "Organizing college / institute name is required."); }
        if (!f.title || f.title.length < 3) { return flashNow("danger", "Event title must be at least 3 characters."); }
        if (S.CATEGORIES.indexOf(f.category) === -1) { return flashNow("danger", "Please choose a valid category."); }
        if (S.EVENT_STATUSES.indexOf(f.status) === -1) { return flashNow("danger", "Please choose a valid status."); }
        var capacity = null;
        if (f.capacity !== "" && f.capacity !== undefined) {
            capacity = Number(f.capacity);
            if (!/^\d+$/.test(f.capacity) || capacity < 1) { return flashNow("danger", "Capacity must be a whole number of 1 or more, or left blank for unlimited."); }
            if (existing && capacity < S.regCount(existing.event_id)) { return flashNow("danger", "Capacity cannot be lower than the " + S.regCount(existing.event_id) + " students already registered."); }
        }
        if (!f.tags || !f.tags.replace(/,/g, "").trim()) { return flashNow("danger", "Please add at least one keyword / tag for AI matching."); }
        if (!f.description || f.description.length < 10) { return flashNow("danger", "Description must be at least 10 characters."); }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(f.event_date || "")) { return flashNow("danger", "Please choose a valid event start date."); }
        if (f.event_end_date && !/^\d{4}-\d{2}-\d{2}$/.test(f.event_end_date)) { return flashNow("danger", "End date is not valid."); }
        if (f.event_end_date && f.event_end_date < f.event_date) { return flashNow("danger", "End date cannot be before the start date."); }
        if (!f.venue) { return flashNow("danger", "Venue is required."); }
        if (f.website_url && !safeUrl(f.website_url)) { return flashNow("danger", "Website link must start with http:// or https://."); }

        var file = form.querySelector("input[type=file]").files[0];
        var tags = f.tags.split(",").map(function (t) { return t.trim(); }).filter(Boolean).join(", ");
        var submitBtn = form.querySelector("button[type=submit]");
        submitBtn.disabled = true;

        var imagePromise = file ? readPoster(file) : Promise.resolve(f.remove_image ? "" : (existing ? existing.image_path : ""));
        imagePromise.then(function (image) {
            var ev = {
                event_id: existing ? existing.event_id : S.newEventId(),
                title: f.title, category: f.category, status: f.status, capacity: capacity, image_path: image, tags: tags,
                description: f.description, event_date: f.event_date, event_end_date: f.event_end_date || "", venue: f.venue,
                website_url: safeUrl(f.website_url), college_name: f.college_name,
                created_by: existing ? existing.created_by : user.user_id, created_at: existing ? existing.created_at : S.nowStamp()
            };
            if (!S.saveEvent(ev)) { submitBtn.disabled = false; return storageWarning(); }
            flash("success", existing ? "Event updated successfully." : "Event published successfully.");
            go(homeFor(user));
        }).catch(function (err) {
            submitBtn.disabled = false;
            flashNow("danger", err.message || "Could not process the poster image.");
        });
    }

    /* ======================= ADMIN PANEL ======================= */
    function pageAdmin(user) {
        var users = S.users(), events = S.events().map(withCount), regs = S.registrations();
        var students = users.filter(function (u) { return u.role === "student"; }).length;
        var insts = users.filter(function (u) { return u.role === "college"; }).length;
        var published = events.filter(function (e) { return e.status === "Published"; }).length;

        var evRows = events.map(function (ev) {
            var img = safeImg(ev.image_path);
            return "<tr><td class=\"fw-semibold\">" + esc(ev.title) + "</td><td>" + esc(ev.college_name) + '</td><td><span class="badge bg-dark">' + esc(ev.category) + "</span></td>" +
                "<td>" + statusSelect(ev) + "</td><td>" + ev.reg_count + " / " + (hasCapacity(ev) ? esc(ev.capacity) : "&infin;") + "</td><td>" + dateRange(ev) + "</td>" +
                "<td>" + (img ? '<a href="' + esc(img) + '" target="_blank" rel="noopener" class="badge bg-success text-decoration-none">Uploaded</a>' : '<span class="text-muted small">None</span>') + "</td>" +
                '<td><div class="d-inline-flex gap-1"><a href="#/edit-event/' + esc(ev.event_id) + '" class="btn btn-sm btn-outline-primary">Edit</a>' +
                '<button type="button" class="btn btn-sm btn-outline-danger" data-action="delete-event" data-id="' + esc(ev.event_id) + '">Delete</button></div></td></tr>';
        }).join("") || '<tr><td colspan="8" class="text-center text-muted">No events found.</td></tr>';

        var userRows = users.map(function (u) {
            return '<tr><td class="fw-semibold">' + esc(u.name) + "</td><td>" + esc(u.email) + '</td><td><span class="badge bg-secondary">' + (u.role === "college" ? "INSTITUTION" : u.role.toUpperCase()) + "</span></td>" +
                "<td>" + esc(u.college_name || "-") + "</td><td>" + (u.user_id !== user.user_id
                    ? '<button type="button" class="btn btn-sm btn-outline-danger" data-action="delete-user" data-id="' + esc(u.user_id) + '">Remove</button>'
                    : '<span class="text-muted small">Current Admin</span>') + "</td></tr>";
        }).join("") || '<tr><td colspan="5" class="text-center text-muted">No users found.</td></tr>';

        var regRows = registrationRows(regs).map(function (x) {
            var r = x.reg;
            return '<tr><td class="fw-semibold">' + esc(x.event.title || "(removed)") + "</td><td>" + esc(x.student.name || "Unknown") + "</td><td>" + esc(r.roll_number) + "</td><td>" + esc(r.student_college) +
                "</td><td>" + esc(r.phone) + "</td><td>" + esc(r.team_name || "Solo") + '</td><td><button type="button" class="btn btn-sm btn-outline-danger" data-action="delete-registration" data-id="' + esc(r.reg_id) + '">Remove</button></td></tr>';
        }).join("") || '<tr><td colspan="7" class="text-center text-muted">No student enrollments yet.</td></tr>';

        function search(id, label) {
            return '<input type="search" class="form-control form-control-sm" style="max-width:260px;" placeholder="' + label + '" data-filter="' + id + '" aria-label="' + label + '">';
        }
        appEl.innerHTML =
            '<div class="d-flex justify-content-between align-items-center mb-4 flex-wrap gap-2"><h3 class="fw-bold mb-0">System Admin Management Panel</h3></div>' +
            '<div class="row g-3 mb-4">' + stat("Total Registered Users &amp; Colleges", users.length) + stat("Students", students) + stat("Institutions", insts) +
            stat("Active Campus Events", events.length) + stat("Published Events", published) + stat("Total Student Enrollments", regs.length) + "</div>" +
            '<div class="card p-4 mb-4 no-hover"><div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3"><h5 class="fw-bold mb-0">Manage All Events</h5>' + search("evTable", "Search events") + "</div>" +
            '<div class="table-responsive"><table class="table table-hover align-middle" id="evTable"><thead><tr><th>Title</th><th>College / Institute</th><th>Category</th><th>Status</th><th>Registrations</th><th>Date</th><th>Poster</th><th>Action</th></tr></thead><tbody>' + evRows + "</tbody></table></div></div>" +
            '<div class="card p-4 mb-4 no-hover"><div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3"><h5 class="fw-bold mb-0">Manage Students, Colleges &amp; Admins</h5>' + search("userTable", "Search users") + "</div>" +
            '<div class="table-responsive"><table class="table table-hover align-middle" id="userTable"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>College / Institute</th><th>Action</th></tr></thead><tbody>' + userRows + "</tbody></table></div></div>" +
            '<div class="card p-4 no-hover"><div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3"><h5 class="fw-bold mb-0">All Student Event Enrollments</h5>' + search("regTable", "Search enrollments") + "</div>" +
            '<div class="table-responsive"><table class="table table-sm table-hover align-middle" id="regTable"><thead><tr><th>Event</th><th>Student Name</th><th>Roll No</th><th>Student College</th><th>Phone</th><th>Team</th><th>Action</th></tr></thead><tbody>' + regRows + "</tbody></table></div></div>";
    }
    function stat(label, value) {
        return '<div class="col-lg-2 col-md-4 col-6"><div class="card no-hover p-3 h-100"><small class="text-muted">' + label + '</small><h3 class="fw-bold mb-0">' + value + "</h3></div></div>";
    }

    /* ======================= actions ======================= */
    function changeStatus(id, status) {
        var user = S.currentUser(), ev = S.getEvent(id);
        if (!user || !ev || S.EVENT_STATUSES.indexOf(status) === -1) { return; }
        if (user.role !== "admin" && ev.created_by !== user.user_id) { return flashNow("danger", "You cannot change this event."); }
        ev.status = status; S.saveEvent(ev);
        flash("success", "Status of \"" + ev.title + "\" changed to " + status + ".");
        route();
    }
    function deleteEvent(id) {
        var user = S.currentUser(), ev = S.getEvent(id);
        if (!user || !ev) { return; }
        if (user.role !== "admin" && ev.created_by !== user.user_id) { return flashNow("danger", "You cannot delete this event."); }
        confirmDialog("Delete \"" + ev.title + "\" and all " + S.regCount(id) + " of its registrations? This cannot be undone.", "Delete", "Delete event").then(function (ok) {
            if (!ok) { return; }
            S.deleteEvent(id); flash("success", "Event deleted."); route();
        });
    }
    function deleteUser(id) {
        var admin = S.currentUser(), target = S.getUser(id);
        if (!admin || admin.role !== "admin" || !target) { return; }
        if (target.user_id === admin.user_id) { return flashNow("warning", "You cannot remove your own account."); }
        var extra = target.role === "college" ? " All events created by this institution and their registrations will also be removed." : (target.role === "student" ? " Their event enrollments will also be removed." : "");
        confirmDialog("Remove " + target.name + " (" + target.email + ")?" + extra, "Remove", "Remove account").then(function (ok) {
            if (!ok) { return; }
            S.deleteUser(id); flash("success", "Account removed."); route();
        });
    }
    function deleteRegistration(id, byStudent) {
        confirmDialog(byStudent ? "Cancel your enrollment in this event?" : "Remove this student's enrollment?", byStudent ? "Cancel enrollment" : "Remove", "Confirm").then(function (ok) {
            if (!ok) { return; }
            S.deleteRegistration(id); flash("success", byStudent ? "Enrollment cancelled." : "Enrollment removed."); route();
        });
    }

    /* ======================= router ======================= */
    function cleanupOverlays() {
        var open = [].slice.call(document.querySelectorAll(".modal.show"));
        if (!open.length) { return; }
        open.forEach(function (m) {
            var inst = bootstrap.Modal.getInstance(m);
            if (inst) { inst.hide(); }
        });
        setTimeout(function () {
            open.forEach(function (m) {
                if (!m.classList.contains("show")) { return; }
                var inst = bootstrap.Modal.getInstance(m);
                if (inst) { inst.dispose(); }
                m.classList.remove("show"); m.style.display = "none";
                m.setAttribute("aria-hidden", "true"); m.removeAttribute("aria-modal");
            });
            if (!document.querySelector(".modal.show")) {
                document.querySelectorAll(".modal-backdrop").forEach(function (b) { b.remove(); });
                document.body.classList.remove("modal-open");
                document.body.style.removeProperty("overflow");
                document.body.style.removeProperty("padding-right");
            }
        }, 600);
    }
    function guard(user, roles) {
        if (!user) { flash("warning", "Please sign in to continue."); go("#/login/student"); return false; }
        if (roles.indexOf(user.role) === -1) { go(homeFor(user)); return false; }
        return true;
    }

    function route() {
        var parts = (location.hash.replace(/^#\/?/, "") || "").split("?")[0].split("/").map(decodeURIComponent);
        var name = parts[0] || "", arg = parts[1] || "";
        var user = S.currentUser();
        redirected = false;
        cleanupOverlays();
        renderNav(user);
        window.scrollTo(0, 0);

        switch (name) {
            case "":
                return go(homeFor(user));
            case "login":
                if (user) { return go(homeFor(user)); }
                pageLogin(arg); break;
            case "register":
                if (user) { return go(homeFor(user)); }
                pageRegister(arg === "institution" ? "institution" : "student"); break;
            case "dashboard":
                if (user && user.role === "college") { return go("#/institute"); }
                if (!guard(user, ["student", "admin"])) { return; }
                pageDashboard(user); break;
            case "profile":
                if (!guard(user, ["student", "college", "admin"])) { return; }
                pageProfile(user); break;
            case "institute":
                if (!guard(user, ["college"])) { return; }
                pageInstitute(user, arg); break;
            case "create-event":
                if (!guard(user, ["college", "admin"])) { return; }
                pageEventForm(user, null); break;
            case "edit-event":
                if (!guard(user, ["college", "admin"])) { return; }
                pageEventForm(user, arg); break;
            case "admin":
                if (!guard(user, ["admin"])) { return; }
                pageAdmin(user); break;
            default:
                appEl.innerHTML = '<div class="card no-hover p-4">' + emptyState("&#129517;", "We couldn't find that page.", '<a class="btn btn-primary btn-sm" href="' + homeFor(user) + '">Go to ' + (user ? "my dashboard" : "sign in") + "</a>") + "</div>";
        }
        if (!redirected) { showFlashes(); }
    }

    /* ======================= global events ======================= */
    document.addEventListener("click", function (e) {
        var t = e.target.closest("[data-action]");
        if (!t || t.tagName === "SELECT") { return; }
        var a = t.getAttribute("data-action"), id = t.getAttribute("data-id");
        switch (a) {
            case "logout": S.clearSession(); flash("info", "You have been logged out."); go("#/login/student"); break;
            case "enroll": openEnroll(id); break;
            case "toggle-reco":
                dashState.showRecoOnly = !dashState.showRecoOnly;
                applyDashboardView();
                break;
            case "back-to-all":
                dashState.showRecoOnly = false;
                applyDashboardView();
                break;
            case "set-category":
                dashState.category = t.getAttribute("data-cat");
                document.querySelectorAll("#categoryFilter .btn").forEach(function (b) { b.classList.toggle("active", b === t); });
                renderEventGrid(); break;
            case "clear-filters":
                dashState = { category: "All", q: "", sort: dashState.sort, showRecoOnly: false }; route(); break;
            case "delete-event": deleteEvent(id); break;
            case "delete-user": deleteUser(id); break;
            case "delete-registration": deleteRegistration(id, false); break;
            case "cancel-enrollment": deleteRegistration(id, true); break;
            case "fill-demo":
                var d = DEMO[t.getAttribute("data-portal")];
                var idEl = document.getElementById("loginEmail") || document.getElementById("loginName");
                if (d && idEl) { idEl.value = d.id; document.getElementById("loginPw").value = d.pw; }
                break;
            case "reset-demo":
                confirmDialog("This erases ALL accounts, events and registrations stored in this browser and restores the original demo data.", "Reset data", "Reset demo data").then(function (ok) {
                    if (!ok) { return; }
                    S.resetDemoData(); dashState = { category: "All", q: "", sort: "date", showRecoOnly: false };
                    flash("success", "Demo data restored. Please sign in again."); go("#/login/student");
                });
                break;
        }
    });
    document.addEventListener("change", function (e) {
        var t = e.target;
        if (t.getAttribute && t.getAttribute("data-action") === "change-status") { changeStatus(t.getAttribute("data-id"), t.value); }
        else if (t.id === "eventSort") { dashState.sort = t.value; renderEventGrid(); }
        else if (t.id === "regFilter") { go(t.value ? "#/institute/" + encodeURIComponent(t.value) : "#/institute"); }
    });
    document.addEventListener("input", function (e) {
        var t = e.target;
        if (t.id === "eventSearch") { dashState.q = t.value.trim(); renderEventGrid(); }
        else if (t.getAttribute && t.getAttribute("data-filter")) {
            var q = t.value.toLowerCase().trim();
            document.querySelectorAll("#" + t.getAttribute("data-filter") + " tbody tr").forEach(function (tr) {
                tr.style.display = !q || tr.textContent.toLowerCase().indexOf(q) !== -1 ? "" : "none";
            });
        }
    });
    document.addEventListener("submit", function (e) {
        var form = e.target.closest("form[data-form]");
        if (!form) { return; }
        e.preventDefault();
        switch (form.getAttribute("data-form")) {
            case "login": doLogin(form); break;
            case "register": doRegister(form); break;
            case "enroll": doEnroll(form); break;
            case "profile": doProfile(form); break;
            case "event": doEvent(form); break;
        }
    });
    window.addEventListener("hashchange", route);

    /* ======================= boot ======================= */
    S.seedIfNeeded();
    route();
})();
