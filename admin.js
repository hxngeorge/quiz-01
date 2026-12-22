/* =========================================================================
   SideQues — ADMIN PANEL LOGIC
   -------------------------------------------------------------------------
   This page loads firebase-config.js and app.js before this file, so it can
   reuse the exact same functions the game itself uses to read the Google
   Sheet and talk to Firebase — isSheetConfigured(), fetchSheetRows(),
   buildQuestionsFromRow(), connectFirebase(), todayKey(), sortToday(),
   rankBadge() and so on. That guarantees this page can never show a
   question as "fine" when the game would actually reject it: it's running
   the identical check, not a copy of it that could drift out of sync.

   app.js's own start-up (init()) checks the page it's running on and does
   nothing here — see the top of init() in app.js.

   What this page does:
     1. A sign-in gate (not real security — see the note in the HTML)
     2. Shows every dated row in the Sheet and whether it's filled in right
     3. Shows today's leaderboard, with reset and CSV export
     4. A short how-the-sheet-works reference
   ========================================================================= */

const GATE_KEY = "quizAdminUnlocked";   // sessionStorage — cleared when the tab closes
const THEME_KEY = "quizAdminTheme";     // localStorage — remembered between visits


/* =========================================================================
   DARK / LIGHT
   The game itself is always dark, but this is a page you might sit with in
   a bright room, so it can go either way. The choice is remembered; with
   no choice saved yet it follows whatever the device prefers.
   ========================================================================= */

function savedTheme() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch (err) {
    return null;
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const btn = document.getElementById("btn-theme");
  if (btn) {
    // the button shows what you'd switch TO, not what you're in
    btn.textContent = theme === "dark" ? "\u263E" : "\u2600";
    btn.title = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  }
}

function startTheme() {
  const saved = savedTheme();
  if (saved === "dark" || saved === "light") {
    applyTheme(saved);
    return;
  }
  const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
  applyTheme(prefersLight ? "light" : "dark");
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (err) {
    /* ignore — it just won't be remembered next time */
  }
}


/* =========================================================================
   CONFIRMATION OVERLAY
   One shared popup for every destructive action on this page (remove a
   player, reset today, remove an all-time total) instead of the browser's
   own confirm() — same pattern as the game's "quit the game?" popup.
   ========================================================================= */

let confirmAction = null;   // the function to run if OK is clicked

function openConfirm(title, sub, onConfirm) {
  document.getElementById("confirm-title").textContent = title;
  document.getElementById("confirm-sub").textContent = sub;
  confirmAction = onConfirm;
  document.getElementById("confirm-overlay").classList.add("is-active");
}

function closeConfirm() {
  document.getElementById("confirm-overlay").classList.remove("is-active");
  confirmAction = null;
}

async function runConfirmedAction() {
  const action = confirmAction;
  closeConfirm();
  if (action) await action();
}


/* =========================================================================
   SIGN IN
   ========================================================================= */

function isUnlocked() {
  try {
    return sessionStorage.getItem(GATE_KEY) === "true";
  } catch (err) {
    return false;        // private browsing etc. — just ask again, harmless
  }
}

function handleGateSubmit(event) {
  event.preventDefault();
  const typed = document.getElementById("gate-password").value;
  const errorEl = document.getElementById("gate-error");

  if (typed !== ADMIN_PASSWORD) {
    errorEl.textContent = "That's not the password in firebase-config.js.";
    return;
  }

  try {
    sessionStorage.setItem(GATE_KEY, "true");
  } catch (err) {
    /* ignore — the page still unlocks for this view, just won't remember it */
  }
  showPanel();
}

function signOut() {
  try {
    sessionStorage.removeItem(GATE_KEY);
  } catch (err) {
    /* ignore */
  }
  location.reload();
}

/** Reveals the dashboard and kicks off both of its sections. */
function showPanel() {
  document.getElementById("gate").hidden = true;
  document.getElementById("panel").hidden = false;
  document.getElementById("admin-today").textContent = todayLabel();
  refreshSheetSection();
  refreshLeaderboardSection();
}


/* =========================================================================
   SECTION 1 — THE GOOGLE SHEET
   -------------------------------------------------------------------------
   The Sheet itself is the full calendar; this panel only needs to answer
   two questions at a glance: is today's quiz live and readable, and is
   tomorrow's row ready? Today's three questions can be opened one at a
   time in a preview that looks like the game, so a mistake is caught
   before anyone plays it.
   ========================================================================= */

let sheetRows = [];          // yesterday / today / tomorrow, parsed
let todaysQuestions = null;  // the three questions players see today, if any
let maxPointsByDate = {};    // every dated row in the Sheet → points on offer

