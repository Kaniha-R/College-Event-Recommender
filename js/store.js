/* =========================================================
   TrackFest — LocalStorage data layer
   Replaces the original MySQL tables: users, events, registrations
   ========================================================= */
(function (global) {
    "use strict";

    var KEYS = {
        users: "cp_users",
        events: "cp_events",
        registrations: "cp_registrations",
        session: "cp_session",
        seeded: "cp_seeded_v2"
    };

    var CATEGORIES = ["Hackathon", "Workshop", "Symposium", "Coding", "Design", "Hardware", "Cultural", "Sports"];
    var EVENT_STATUSES = ["Draft", "Published", "Completed", "Cancelled"];
    var INTEREST_OPTIONS = [
        "AI/ML", "Web Development", "Data Science", "Cybersecurity", "IoT & Robotics",
        "Cloud Computing", "Hackathons", "UI/UX Design", "Electronics", "Cultural Events",
        "Sports", "Entrepreneurship"
    ];

    /* ---------- low level helpers ---------- */
    var memoryFallback = {};
    function read(key, fallback) {
        try {
            var raw = global.localStorage.getItem(key);
            if (raw === null) { return key in memoryFallback ? memoryFallback[key] : fallback; }
            return JSON.parse(raw);
        } catch (e) {
            return key in memoryFallback ? memoryFallback[key] : fallback;
        }
    }
    function write(key, value) {
        try {
            global.localStorage.setItem(key, JSON.stringify(value));
            delete memoryFallback[key];
            return true;
        } catch (e) {
            memoryFallback[key] = value;
            return false;
        }
    }
    function uid(prefix) {
        return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }
    /* Lightweight salted hash (demo only — LocalStorage is not a secure place for credentials) */
    function hash(text) {
        var s = "cp$alt:" + String(text), h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (var i = 0; i < s.length; i++) {
            var ch = s.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
    }
    function pad(n) { return n < 10 ? "0" + n : "" + n; }
    function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
    function today() { return isoDate(new Date()); }
    function daysFromNow(n) { var d = new Date(); d.setDate(d.getDate() + n); return isoDate(d); }
    function nowStamp() {
        var d = new Date();
        return isoDate(d) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    }

    /* ---------- collections ---------- */
    var Store = {
        KEYS: KEYS,
        CATEGORIES: CATEGORIES,
        EVENT_STATUSES: EVENT_STATUSES,
        INTEREST_OPTIONS: INTEREST_OPTIONS,
        today: today,
        nowStamp: nowStamp,
        hash: hash,

        users: function () { return read(KEYS.users, []); },
        saveUsers: function (list) { return write(KEYS.users, list); },
        events: function () { return read(KEYS.events, []); },
        saveEvents: function (list) { return write(KEYS.events, list); },
        registrations: function () { return read(KEYS.registrations, []); },
        saveRegistrations: function (list) { return write(KEYS.registrations, list); },

        getUser: function (id) {
            return Store.users().filter(function (u) { return u.user_id === id; })[0] || null;
        },
        findUserByEmail: function (email) {
            var e = String(email || "").trim().toLowerCase();
            return Store.users().filter(function (u) { return u.email && u.email.toLowerCase() === e; })[0] || null;
        },
        getEvent: function (id) {
            return Store.events().filter(function (e) { return e.event_id === id; })[0] || null;
        },

        /* ---------- session ---------- */
        currentUser: function () {
            var id = read(KEYS.session, null);
            if (!id) { return null; }
            var u = Store.getUser(id);
            if (!u) { write(KEYS.session, null); }
            return u;
        },
        setSession: function (userId) { return write(KEYS.session, userId); },
        clearSession: function () {
            try { global.localStorage.removeItem(KEYS.session); } catch (e) { /* ignore */ }
            delete memoryFallback[KEYS.session];
        },

        /* ---------- users ---------- */
        createUser: function (data) {
            var users = Store.users();
            var user = {
                user_id: uid("u"),
                name: data.name,
                email: String(data.email || "").trim().toLowerCase(),
                password_hash: hash(data.password),
                role: data.role,
                college_name: data.college_name || "",
                department: data.department || "",
                year: data.year ? Number(data.year) : null,
                interests: data.interests || [],
                created_at: nowStamp()
            };
            users.push(user);
            Store.saveUsers(users);
            return user;
        },
        updateUser: function (id, patch) {
            var users = Store.users(), found = null;
            users.forEach(function (u) {
                if (u.user_id === id) { Object.keys(patch).forEach(function (k) { u[k] = patch[k]; }); found = u; }
            });
            Store.saveUsers(users);
            return found;
        },
        /* Deleting a user cascades like the original FK constraints */
        deleteUser: function (id) {
            var user = Store.getUser(id);
            if (!user) { return; }
            var events = Store.events();
            var ownedIds = events.filter(function (e) { return e.created_by === id; }).map(function (e) { return e.event_id; });
            Store.saveEvents(events.filter(function (e) { return e.created_by !== id; }));
            Store.saveRegistrations(Store.registrations().filter(function (r) {
                return r.user_id !== id && ownedIds.indexOf(r.event_id) === -1;
            }));
            Store.saveUsers(Store.users().filter(function (u) { return u.user_id !== id; }));
        },

        /* ---------- events ---------- */
        regCount: function (eventId) {
            return Store.registrations().filter(function (r) { return r.event_id === eventId; }).length;
        },
        saveEvent: function (ev) {
            var events = Store.events(), replaced = false;
            events = events.map(function (e) {
                if (e.event_id === ev.event_id) { replaced = true; return ev; }
                return e;
            });
            if (!replaced) { events.push(ev); }
            return Store.saveEvents(events);
        },
        newEventId: function () { return uid("e"); },
        deleteEvent: function (id) {
            Store.saveEvents(Store.events().filter(function (e) { return e.event_id !== id; }));
            Store.saveRegistrations(Store.registrations().filter(function (r) { return r.event_id !== id; }));
        },

        /* ---------- registrations ---------- */
        addRegistration: function (reg) {
            var list = Store.registrations();
            reg.reg_id = uid("r");
            reg.registered_at = nowStamp();
            list.push(reg);
            return Store.saveRegistrations(list) ? reg : null;
        },
        deleteRegistration: function (id) {
            Store.saveRegistrations(Store.registrations().filter(function (r) { return r.reg_id !== id; }));
        },

        /* ---------- seeding ---------- */
        seedIfNeeded: function () {
            var seeded = read(KEYS.seeded, false);
            if (seeded && Store.users().length) { return false; }
            Store.resetDemoData();
            return true;
        },
        resetDemoData: function () {
            var keys = [KEYS.users, KEYS.events, KEYS.registrations, KEYS.session, "cp_seeded_v1"];
            keys.forEach(function (k) { try { global.localStorage.removeItem(k); } catch (e) { /* ignore */ } delete memoryFallback[k]; });

            var admin = { user_id: "u_admin", name: "System Admin", email: "admin@trackfest.demo", password_hash: hash("admin123"),
                role: "admin", college_name: "TrackFest HQ", department: "", year: null, interests: [], created_at: nowStamp() };
            var inst1 = { user_id: "u_inst1", name: "Dr. Meera Nair", email: "institution@trackfest.demo", password_hash: hash("inst123"),
                role: "college", college_name: "Mount Zion College of Engineering and Technology", department: "", year: null, interests: [], created_at: nowStamp() };
            var inst2 = { user_id: "u_inst2", name: "Prof. Arun Kumar", email: "events@nitc-demo.edu", password_hash: hash("inst123"),
                role: "college", college_name: "Trichy Institute of Technology", department: "", year: null, interests: [], created_at: nowStamp() };
            var stu1 = { user_id: "u_stu1", name: "Aarav Sharma", email: "student@trackfest.demo", password_hash: hash("student123"),
                role: "student", college_name: "Mount Zion College of Engineering and Technology", department: "AI & Data Science", year: 3,
                interests: ["AI/ML", "Data Science", "Hackathons"], created_at: nowStamp() };
            var stu2 = { user_id: "u_stu2", name: "Priya Lakshmi", email: "priya@trackfest.demo", password_hash: hash("student123"),
                role: "student", college_name: "Trichy Institute of Technology", department: "Electronics & Communication", year: 2,
                interests: ["IoT & Robotics", "Electronics", "Cultural Events"], created_at: nowStamp() };
            Store.saveUsers([admin, inst1, inst2, stu1, stu2]);

            var mz = inst1.college_name, tit = inst2.college_name;
            function ev(id, owner, college, title, cat, status, cap, tags, desc, start, len, venue, url, img) {
                return { event_id: id, title: title, category: cat, status: status, capacity: cap, image_path: img || "", tags: tags,
                    description: desc, event_date: daysFromNow(start), event_end_date: daysFromNow(start + len), venue: venue,
                    website_url: url || "", college_name: college, created_by: owner, created_at: nowStamp() };
            }
            var events = [
                ev("e_seed1", "u_inst1", mz, "NeuralNext 2K26 — 24-Hour AI Hackathon", "Hackathon", "Published", 120,
                    "AI/ML, Python, Hackathon, Deep Learning",
                    "Build an AI-powered solution to a real campus problem in 24 hours. Mentors from industry, prizes worth Rs. 1,00,000 and internship opportunities for finalists.",
                    10, 1, "Main Auditorium & Innovation Lab", "https://example.com/neuralnext", "assets/images/poster.webp"),
                ev("e_seed2", "u_inst1", mz, "Data Science Bootcamp: From Pandas to Predictions", "Workshop", "Published", 60,
                    "Data Science, Python, Pandas, Machine Learning, Analytics",
                    "A hands-on workshop covering data cleaning, visualisation and building your first machine learning model with scikit-learn.",
                    6, 0, "Computer Lab 3", ""),
                ev("e_seed3", "u_inst2", tit, "CyberShield CTF — Capture The Flag", "Coding", "Published", 80,
                    "Cybersecurity, CTF, Ethical Hacking, Networking, Linux",
                    "Solve cryptography, web exploitation and forensics challenges in a team-based capture the flag competition for beginners and experts.",
                    14, 0, "Seminar Hall B", "https://example.com/cybershield"),
                ev("e_seed4", "u_inst2", tit, "RoboWars & IoT Expo", "Hardware", "Published", 100,
                    "IoT, Robotics, Arduino, Sensors, Electronics, Embedded",
                    "Showcase your robots in the arena and explore smart-campus IoT projects. Includes a live Arduino and ESP32 workshop.",
                    18, 1, "Mechanical Block Quadrangle", ""),
                ev("e_seed5", "u_inst1", mz, "Full-Stack Web Dev Sprint", "Workshop", "Published", 50,
                    "Web Development, JavaScript, React, Node, HTML, CSS",
                    "Two intensive sessions on modern web development: responsive layouts, JavaScript fundamentals and deploying your site for free.",
                    8, 1, "Computer Lab 1", ""),
                ev("e_seed6", "u_inst2", tit, "UI/UX Design Jam", "Design", "Published", 40,
                    "UI/UX Design, Figma, Prototyping, User Research, Design Thinking",
                    "Redesign a campus app in four hours. Learn Figma shortcuts, user research basics and present your prototype to a design panel.",
                    21, 0, "Design Studio", ""),
                ev("e_seed7", "u_inst1", mz, "Cloud Computing Symposium 2K26", "Symposium", "Published", null,
                    "Cloud Computing, AWS, DevOps, Docker, Kubernetes",
                    "Industry speakers discuss cloud architecture, DevOps pipelines and careers in cloud engineering. Open to all departments.",
                    25, 0, "Conference Hall", ""),
                ev("e_seed8", "u_inst2", tit, "Startup Pitch Fest", "Symposium", "Published", 30,
                    "Entrepreneurship, Startup, Pitch, Innovation, Business",
                    "Pitch your startup idea to angel investors and alumni founders. Best ideas receive seed mentoring and incubation support.",
                    30, 0, "Incubation Centre", ""),
                ev("e_seed9", "u_inst1", mz, "Spectrum — Annual Cultural Fest", "Cultural", "Published", null,
                    "Cultural Events, Music, Dance, Drama, Fest",
                    "Three days of music, dance, drama and art. Inter-college competitions, food stalls and a closing night concert.",
                    35, 2, "Open Air Theatre", ""),
                ev("e_seed10", "u_inst2", tit, "Inter-College Cricket Championship", "Sports", "Published", 16,
                    "Sports, Cricket, Tournament, Team",
                    "A knockout cricket tournament for college teams. Register your team of 11 plus 4 substitutes.",
                    12, 3, "College Sports Ground", ""),
                ev("e_seed13", "u_inst2", tit, "Generative AI & LLM Workshop", "Workshop", "Published", 70,
                    "AI/ML, Generative AI, LLM, Python, Deep Learning, Prompt Engineering",
                    "Learn how large language models work, build a simple chatbot in Python and explore responsible AI practices with hands-on labs.",
                    16, 0, "AI Research Lab", "https://example.com/genai"),
                ev("e_seed14", "u_inst1", mz, "DataThon: Analytics & Visualisation Challenge", "Hackathon", "Published", 90,
                    "Data Science, Analytics, Python, Visualisation, Machine Learning, Hackathon",
                    "A 12-hour data hackathon: clean a real-world dataset, uncover insights and present a predictive model to the jury.",
                    23, 0, "Innovation Lab", ""),
                ev("e_seed11", "u_inst1", mz, "Intro to Quantum Computing (Draft)", "Workshop", "Draft", 40,
                    "Quantum Computing, Physics, Python",
                    "A draft listing for an upcoming introductory session on quantum computing. Not yet visible to students.",
                    40, 0, "Physics Seminar Room", ""),
                ev("e_seed12", "u_inst2", tit, "Embedded Systems Workshop (Completed)", "Hardware", "Completed", 40,
                    "Embedded, Electronics, Microcontroller, C Programming",
                    "A completed hands-on embedded systems workshop on microcontroller programming in C.",
                    -20, 0, "Electronics Lab", "")
            ];
            Store.saveEvents(events);

            var regs = [
                { reg_id: "r_seed1", event_id: "e_seed2", user_id: "u_stu1", student_college: stu1.college_name, roll_number: "24AD045",
                    phone: "9876543210", team_name: "", notes: "Interested in ML pipelines", registered_at: nowStamp() },
                { reg_id: "r_seed2", event_id: "e_seed4", user_id: "u_stu2", student_college: stu2.college_name, roll_number: "25EC112",
                    phone: "9123456780", team_name: "Circuit Breakers", notes: "", registered_at: nowStamp() }
            ];
            Store.saveRegistrations(regs);
            write(KEYS.seeded, true);
        }
    };

    global.CPStore = Store;
})(window);
