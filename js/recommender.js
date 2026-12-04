/* =========================================================
   CampusPulse AI — client-side recommendation engine
   TF-IDF vectors + cosine similarity (no API, no key, no server)
   ========================================================= */
(function (global) {
    "use strict";

    var STOP = ("a an and are as at be by for from has have in into is it its of on or our that the their this to " +
        "will with you your we us can all any more most new one two three day days event events college campus " +
        "students student join learn learning build work via per using use also over under about").split(" ");
    var STOPSET = {};
    STOP.forEach(function (w) { STOPSET[w] = true; });

    /* Each interest expands to related vocabulary so "AI/ML" also matches "deep learning", "python", etc. */
    var EXPANSIONS = {
        "AI/ML": "ai ml artificial intelligence machine learning deep neural python data model",
        "Web Development": "web development javascript react node html css frontend backend full-stack website",
        "Data Science": "data science analytics python pandas visualisation visualization statistics machine learning",
        "Cybersecurity": "cybersecurity security ctf hacking ethical networking cryptography forensics linux",
        "IoT & Robotics": "iot robotics robot arduino esp32 sensors embedded automation hardware electronics",
        "Cloud Computing": "cloud computing aws azure devops docker kubernetes serverless architecture",
        "Hackathons": "hackathon hackathons coding competition prototype 24-hour ai",
        "UI/UX Design": "ui ux design figma prototyping user research interface design-thinking",
        "Electronics": "electronics circuit embedded microcontroller arduino hardware sensors iot",
        "Cultural Events": "cultural music dance drama art fest festival performance",
        "Sports": "sports cricket football tournament athletics championship",
        "Entrepreneurship": "entrepreneurship startup pitch business innovation incubation investors founders"
    };

    /* Matches weaker than this are noise, not recommendations */
    var MIN_MATCH = 10;

    function stem(w) {
        if (w.length > 4 && /ies$/.test(w)) { return w.slice(0, -3) + "y"; }
        if (w.length > 4 && /s$/.test(w) && !/ss$/.test(w)) { return w.slice(0, -1); }
        return w;
    }
    function tokenize(text) {
        return String(text || "").toLowerCase().split(/[^a-z0-9\-+#]+/).map(function (t) {
            return t.replace(/^-+|-+$/g, "");
        }).filter(function (t) {
            return t.length > 1 && !STOPSET[t];
        }).map(stem);
    }

    /* Field weights: tags and category are the strongest signals the organiser gives */
    function eventTokens(ev) {
        var out = [], i;
        function add(text, weight) {
            var toks = tokenize(text);
            for (i = 0; i < weight; i++) { out = out.concat(toks); }
        }
        add(ev.title, 2);
        add(ev.category, 2);
        add(ev.tags, 3);
        add(ev.description, 1);
        return out;
    }
    function interestTokens(interests) {
        var out = [];
        (interests || []).forEach(function (name) {
            var words = tokenize(name).concat(tokenize(EXPANSIONS[name] || ""));
            /* the interest label itself counts double */
            out = out.concat(tokenize(name), tokenize(name), words);
        });
        return out;
    }
    function history(events) {
        var out = [];
        events.forEach(function (ev) { out = out.concat(tokenize(ev.tags), tokenize(ev.category), tokenize(ev.title)); });
        return out;
    }

    function termFreq(tokens) {
        var tf = {}, n = tokens.length || 1;
        tokens.forEach(function (t) { tf[t] = (tf[t] || 0) + 1; });
        Object.keys(tf).forEach(function (t) { tf[t] = tf[t] / n; });
        return tf;
    }
    function buildIdf(docs) {
        var df = {}, N = docs.length;
        docs.forEach(function (tokens) {
            var seen = {};
            tokens.forEach(function (t) { if (!seen[t]) { seen[t] = true; df[t] = (df[t] || 0) + 1; } });
        });
        var idf = {};
        Object.keys(df).forEach(function (t) { idf[t] = Math.log((1 + N) / (1 + df[t])) + 1; });
        return idf;
    }
    function vectorise(tokens, idf) {
        var tf = termFreq(tokens), v = {};
        Object.keys(tf).forEach(function (t) { v[t] = tf[t] * (idf[t] || Math.log(2) + 1); });
        return v;
    }
    function cosine(a, b) {
        var dot = 0, na = 0, nb = 0, k;
        for (k in a) { na += a[k] * a[k]; if (b[k]) { dot += a[k] * b[k]; } }
        for (k in b) { nb += b[k] * b[k]; }
        return (na && nb) ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
    }

    /*
     * recommend(user, candidateEvents, pastEvents, limit)
     * Returns events sorted by match score with `match_score` (0-99 percent).
     * Raw cosine values for short profiles are small, so they are rescaled against the
     * strongest match in the current list to give an intuitive percentage.
     */
    function recommend(user, candidates, pastEvents, limit) {
        var interests = (user && user.interests) || [];
        var basis = interests.length ? "interests" : (pastEvents.length ? "history" : "none");
        if (basis === "none" || !candidates.length) { return { basis: basis, results: [] }; }

        var queryTokens = interests.length ? interestTokens(interests) : history(pastEvents);
        var docs = candidates.map(eventTokens);
        var idf = buildIdf(docs.concat([queryTokens]));
        var q = vectorise(queryTokens, idf);

        var scored = candidates.map(function (ev, i) {
            var score = cosine(q, vectorise(docs[i], idf));
            return { event: ev, score: score };
        }).filter(function (s) { return s.score > 0; });

        scored.sort(function (a, b) { return b.score - a.score; });
        var top = scored.length ? scored[0].score : 1;
        var results = scored.map(function (s) {
            var pct = Math.round(Math.min(0.99, (s.score / top) * 0.55 + Math.min(1, s.score * 2.2) * 0.45) * 100);
            var copy = {};
            Object.keys(s.event).forEach(function (k) { copy[k] = s.event[k]; });
            copy.match_score = Math.max(1, pct);
            return copy;
        }).filter(function (ev) { return ev.match_score >= MIN_MATCH; }).slice(0, limit || 3);
        return { basis: basis, results: results };
    }

    global.CPRecommender = { recommend: recommend, tokenize: tokenize, EXPANSIONS: EXPANSIONS };
})(window);