async function refreshSheetSection() {
  const unconfigured = document.getElementById("sheet-unconfigured");
  const configured   = document.getElementById("sheet-configured");

  if (!isSheetConfigured()) {
    unconfigured.hidden = false;
    configured.hidden = true;
    document.getElementById("btn-refetch").disabled = true;
    return;
  }

  unconfigured.hidden = true;
  configured.hidden = false;
  document.getElementById("sheet-open-link").href =
    "https://docs.google.com/spreadsheets/d/" + encodeURIComponent(SHEET_ID) + "/edit";

  await fetchAndRenderSheet();
}

/**
 * The points on offer in one Sheet row, e.g. "10" + "5+5" + "10" = 30.
 * Deliberately forgiving: a row that can't be read just doesn't count
 * towards the difficulty chart rather than breaking the page.
 */
function rowMaxPoints(row) {
  let total = 0;
  for (let n = 1; n <= 3; n++) {
    const cell = cellText(row["q" + n + "_points"]);
    if (!cell) continue;
    cell.split("+").forEach(function (part) {
      const value = Number(part.trim());
      if (!isNaN(value)) total += value;
    });
  }
  return total;
}

async function fetchAndRenderSheet() {
  const statusEl = document.getElementById("sheet-status");
  const btn = document.getElementById("btn-refetch");

  btn.disabled = true;
  statusEl.innerHTML = '<p class="muted">Fetching…</p>';

  let rawRows;
  try {
    rawRows = await fetchSheetRows();
  } catch (err) {
    const diagnosed = location.protocol === "file:";
    statusEl.innerHTML = banner("bad",
      "Couldn't read the Sheet: " + err.message +
      (diagnosed ? "" : ". If that doesn't explain it, double-check it's shared as " +
        "\u201CAnyone with the link\u201D (Viewer)."));
    btn.disabled = false;
    return;
  }

  // Every dated row feeds the difficulty chart, which needs to know how many
  // points were on offer on each past day — not just the three shown here.
  maxPointsByDate = {};
  rawRows.forEach(function (row) {
    if (cellText(row.date) === "") return;
    const points = rowMaxPoints(row);
    if (points > 0) maxPointsByDate[normalizeSheetDate(row.date)] = points;
  });

  const today = todayKey();
  const yesterday = dateKeyOffset(-1);
  const tomorrow = dateKeyOffset(1);
  const relativeLabel = { [yesterday]: "YESTERDAY", [today]: "TODAY", [tomorrow]: "TOMORROW" };

  sheetRows = rawRows
    .filter(function (row) { return cellText(row.date) !== ""; })
    .map(function (row) {
      const date = normalizeSheetDate(row.date);
      const entry = {
        date: date,
        status: cellText(row.status).toLowerCase(),
        isToday: date === today,
        relativeLabel: relativeLabel[date] || null
      };
      try {
        entry.ok = true;
        entry.questions = buildQuestionsFromRow(row);
      } catch (err) {
        entry.ok = false;
        entry.error = err.message;
      }
      return entry;
    })
    .filter(function (entry) { return entry.relativeLabel !== null; });

  const liveToday = sheetRows.find(function (r) { return r.isToday && r.status === "live" && r.ok; });
  const anyToday  = sheetRows.find(function (r) { return r.isToday; });

  if (liveToday) {
    statusEl.innerHTML = banner("good", "Today's quiz is live and reads correctly.");
    todaysQuestions = liveToday.questions;
  } else if (!anyToday) {
    statusEl.innerHTML = banner("warn", "No row is dated today yet — players are seeing the built-in sample questions.");
    todaysQuestions = null;
  } else if (!anyToday.ok) {
    statusEl.innerHTML = banner("bad", "Today's row doesn't read correctly: " + anyToday.error);
    todaysQuestions = null;
  } else {
    statusEl.innerHTML = banner("warn", 'Today\u2019s row isn\u2019t marked "live" yet (it is "' +
      (anyToday.status || "blank") + '"), so players are seeing the sample questions. The preview below is that row.');
    todaysQuestions = anyToday.questions;
  }

  renderTodaysQuestionList();
  renderTomorrowNote(tomorrow);
  btn.disabled = false;

  // The difficulty chart needs the points-per-day map this function builds
  renderAnalytics();
}

/** Three buttons — the questions themselves stay behind a click. */
function renderTodaysQuestionList() {
  const list = document.getElementById("today-questions");
  list.innerHTML = "";

  if (!todaysQuestions) {
    list.innerHTML = '<p class="muted" style="font-size:16px">Nothing to preview yet.</p>';
    return;
  }

  todaysQuestions.forEach(function (question, i) {
    const btn = document.createElement("button");
    btn.className = "q-open";
    btn.innerHTML = "QUESTION 0" + (i + 1) + '<span class="arrow">&#9654;</span>';
    btn.addEventListener("click", function () { openQuestionPreview(i); });
    list.appendChild(btn);
  });
}

/** One quiet line, so tomorrow's row can be checked without leaving here. */
function renderTomorrowNote(tomorrow) {
  const el = document.getElementById("tomorrow-note");
  const row = sheetRows.find(function (r) { return r.date === tomorrow; });
  if (!row) {
    el.textContent = "Tomorrow: no row yet.";
  } else if (!row.ok) {
    el.textContent = "Tomorrow: row exists but won't read — " + row.error;
  } else {
    el.textContent = 'Tomorrow: ready (' + (row.status || "no status") + ").";
  }
}


/* =========================================================================
   QUESTION PREVIEW — drawn the way the game draws it
   ========================================================================= */

function openQuestionPreview(index) {
  const question = todaysQuestions && todaysQuestions[index];
  if (!question) return;

  const body = document.getElementById("qpreview-body");
  let html = '<span class="qp-tag">&#9733; ' + question.points +
             (question.points === 1 ? " PT" : " PTS") + "</span>";
  html += '<p class="qp-q">' + escapeHtml(question.text) + "</p>";

  if (question.image) {
    html += '<img class="qp-img" src="' + escapeHtml(question.image) + '" alt="Picture for question ' +
            (index + 1) + '" onerror="this.replaceWith(Object.assign(document.createElement(\'p\'),' +
            '{className:\'qp-note\',textContent:\'Picture didn\\u2019t load.\'}))">';
  }

  if (question.media) {
    const url = escapeHtml(question.media.url);
    if (question.media.embed) {
      html += '<iframe class="qp-clip" src="' + url + '" title="Clip" ' +
              'referrerpolicy="strict-origin-when-cross-origin" ' +
              'sandbox="allow-scripts allow-same-origin allow-presentation" allowfullscreen></iframe>';
    } else if (question.media.kind === "audio") {
      html += '<audio class="qp-clip" src="' + url + '" controls preload="metadata"></audio>';
    } else {
      html += '<video class="qp-clip" src="' + url + '" controls preload="metadata" playsinline></video>';
    }
  }

  if (question.type === "mcq") {
    const letters = ["A", "B", "C", "D"];
    html += '<p class="qp-label">THE OPTIONS PLAYERS SEE</p>';
    question.options.forEach(function (opt, i) {
      html += '<div class="qp-opt' + (i === question.correct ? " is-correct" : "") + '">' +
              '<span class="letter">' + letters[i] + '</span><span>' + escapeHtml(opt) +
              (i === question.correct ? "  &#10003;" : "") + "</span></div>";
    });
  } else {
    const parts = partsOf(question);
    html += '<p class="qp-label">CORRECT ANSWER</p>';
    parts.forEach(function (part, i) {
      if (parts.length > 1) {
        html += '<p class="qp-part-label">PART ' + (i + 1) + " &middot; " + part.points +
                (part.points === 1 ? " PT" : " PTS") + "</p>";
      }
      html += '<div class="qp-field">' + escapeHtml(part.answers[0]) + "</div>";
      if (part.answers.length > 1) {
        html += '<p class="qp-alt">Also accepted: ' +
                part.answers.slice(1).map(escapeHtml).join(", ") + "</p>";
      }
    });
  }

  html += '<p class="qp-foot">Question ' + (index + 1) + " of " + todaysQuestions.length +
          " &middot; " + (question.type === "mcq" ? "multiple choice" : "typed answer") +
          " &middot; near-miss spellings are accepted automatically.</p>";

  body.innerHTML = html;
  document.getElementById("qpreview-overlay").classList.add("is-active");
  document.getElementById("qpreview-close").focus();
}

function closeQuestionPreview() {
  document.getElementById("qpreview-overlay").classList.remove("is-active");
  // Stop a clip that is still playing behind the overlay
  document.getElementById("qpreview-body").innerHTML = "";
}


/* =========================================================================
   SECTION 2 — LEADERBOARD
   ========================================================================= */

async function refreshLeaderboardSection() {
  const unconfigured = document.getElementById("firebase-unconfigured");

  if (!isFirebaseConfigured()) {
    unconfigured.hidden = false;
    document.getElementById("board-wrap").hidden = true;
    document.getElementById("btn-reset").disabled = true;
    document.getElementById("btn-export").disabled = true;
    return;
  }

  unconfigured.hidden = true;
  await connectFirebase();

  if (!firebase.ready) {
    unconfigured.hidden = false;
    unconfigured.textContent = "Couldn't connect to Firebase — check the values in firebase-config.js.";
    return;
  }

  await loadBoards();
}

async function readTodayScoresWithIds() {
  const { collection, getDocs } = firebase.fns;
  const snapshot = await getDocs(collection(firebase.db, "daily", todayKey(), "scores"));
  return snapshot.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
}

async function readAllTimeWithIds() {
  const { collection, getDocs } = firebase.fns;
  const snapshot = await getDocs(collection(firebase.db, "alltime"));
  return snapshot.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
}

async function deleteTodayScore(id) {
  const { doc, deleteDoc } = firebase.fns;
  await deleteDoc(doc(firebase.db, "daily", todayKey(), "scores", id));
}

async function deleteAllTimeScore(id) {
  const { doc, deleteDoc } = firebase.fns;
  await deleteDoc(doc(firebase.db, "alltime", id));
}

let todaysRows = [];     // today's scores, best first
let allTimeRows = [];    // every player's running total, best first
let boardMode = "today";

/** Reads both boards once, then draws whichever chip is selected. */
async function loadBoards() {
  document.getElementById("board-wrap").hidden = false;

  const [today, allTime] = await Promise.all([
    readTodayScoresWithIds(),
    readAllTimeWithIds()
  ]);

  todaysRows = sortToday(today);
  allTimeRows = allTime.sort(function (a, b) {
    return (b.total_points || 0) - (a.total_points || 0);
  });

  renderBoard();
  renderAnalytics();
}

function renderBoard() {
  const head = document.getElementById("board-head");
  const body = document.getElementById("board-rows");
  const empty = document.getElementById("board-empty");
  body.innerHTML = "";

  if (boardMode === "today") {
    head.innerHTML = '<tr><th>#</th><th>NAME</th><th class="num">POINTS</th>' +
                     '<th class="num">TIME</th><th class="num">QUESTIONS</th><th></th></tr>';
    empty.textContent = "Nobody has played today yet.";
    empty.hidden = todaysRows.length > 0;

    todaysRows.forEach(function (row, i) {
      const tr = document.createElement("tr");
      tr.innerHTML =
        "<td>" + rankBadge(i + 1) + "</td>" +
        "<td>" + escapeHtml(row.name) + "</td>" +
        '<td class="num">' + row.points + "</td>" +
        '<td class="num">' + escapeHtml(row.time_display || "") + "</td>" +
        '<td class="num">' + outcomeDots(row.outcomes) + "</td>" +
        '<td><button class="tiny" data-remove="' + escapeHtml(row.id) + '" ' +
        'title="Remove just this player\u2019s score for today">Remove</button></td>';
      body.appendChild(tr);
    });

    body.querySelectorAll("[data-remove]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const row = todaysRows.find(function (r) { return r.id === btn.dataset.remove; });
        if (!row) return;
        openConfirm(
          "REMOVE TODAY'S SCORE?",
          row.name + "'s score for today will be deleted. This cannot be undone.",
          async function () {
            btn.disabled = true;
            await deleteTodayScore(row.id);
            await loadBoards();
          }
        );
      });
    });
  } else {
    head.innerHTML = '<tr><th>#</th><th>NAME</th><th class="num">TOTAL</th>' +
                     '<th class="num">DAYS</th><th class="num">STREAK</th><th class="num">BEST</th><th></th></tr>';
    empty.textContent = "No all-time scores yet.";
    empty.hidden = allTimeRows.length > 0;

    allTimeRows.forEach(function (row, i) {
      const tr = document.createElement("tr");
      tr.innerHTML =
        "<td>" + rankBadge(i + 1) + "</td>" +
        "<td>" + escapeHtml(row.name) + "</td>" +
        '<td class="num">' + (row.total_points || 0) + "</td>" +
        '<td class="num">' + (row.days_played || 0) + "</td>" +
        '<td class="num">' + (row.current_streak || 0) + "</td>" +
        '<td class="num">' + (row.longest_streak || 0) + "</td>" +
        '<td><button class="tiny" data-remove-alltime="' + escapeHtml(row.id) + '" ' +
        'title="Remove this player\u2019s entire all-time total">Remove</button></td>';
      body.appendChild(tr);
    });

    body.querySelectorAll("[data-remove-alltime]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const row = allTimeRows.find(function (r) { return r.id === btn.dataset.removeAlltime; });
        if (!row) return;
        openConfirm(
          "REMOVE ALL-TIME TOTAL?",
          row.name + "'s entire all-time total (" + (row.total_points || 0) + " pts over " +
            (row.days_played || 0) + " day" + (row.days_played === 1 ? "" : "s") +
            ") will be deleted. This cannot be undone and does not affect today's scores.",
          async function () {
            btn.disabled = true;
            await deleteAllTimeScore(row.id);
            await loadBoards();
          }
        );
      });
    });
  }
}

/** A run's three questions at a glance, in the same marks the share card uses. */
function outcomeDots(outcomes) {
  if (!Array.isArray(outcomes) || outcomes.length === 0) return '<span class="muted">—</span>';
  const mark = { right: "&#9733;", partial: "&#9678;", wrong: "&#9679;" };
  const tone = { right: "var(--ok-ink)", partial: "var(--warn-ink)", wrong: "var(--bad-ink)" };
  return outcomes.map(function (o) {
    return '<span style="color:' + (tone[o] || "var(--dim)") + '" title="' + o + '">' +
           (mark[o] || "?") + "</span>";
  }).join(" ");
}

function selectBoard(mode) {
  boardMode = mode;
  document.querySelectorAll("#board-chips .chip").forEach(function (chip) {
    chip.classList.toggle("is-on", chip.dataset.board === mode);
  });
  renderBoard();
}

function resetTodaysScores() {
  if (todaysRows.length === 0) {
    openConfirm("NOTHING TO RESET", "Nobody has played today yet.", function () {});
    return;
  }
  openConfirm(
    "RESET TODAY'S SCORES?",
    "This permanently deletes all " + todaysRows.length + " of today's scores. " +
      "It cannot be undone, and there is no backup. All-time totals are left untouched, " +
      "so players keep their running points and streaks.",
    async function () {
      const btn = document.getElementById("btn-reset");
      btn.disabled = true;
      try {
        for (const row of todaysRows) {
          await deleteTodayScore(row.id);
        }
        await loadBoards();
      } finally {
        btn.disabled = false;
      }
    }
  );
}

/** Exports whichever board is on screen. */
function exportTodaysResults() {
  let header, lines, filename;

  if (boardMode === "today") {
    header = "rank,name,points,time_seconds,time,q1,q2,q3\n";
    lines = todaysRows.map(function (row, i) {
      const o = Array.isArray(row.outcomes) ? row.outcomes : [];
      return [i + 1, csvField(row.name), row.points, row.time_seconds || "",
              csvField(row.time_display || ""), o[0] || "", o[1] || "", o[2] || ""].join(",");
    });
    filename = "sideques_today_" + todayKey() + ".csv";
  } else {
    header = "rank,name,total_points,days_played,current_streak,longest_streak,last_played\n";
    lines = allTimeRows.map(function (row, i) {
      return [i + 1, csvField(row.name), row.total_points || 0, row.days_played || 0,
              row.current_streak || 0, row.longest_streak || 0,
              csvField(row.last_played_date || "")].join(",");
    });
    filename = "sideques_alltime_" + todayKey() + ".csv";
  }

  const blob = new Blob([header + lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Wraps a CSV field in quotes if it contains a comma, quote or newline. */
function csvField(value) {
  const text = String(value);
  return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}


/* =========================================================================
   SECTION 3 — ANALYTICS
   -------------------------------------------------------------------------
   Everything here is worked out from data the game already keeps:
     · alltime/{uid}.history — {date, points} per player, last 60 days
     · daily/{date}/scores   — today's points, seconds and per-question marks
     · the Google Sheet      — how many points were on offer on each day
   Charts are hand-drawn SVG so the page stays dependency-free and themed.
   ========================================================================= */

let rangeDays = 14;

/** date → every score recorded that day, from the all-time history arrays. */
function pointsByDate() {
  const map = {};
  allTimeRows.forEach(function (player) {
    (player.history || []).forEach(function (entry) {
      if (!entry || !entry.date) return;
      (map[entry.date] = map[entry.date] || []).push(Number(entry.points) || 0);
    });
  });
  return map;
}

/** The last N dates that actually had players, oldest first. */
function recentDates(map, count) {
  return Object.keys(map).sort().slice(-count);
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort(function (a, b) { return a - b; });
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce(function (a, b) { return a + b; }, 0) / values.length;
}

function renderAnalytics() {
  // Called from both the Sheet fetch and the board load — whichever finishes
  // second draws the full picture, the first draws what it can.
  if (!Array.isArray(allTimeRows)) return;

  renderKpis();
  renderPlayersChart();
  renderDifficultyChart();
  renderSpreadChart();
}

function setKpi(id, value, foot) {
  document.getElementById("kpi-" + id).innerHTML = value;
  document.getElementById("kpi-" + id + "-foot").innerHTML = foot || "&nbsp;";
}

function renderKpis() {
  const map = pointsByDate();
  const today = todayKey();
  const maxToday = maxPointsByDate[today] || null;

  // 1 — total players ever
  setKpi("total", String(allTimeRows.length),
    allTimeRows.length === 0 ? "No players yet" : "accounts that have played at least once");

  // 2 — players today, against the seven days before it
  const past = Object.keys(map).sort().filter(function (d) { return d < today; }).slice(-7);
  const average = mean(past.map(function (d) { return map[d].length; }));
  let foot = "no earlier days to compare";
  if (average !== null && average > 0) {
    const diff = todaysRows.length - average;
    const pct = Math.round((diff / average) * 100);
    const arrow = diff >= 0 ? '<span class="up">&#9650; ' : '<span class="down">&#9660; ';
    foot = arrow + Math.abs(pct) + "%</span> vs 7-day avg of " + average.toFixed(1);
  }
  setKpi("today", String(todaysRows.length), foot);

  // 3 — average score today, as a share of what was on offer
  if (todaysRows.length === 0) {
    setKpi("score", "—", "nobody has played yet");
  } else if (!maxToday) {
    const avg = mean(todaysRows.map(function (r) { return r.points || 0; }));
    setKpi("score", avg.toFixed(1) + '<span class="unit"> pts</span>',
      "can't show a % — today's row isn't in the Sheet");
  } else {
    const avg = mean(todaysRows.map(function (r) { return r.points || 0; }));
    setKpi("score", Math.round((avg / maxToday) * 100) + '<span class="unit">%</span>',
      avg.toFixed(1) + " of " + maxToday + " points on offer");
  }

  // 4 — median finish time today
  const seconds = todaysRows.map(function (r) { return Number(r.time_seconds); })
    .filter(function (v) { return !isNaN(v) && v > 0; });
  const mid = median(seconds);
  if (mid === null) {
    setKpi("time", "—", "nobody has played yet");
  } else {
    const fastest = Math.min.apply(null, seconds);
    setKpi("time", formatDuration(Math.round(mid)).toUpperCase(),
      "fastest today: " + formatDuration(fastest));
  }
}

/* ---------- chart helpers ---------- */

const CH = { w: 320, h: 150, left: 24, right: 6, top: 10, bottom: 20 };

function chartFrame(inner) {
  return '<svg viewBox="0 0 ' + CH.w + " " + CH.h + '" role="img">' + inner + "</svg>";
}

/** A round-ish upper bound, so the axis reads 0 / 5 / 10 rather than 0 / 7. */
function niceMax(value) {
  if (value <= 5) return 5;
  if (value <= 10) return 10;
  return Math.ceil(value / 10) * 10;
}

function shortDate(key) {
  const parts = key.split("-");
  return parts.length === 3 ? parts[2] + "/" + parts[1] : key;
}

/** Date labels at both ends and the middle — any more and they collide. */
function xLabels(dates, x) {
  const picks = dates.length <= 2 ? dates.map(function (_, i) { return i; })
                                  : [0, Math.floor(dates.length / 2), dates.length - 1];
  return picks.map(function (i) {
    const anchor = i === 0 ? "start" : (i === dates.length - 1 ? "end" : "middle");
    return '<text class="ch-label" x="' + x(i) + '" y="' + (CH.h - 6) +
           '" text-anchor="' + anchor + '">' + shortDate(dates[i]) + "</text>";
  }).join("");
}

function renderPlayersChart() {
  const el = document.getElementById("chart-players");
  const map = pointsByDate();
  const dates = recentDates(map, rangeDays);

  if (dates.length === 0) {
    el.innerHTML = '<p class="chart-empty">No plays recorded yet.</p>';
    return;
  }

  const counts = dates.map(function (d) { return map[d].length; });
  const top = niceMax(Math.max.apply(null, counts));
  const plotW = CH.w - CH.left - CH.right;
  const plotH = CH.h - CH.top - CH.bottom;
  const step = plotW / dates.length;
  const barW = Math.max(2, Math.min(step * 0.68, 22));

  let svg = "";
  [0, 0.5, 1].forEach(function (f) {
    const y = CH.top + plotH * (1 - f);
    svg += '<line class="ch-grid" x1="' + CH.left + '" y1="' + y + '" x2="' + (CH.w - CH.right) + '" y2="' + y + '"/>';
    svg += '<text class="ch-val" x="' + (CH.left - 4) + '" y="' + (y + 2.5) + '" text-anchor="end">' +
           Math.round(top * f) + "</text>";
  });

  dates.forEach(function (date, i) {
    const value = map[date].length;
    const barH = top === 0 ? 0 : (value / top) * plotH;
    const x = CH.left + step * i + (step - barW) / 2;
    svg += '<rect class="ch-bar" x="' + x.toFixed(1) + '" y="' + (CH.top + plotH - barH).toFixed(1) +
           '" width="' + barW.toFixed(1) + '" height="' + Math.max(barH, value > 0 ? 1.5 : 0).toFixed(1) +
           '" rx="1.5"><title>' + date + ": " + value + " player" + (value === 1 ? "" : "s") + "</title></rect>";
  });

  svg += '<line class="ch-axis" x1="' + CH.left + '" y1="' + (CH.top + plotH) +
         '" x2="' + (CH.w - CH.right) + '" y2="' + (CH.top + plotH) + '"/>';
  svg += xLabels(dates, function (i) { return CH.left + step * i + step / 2; });

  const total = counts.reduce(function (a, b) { return a + b; }, 0);
  el.innerHTML = chartFrame(svg) +
    '<p class="chart-sub" style="margin:10px 0 0">' + total + " finishes over " + dates.length +
    " day" + (dates.length === 1 ? "" : "s") + " · busiest " + Math.max.apply(null, counts) + " in a day.</p>";
}

function renderDifficultyChart() {
  const el = document.getElementById("chart-difficulty");
  const map = pointsByDate();
  const dates = recentDates(map, rangeDays).filter(function (d) { return maxPointsByDate[d]; });

  if (dates.length < 2) {
    el.innerHTML = '<p class="chart-empty">Needs at least two days that are also in the Sheet. ' +
      (Object.keys(maxPointsByDate).length === 0 ? "The Sheet hasn\u2019t loaded yet." : "") + "</p>";
    return;
  }

  const pcts = dates.map(function (d) {
    return (mean(map[d]) / maxPointsByDate[d]) * 100;
  });
  const plotW = CH.w - CH.left - CH.right;
  const plotH = CH.h - CH.top - CH.bottom;
  const x = function (i) { return CH.left + (plotW / Math.max(1, dates.length - 1)) * i; };
  const y = function (p) { return CH.top + plotH * (1 - Math.max(0, Math.min(100, p)) / 100); };

  let svg = "";
  [0, 50, 100].forEach(function (p) {
    svg += '<line class="ch-grid" x1="' + CH.left + '" y1="' + y(p) + '" x2="' + (CH.w - CH.right) + '" y2="' + y(p) + '"/>';
    svg += '<text class="ch-val" x="' + (CH.left - 4) + '" y="' + (y(p) + 2.5) + '" text-anchor="end">' + p + "</text>";
  });

  svg += '<polyline class="ch-line" points="' +
    pcts.map(function (p, i) { return x(i).toFixed(1) + "," + y(p).toFixed(1); }).join(" ") + '"/>';

  pcts.forEach(function (p, i) {
    svg += '<circle class="ch-dot" cx="' + x(i).toFixed(1) + '" cy="' + y(p).toFixed(1) + '" r="2.2">' +
           "<title>" + dates[i] + ": " + Math.round(p) + "% (" + mean(map[dates[i]]).toFixed(1) +
           " of " + maxPointsByDate[dates[i]] + ")</title></circle>";
  });

  svg += xLabels(dates, x);

  const avg = mean(pcts);
  const hardest = dates[pcts.indexOf(Math.min.apply(null, pcts))];
  el.innerHTML = chartFrame(svg) +
    '<p class="chart-sub" style="margin:10px 0 0">Average ' + Math.round(avg) +
    "% · hardest day " + hardest + " at " + Math.round(Math.min.apply(null, pcts)) + "%.</p>";
}

function renderSpreadChart() {
  const el = document.getElementById("chart-spread");
  const maxToday = maxPointsByDate[todayKey()] || null;

  if (todaysRows.length === 0) {
    el.innerHTML = '<p class="chart-empty">Nobody has played today yet.</p>';
    return;
  }

  // --- part one: how players did overall -------------------------------
  let full = 0, part = 0, none = 0;
  todaysRows.forEach(function (row) {
    const points = row.points || 0;
    if (maxToday && points >= maxToday) full++;
    else if (points > 0) part++;
    else none++;
  });

  const rows = [
    { label: maxToday ? "FULL MARKS" : "TOP SCORE", value: full, cls: "seg--right" },
    { label: "PARTIAL", value: part, cls: "seg--partial" },
    { label: "NOTHING", value: none, cls: "seg--wrong" }
  ];
  const total = todaysRows.length;
  let html = '<div style="margin-bottom:6px">' + horizontalBars(rows, total) + "</div>";

  // --- part two: question by question ----------------------------------
  const withMarks = todaysRows.filter(function (r) { return Array.isArray(r.outcomes) && r.outcomes.length; });
  html += '<p class="chart-title" style="margin:18px 0 8px">BY QUESTION</p>';

  if (withMarks.length === 0) {
    html += '<p class="chart-empty" style="padding:4px 0">Per-question results are recorded from now on. ' +
            "They'll appear here once someone finishes a run.</p>";
  } else {
    const count = Math.max.apply(null, withMarks.map(function (r) { return r.outcomes.length; }));
    for (let q = 0; q < count; q++) {
      const marks = withMarks.map(function (r) { return r.outcomes[q]; }).filter(Boolean);
      const right = marks.filter(function (m) { return m === "right"; }).length;
      const partial = marks.filter(function (m) { return m === "partial"; }).length;
      const wrong = marks.filter(function (m) { return m === "wrong"; }).length;
      html += '<p class="chart-sub" style="margin:0 0 4px">QUESTION 0' + (q + 1) + " &middot; " +
              (marks.length ? Math.round((right / marks.length) * 100) : 0) + "% fully correct</p>";
      html += '<div style="margin-bottom:10px">' + horizontalBars([
        { label: "RIGHT", value: right, cls: "seg--right" },
        { label: "PART", value: partial, cls: "seg--partial" },
        { label: "WRONG", value: wrong, cls: "seg--wrong" }
      ], marks.length) + "</div>";
    }
    if (withMarks.length < todaysRows.length) {
      html += '<p class="chart-sub" style="margin:8px 0 0">Based on ' + withMarks.length +
              " of " + todaysRows.length + " runs — the rest finished before this was switched on.</p>";
    }
  }

  html += '<div class="legend">' +
    '<span><i style="background:var(--ok-ink)"></i>right</span>' +
    '<span><i style="background:var(--warn-ink)"></i>partly right</span>' +
    '<span><i style="background:var(--bad-ink)"></i>wrong</span></div>';

  el.innerHTML = html;
}

/** A small stack of labelled horizontal bars, each a share of `total`. */
function horizontalBars(rows, total) {
  const W = 320, barH = 15, gap = 7, labelW = 74, valueW = 34;
  const height = rows.length * (barH + gap);
  let svg = "";

  rows.forEach(function (row, i) {
    const y = i * (barH + gap);
    const span = W - labelW - valueW;
    const width = total > 0 ? (row.value / total) * span : 0;
    svg += '<text class="ch-label" x="0" y="' + (y + barH / 2 + 2.5) + '">' + row.label + "</text>";
    svg += '<rect class="seg--none" x="' + labelW + '" y="' + y + '" width="' + span +
           '" height="' + barH + '" rx="2" opacity="0.35"/>';
    if (width > 0) {
      svg += '<rect class="' + row.cls + '" x="' + labelW + '" y="' + y + '" width="' + width.toFixed(1) +
             '" height="' + barH + '" rx="2"/>';
    }
    svg += '<text class="ch-val" x="' + W + '" y="' + (y + barH / 2 + 2.5) + '" text-anchor="end">' +
           row.value + (total > 0 ? " (" + Math.round((row.value / total) * 100) + "%)" : "") + "</text>";
  });

  return '<svg viewBox="0 0 ' + W + " " + height + '" role="img">' + svg + "</svg>";
}

function selectRange(days) {
  rangeDays = days;
  document.querySelectorAll("#range-chips .chip").forEach(function (chip) {
    chip.classList.toggle("is-on", Number(chip.dataset.range) === days);
  });
  renderPlayersChart();
  renderDifficultyChart();
}


/* =========================================================================
   SMALL HELPERS
   ========================================================================= */

function banner(kind, text) {
  return '<div class="banner banner--' + kind + '">' + escapeHtml(text) + "</div>";
}

/** Escapes text before it's dropped into innerHTML — question text, sheet
 *  errors and player names all ultimately come from outside this page. */
function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = String(value);
  return div.innerHTML;
}


/* =========================================================================
   START-UP
   ========================================================================= */

function initAdmin() {
  startTheme();
  document.getElementById("gate-form").addEventListener("submit", handleGateSubmit);
  document.getElementById("btn-signout").addEventListener("click", signOut);
  document.getElementById("btn-theme").addEventListener("click", toggleTheme);
  document.getElementById("btn-refetch").addEventListener("click", fetchAndRenderSheet);
  document.getElementById("btn-reset").addEventListener("click", resetTodaysScores);
  document.getElementById("btn-export").addEventListener("click", exportTodaysResults);
  document.getElementById("confirm-cancel").addEventListener("click", closeConfirm);
  document.getElementById("confirm-ok").addEventListener("click", runConfirmedAction);

  document.querySelectorAll("#board-chips .chip").forEach(function (chip) {
    chip.addEventListener("click", function () { selectBoard(chip.dataset.board); });
  });
  document.querySelectorAll("#range-chips .chip").forEach(function (chip) {
    chip.addEventListener("click", function () { selectRange(Number(chip.dataset.range)); });
  });

  document.getElementById("qpreview-close").addEventListener("click", closeQuestionPreview);
  document.getElementById("qpreview-overlay").addEventListener("click", function (event) {
    if (event.target === event.currentTarget) closeQuestionPreview();
  });
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    closeQuestionPreview();
    closeConfirm();
  });

  if (isUnlocked()) {
    showPanel();
  } else {
    document.getElementById("gate-password").focus();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAdmin);
} else {
  initAdmin();
}
