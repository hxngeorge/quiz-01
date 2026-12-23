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

function openConfirm(title, sub, onConfirm, okLabel) {
  document.getElementById("confirm-title").textContent = title;
  document.getElementById("confirm-sub").textContent = sub;
  document.getElementById("confirm-ok").textContent = okLabel || "REMOVE";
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
   tomorrow's row ready? Today's questions can be opened one at a
   time in a preview that looks like the game, so a mistake is caught
   before anyone plays it.
   ========================================================================= */

let sheetRows = [];          // yesterday / today / tomorrow, parsed
let todaysQuestions = null;  // the questions players see today, if any
let allSheetDays = [];       // every dated row in the Sheet: {date, status, ok}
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
  for (let n = 1; n <= QUESTIONS_PER_DAY; n++) {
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
  allSheetDays = [];
  rawRows.forEach(function (row) {
    if (cellText(row.date) === "") return;
    const date = normalizeSheetDate(row.date);
    const points = rowMaxPoints(row);
    if (points > 0) maxPointsByDate[date] = points;

    // Every dated row, not just the handful shown below — the "quizzes
    // published" count needs the whole history.
    let ok = true;
    try { buildQuestionsFromRow(row); } catch (err) { ok = false; }
    allSheetDays.push({ date: date, status: cellText(row.status).toLowerCase(), ok: ok });
  });

  const today = todayKey();
  const tomorrow = dateKeyOffset(1);

  // Tomorrow, plus every day the day picker can reach, so a past day can be
  // previewed exactly as its players saw it.
  const relativeLabel = { [tomorrow]: "TOMORROW" };
  pickableDays().forEach(function (date) { relativeLabel[date] = dayChipLabel(date); });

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

/**
 * The questions for whichever day the picker is on — today by default, so
 * the preview always shows exactly what that day's players were asked.
 */
function questionsForSelectedDay() {
  if (isToday(selectedDay)) return todaysQuestions;
  const row = sheetRows.find(function (r) { return r.date === selectedDay; });
  return row && row.ok ? row.questions : null;
}

/** One button per question — the questions themselves stay behind a click. */
function renderTodaysQuestionList() {
  const list = document.getElementById("today-questions");
  const label = document.getElementById("questions-label");
  const questions = questionsForSelectedDay();
  list.innerHTML = "";

  if (label) {
    label.innerHTML = "&#9622; " + (isToday(selectedDay) ? "LIVE TODAY" : dayChipLabel(selectedDay)) +
                      " &mdash; TAP TO PREVIEW";
  }

  if (!questions) {
    list.innerHTML = '<p class="muted" style="font-size:16px">' +
      (isToday(selectedDay) ? "Nothing to preview yet."
                            : "No readable Sheet row for " + selectedDay + ".") + "</p>";
    return;
  }

  questions.forEach(function (question, i) {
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
  const questions = questionsForSelectedDay();
  const question = questions && questions[index];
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

  html += '<p class="qp-foot">Question ' + (index + 1) + " of " + questions.length +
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

const scoreCache = {};   // date → that day's score documents

async function readDayScores(date) {
  const { collection, getDocs } = firebase.fns;
  const snapshot = await getDocs(collection(firebase.db, "daily", date, "scores"));
  const rows = snapshot.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
  scoreCache[date] = rows;
  return rows;
}

/** The same read, but happy to reuse what's already been fetched. */
async function readDayScoresCached(date) {
  if (scoreCache[date]) return scoreCache[date];
  try {
    return await readDayScores(date);
  } catch (err) {
    console.warn("SideQues admin — couldn't read scores for " + date + ".", err);
    scoreCache[date] = [];
    return scoreCache[date];
  }
}

/**
 * The guest runs recorded for one day. These are anonymous — points, time
 * and per-question marks, with no name, no account and nothing that
 * identifies anybody. They feed the analytics only; the leaderboard still
 * lists signed-in players alone.
 *
 * Reads are cached, and days before guests were ever recorded are skipped
 * rather than queried, so the charts don't pay for 40 empty lookups.
 */
const RUNS_SINCE = "2026-12-22";   // the day run tracking was switched on
const runCache = {};               // date → array of run records

async function readDayRuns(date) {
  if (date < RUNS_SINCE) return [];
  if (runCache[date]) return runCache[date];
  try {
    const { collection, getDocs } = firebase.fns;
    const snapshot = await getDocs(collection(firebase.db, "daily", date, "runs"));
    runCache[date] = snapshot.docs.map(function (d) {
      return Object.assign({ device: d.id }, d.data());
    });
  } catch (err) {
    console.warn("SideQues admin — couldn't read runs for " + date + ".", err);
    runCache[date] = [];
  }
  return runCache[date];
}

/* --- small readers over the run records ------------------------------- */

function completedRuns(runs)  { return runs.filter(function (r) { return r.completed; }); }
function abandonedRuns(runs)  { return runs.filter(function (r) { return !r.completed; }); }
function guestRuns(runs)      { return runs.filter(function (r) { return !r.signed_in; }); }

/** Questions answered across a day's runs, finished or not. */
function answeredCount(runs) {
  return runs.reduce(function (sum, r) { return sum + (Number(r.answered) || 0); }, 0);
}

async function readAllTimeWithIds() {
  const { collection, getDocs } = firebase.fns;
  const snapshot = await getDocs(collection(firebase.db, "alltime"));
  return snapshot.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
}

async function deleteDayScore(date, id) {
  const { doc, deleteDoc } = firebase.fns;
  await deleteDoc(doc(firebase.db, "daily", date, "scores", id));
}

async function deleteAllTimeScore(id) {
  const { doc, deleteDoc } = firebase.fns;
  await deleteDoc(doc(firebase.db, "alltime", id));
}

let dayRows = [];        // the chosen day's signed-in scores, best first
let dayRuns = [];        // the chosen day's anonymous run records
let allTimeRows = [];    // every player's running total, best first
let boardMode = "today";

/**
 * Which day the day-scoped parts of the page are showing. Everything with
 * a single day behind it — the middle two KPIs, the score spread, the
 * leaderboard's first tab, the export, the question preview — follows
 * this. The charts that run across days have their own range chips.
 */
let selectedDay = todayKey();

/** The last eight quiz days: today and the seven before it, newest first. */
function pickableDays() {
  const days = [];
  const start = new Date(todayKey() + "T00:00:00Z");
  for (let i = 0; i < 8; i++) {
    const d = new Date(start.getTime() - i * 86400000);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

function isToday(date) { return date === todayKey(); }

/**
 * Two pages behind one masthead. The day selector sits above both,
 * because it means the same thing on either one.
 */
function selectTab(name) {
  ["analytics", "leaderboard"].forEach(function (key) {
    const tab = document.getElementById("tab-" + key);
    const view = document.getElementById("view-" + key);
    const on = key === name;
    tab.classList.toggle("is-on", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
    view.hidden = !on;
  });
  // The charts are drawn into hidden elements happily enough, but an SVG
  // laid out while hidden can come back the wrong size — so redraw.
  if (name === "analytics") drawAnalytics();
}

/** "TODAY", "YESTERDAY", or "19 DEC" — short enough for a chip. */
function dayChipLabel(date) {
  const days = pickableDays();
  if (date === days[0]) return "TODAY";
  if (date === days[1]) return "YESTERDAY";
  const d = new Date(date + "T00:00:00Z");
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return d.getUTCDate() + " " + months[d.getUTCMonth()];
}

/** The chosen day in words, for headings and confirmation copy. */
function dayInWords(date) {
  if (isToday(date)) return "today";
  const days = pickableDays();
  if (date === days[1]) return "yesterday";
  const label = dayChipLabel(date).split(" ");          // "18 DEC"
  return label[0] + " " + label[1].charAt(0) + label[1].slice(1).toLowerCase();
}

/** "Today", "Yesterday", or "Sun 20 Dec" — the dropdown has room to be clear. */
function dayOptionLabel(date) {
  const days = pickableDays();
  if (date === days[0]) return "Today";
  if (date === days[1]) return "Yesterday";
  const d = new Date(date + "T00:00:00Z");
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return weekdays[d.getUTCDay()] + " " + d.getUTCDate() + " " + months[d.getUTCMonth()];
}

function renderDayChips() {
  const select = document.getElementById("day-select");
  if (!select) return;
  // The leaderboard's first tab is that same day, so it carries the same word.
  const boardChip = document.querySelector('#board-chips [data-board="today"]');
  if (boardChip) boardChip.textContent = dayChipLabel(selectedDay);
  select.innerHTML = pickableDays().map(function (date) {
    return '<option value="' + date + '"' + (date === selectedDay ? " selected" : "") +
      ">" + dayOptionLabel(date) + "</option>";
  }).join("");
}

async function selectDay(date) {
  if (date === selectedDay) return;
  selectedDay = date;
  renderDayChips();
  await loadBoards();
  renderTodaysQuestionList();
}

/** Reads the chosen day and the all-time board, then draws everything. */
async function loadBoards() {
  document.getElementById("board-wrap").hidden = false;

  const [scores, allTime, runs] = await Promise.all([
    readDayScores(selectedDay),
    readAllTimeWithIds(),
    readDayRuns(selectedDay)
  ]);

  dayRuns = runs;
  dayRows = sortToday(scores);
  allTimeRows = allTime.sort(function (a, b) {
    return (b.total_points || 0) - (a.total_points || 0);
  });

  // Resetting a past day would quietly destroy history that nothing else
  // can rebuild, so that button only ever acts on today.
  const reset = document.getElementById("btn-reset");
  reset.disabled = !isToday(selectedDay);
  reset.title = isToday(selectedDay)
    ? "Delete every score recorded today"
    : "Only today's scores can be reset";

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
    empty.textContent = "Nobody played " + dayInWords(selectedDay) + ".";
    empty.hidden = dayRows.length > 0;

    dayRows.forEach(function (row, i) {
      const tr = document.createElement("tr");
      tr.innerHTML =
        "<td>" + rankBadge(i + 1) + "</td>" +
        "<td>" + escapeHtml(row.name) + "</td>" +
        '<td class="num">' + row.points + "</td>" +
        '<td class="num">' + escapeHtml(row.time_display || "") + "</td>" +
        '<td class="num">' + outcomeDots(row.outcomes) + "</td>" +
        '<td><button class="tiny" data-remove="' + escapeHtml(row.id) + '" ' +
        'title="Remove just this player\u2019s score for this day">Remove</button></td>';
      body.appendChild(tr);
    });

    body.querySelectorAll("[data-remove]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const row = dayRows.find(function (r) { return r.id === btn.dataset.remove; });
        if (!row) return;
        const day = selectedDay;
        openConfirm(
          "REMOVE THIS SCORE?",
          row.name + "'s score for " + dayInWords(day) + " will be deleted. This cannot be undone.",
          async function () {
            btn.disabled = true;
            await deleteDayScore(day, row.id);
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

/** A run's questions at a glance, in the same marks the share card uses. */
function outcomeDots(outcomes) {
  if (!Array.isArray(outcomes) || outcomes.length === 0) return '<span class="muted">—</span>';
  const mark = { right: "&#9733;", partial: "&#9678;", wrong: "&#9679;", skipped: "&#9675;" };
  const tone = { right: "var(--ok-ink)", partial: "var(--warn-ink)", wrong: "var(--bad-ink)", skipped: "var(--dim)" };
  return outcomes.map(function (o) {
    return '<span style="color:' + (tone[o] || "var(--dim)") + '" title="' + o + '">' +
           (mark[o] || "?") + "</span>";
  }).join(" ");
}

function selectBoard(mode) {
  boardMode = mode;
  // ---- tabs ----
  document.getElementById("tab-analytics").addEventListener("click", function () { selectTab("analytics"); });
  document.getElementById("tab-leaderboard").addEventListener("click", function () { selectTab("leaderboard"); });

  // The day options are built from today's date, so they're drawn rather
  // than written out in the HTML.
  renderDayChips();
  document.getElementById("day-select").addEventListener("change", function (event) {
    selectDay(event.target.value);
  });

  document.querySelectorAll("#board-chips .chip").forEach(function (chip) {
    chip.classList.toggle("is-on", chip.dataset.board === mode);
  });
  renderBoard();
}

function resetTodaysScores() {
  // Deliberately pinned to today, whatever day is being viewed. Past days
  // are history, and nothing on this page could put them back.
  if (!isToday(selectedDay)) {
    openConfirm("ONLY TODAY CAN BE RESET",
      "You're looking at " + dayInWords(selectedDay) + ". Past days are left alone \u2014 " +
      "switch back to TODAY to reset.", function () {}, "OK");
    return;
  }
  if (dayRows.length === 0) {
    openConfirm("NOTHING TO RESET", "Nobody has played today yet.", function () {}, "OK");
    return;
  }
  openConfirm(
    "RESET TODAY'S SCORES?",
    "This permanently deletes all " + dayRows.length + " of today's scores. " +
      "It cannot be undone, and there is no backup. All-time totals are left untouched, " +
      "so players keep their running points and streaks.",
    async function () {
      const btn = document.getElementById("btn-reset");
      btn.disabled = true;
      try {
        for (const row of dayRows) {
          await deleteDayScore(todayKey(), row.id);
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
    header = "rank,name,points,time_seconds,time,q1,q2,q3,q4,q5\n";
    lines = dayRows.map(function (row, i) {
      const o = Array.isArray(row.outcomes) ? row.outcomes : [];
      return [i + 1, csvField(row.name), row.points, row.time_seconds || "",
              csvField(row.time_display || ""), o[0] || "", o[1] || "", o[2] || "", o[3] || "", o[4] || ""].join(",");
    });
    filename = "sideques_" + selectedDay + ".csv";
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

/**
 * date → every score recorded that day: signed-in players from their
 * all-time history, plus any guest runs already read for that day.
 *
 * Guests belong here. They played the same quiz on the same day, and
 * leaving them out would make the charts describe only half the room.
 * They still never reach the leaderboard \u2014 there is no name to put on it.
 */
function pointsByDate() {
  const map = {};
  allTimeRows.forEach(function (player) {
    (player.history || []).forEach(function (entry) {
      if (!entry || !entry.date) return;
      (map[entry.date] = map[entry.date] || []).push(Number(entry.points) || 0);
    });
  });
  Object.keys(runCache).forEach(function (date) {
    completedRuns(guestRuns(runCache[date])).forEach(function (run) {
      (map[date] = map[date] || []).push(Number(run.points) || 0);
    });
  });
  return map;
}

/** date → how many of that day's finishers were guests. */
function guestCountByDate() {
  const counts = {};
  Object.keys(runCache).forEach(function (date) {
    counts[date] = completedRuns(guestRuns(runCache[date])).length;
  });
  return counts;
}

/** The dates the charts are currently drawing, oldest first. */
function chartDates() {
  const map = pointsByDate();
  return Object.keys(map).sort().slice(-rangeDays);
}

/** Every finished run of a day, signed-in and guest alike. */
function dayFinishedRuns() {
  // Signed-in finishers come from `scores`, which carries their names;
  // the run records cover the guests, who have none.
  return dayRows.concat(completedRuns(guestRuns(dayRuns)));
}

/**
 * Makes sure the guest runs for every day the charts are about to draw
 * have been read. Days before guests were recorded are skipped outright,
 * so in practice this is a handful of lookups at most.
 */
async function ensureRunsForRange() {
  const map = {};
  allTimeRows.forEach(function (player) {
    (player.history || []).forEach(function (entry) {
      if (entry && entry.date) map[entry.date] = true;
    });
  });
  const inRange = Object.keys(map).sort().slice(-rangeDays).concat(pickableDays());

  const runDates = inRange.filter(function (d) { return d >= RUNS_SINCE && !runCache[d]; });
  // Finish times for past days live on the score documents — the all-time
  // history keeps points but not seconds — so those days are read too.
  const scoreDates = inRange.filter(function (d) { return !scoreCache[d]; });

  if (runDates.length === 0 && scoreDates.length === 0) return false;
  await Promise.all(runDates.map(readDayRuns).concat(scoreDates.map(readDayScoresCached)));
  return true;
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

  drawAnalytics();

  // Any guest days the charts need but haven't read yet are fetched in the
  // background; the charts are redrawn only if that actually added something.
  ensureRunsForRange().then(function (added) {
    if (added) drawAnalytics();
  });
}

function drawAnalytics() {
  renderKpis();
  renderFunnelChart();
  renderDropoffChart();
  renderBandsChart();
  renderTimeChart();
  renderPlayersChart();
  renderDifficultyChart();
  renderSpreadChart();
}

/** A short line explaining that a chart only has data from the day tracking began. */
function sinceTrackingNote() {
  return '<p class="chart-empty">Nothing recorded yet. This is measured from ' +
         prettyDate(RUNS_SINCE) + ', when run tracking was switched on \u2014 ' +
         "it fills in as people play.</p>";
}

/**
 * Started versus completed, day by day. The pale bar is every run opened,
 * the solid bar the ones that reached the results screen; the gap between
 * them is the drop-off.
 */
function renderFunnelChart() {
  const el = document.getElementById("chart-funnel");
  const dates = Object.keys(runCache).sort().slice(-rangeDays)
    .filter(function (d) { return runCache[d].length > 0; });

  if (dates.length === 0) { el.innerHTML = sinceTrackingNote(); return; }

  const starts = dates.map(function (d) { return runCache[d].length; });
  const dones = dates.map(function (d) { return completedRuns(runCache[d]).length; });
  const top = niceMax(Math.max.apply(null, starts));
  const plotW = CH.w - CH.left - CH.right;
  const plotH = CH.h - CH.top - CH.bottom;
  const step = plotW / dates.length;
  const barW = Math.max(3, Math.min(step * 0.68, 22));

  let svg = "";
  [0, 0.5, 1].forEach(function (f) {
    const y = CH.top + plotH * (1 - f);
    svg += '<line class="ch-grid" x1="' + CH.left + '" y1="' + y + '" x2="' + (CH.w - CH.right) + '" y2="' + y + '"/>';
    svg += '<text class="ch-val" x="' + (CH.left - 4) + '" y="' + (y + 2.5) +
           '" text-anchor="end">' + Math.round(top * f) + "</text>";
  });

  dates.forEach(function (date, i) {
    const x = CH.left + step * i + (step - barW) / 2;
    const hS = top === 0 ? 0 : (starts[i] / top) * plotH;
    const hD = top === 0 ? 0 : (dones[i] / top) * plotH;
    const pct = starts[i] ? Math.round((dones[i] / starts[i]) * 100) : 0;
    svg += '<rect class="ch-bar" opacity="0.28" x="' + x.toFixed(1) + '" y="' +
           (CH.top + plotH - hS).toFixed(1) + '" width="' + barW.toFixed(1) +
           '" height="' + Math.max(hS, 1.5).toFixed(1) + '" rx="1.5"/>';
    svg += '<rect class="ch-bar" x="' + x.toFixed(1) + '" y="' + (CH.top + plotH - hD).toFixed(1) +
           '" width="' + barW.toFixed(1) + '" height="' + Math.max(hD, dones[i] > 0 ? 1.5 : 0).toFixed(1) +
           '" rx="1.5"><title>' + date + ": " + dones[i] + " of " + starts[i] +
           " finished (" + pct + "%)</title></rect>";
  });

  svg += '<line class="ch-axis" x1="' + CH.left + '" y1="' + (CH.top + plotH) +
         '" x2="' + (CH.w - CH.right) + '" y2="' + (CH.top + plotH) + '"/>';
  svg += xLabels(dates, function (i) { return CH.left + step * i + step / 2; });

  const totalStart = starts.reduce(function (a, b) { return a + b; }, 0);
  const totalDone = dones.reduce(function (a, b) { return a + b; }, 0);
  const rate = totalStart ? Math.round((totalDone / totalStart) * 100) : 0;
  el.innerHTML = chartFrame(svg) +
    '<p class="chart-sub" style="margin:10px 0 0">' + totalDone + " of " + totalStart +
    " runs completed \u2014 <strong>" + rate + "%</strong>.</p>" +
    '<div class="legend"><span><i style="background:var(--accent);opacity:0.28"></i>started</span>' +
    '<span><i style="background:var(--accent)"></i>completed</span></div>';
}

/**
 * Where abandoned runs stopped. "Opened, never answered" is a different
 * problem from "gave up on question 3", and the fix differs too.
 */
function renderDropoffChart() {
  const el = document.getElementById("chart-dropoff");
  const title = document.getElementById("dropoff-title");
  const sub = document.getElementById("dropoff-sub");
  if (title) title.textContent = "WHERE PEOPLE STOP \u2014 " + dayChipLabel(selectedDay);
  if (sub) sub.textContent = "Runs opened " + dayInWords(selectedDay) +
    " that never reached the results screen.";

  if (dayRuns.length === 0) { el.innerHTML = sinceTrackingNote(); return; }

  const quit = abandonedRuns(dayRuns);
  if (quit.length === 0) {
    el.innerHTML = '<p class="chart-empty">Everybody who started ' + dayInWords(selectedDay) +
      " finished. " + dayRuns.length + " run" + (dayRuns.length === 1 ? "" : "s") + ", no drop-offs.</p>";
    return;
  }

  // One bucket per "answered N questions and stopped".
  const mostQuestions = Math.max(1, Math.max.apply(null,
    dayRuns.map(function (r) { return Number(r.answered) || 0; })));
  const buckets = [];
  for (let n = 0; n <= mostQuestions; n++) {
    const count = quit.filter(function (r) { return (Number(r.answered) || 0) === n; }).length;
    buckets.push({
      label: n === 0 ? "NEVER STARTED" : "AFTER Q" + n,
      value: count,
      cls: n === 0 ? "seg--wrong" : (n === mostQuestions ? "seg--partial" : "seg--wrong")
    });
  }

  const pct = Math.round((quit.length / dayRuns.length) * 100);
  el.innerHTML = horizontalBars(buckets, quit.length) +
    '<p class="chart-sub" style="margin:10px 0 0"><strong>' + quit.length + "</strong> of " +
    dayRuns.length + " run" + (dayRuns.length === 1 ? "" : "s") + " abandoned (" + pct + "%).</p>";
}

/**
 * How finished runs split across the points on offer. Measured as a share
 * of that day's maximum, because the maximum isn't the same every day —
 * on a 30-point day the three bands are 0–10, 11–20 and 21–30.
 */
function renderBandsChart() {
  const el = document.getElementById("chart-bands");
  const sub = document.getElementById("bands-sub");
  const dates = chartDates().filter(function (d) { return maxPointsByDate[d]; });

  const map = pointsByDate();
  const bands = [0, 0, 0];
  let counted = 0;
  dates.forEach(function (date) {
    const max = maxPointsByDate[date];
    (map[date] || []).forEach(function (points) {
      const share = (points / max) * 100;
      if (share <= 33) bands[0]++;
      else if (share <= 66) bands[1]++;
      else bands[2]++;
      counted++;
    });
  });

  if (counted === 0) {
    el.innerHTML = '<p class="chart-empty">No finished runs on days that are also in the Sheet.</p>';
    return;
  }

  // When every day in view was worth the same, the bands can be named in
  // real points rather than percentages — much easier to read.
  const maxes = dates.map(function (d) { return maxPointsByDate[d]; });
  const sameMax = maxes.every(function (m) { return m === maxes[0]; }) ? maxes[0] : null;
  const label = function (loPct, hiPct) {
    if (!sameMax) return loPct + "\u2013" + hiPct + "%";
    const lo = Math.ceil((loPct / 100) * sameMax);
    const hi = Math.floor((hiPct / 100) * sameMax);
    return lo + "\u2013" + hi + " PTS";
  };

  if (sub) {
    sub.textContent = sameMax
      ? "Finished runs by points scored, over the last " + dates.length + " quiz days."
      : "Finished runs by share of the points on offer \u2014 the daily maximum varies.";
  }

  el.innerHTML = horizontalBars([
    { label: label(0, 33), value: bands[0], cls: "seg--wrong" },
    { label: label(34, 66), value: bands[1], cls: "seg--partial" },
    { label: label(67, 100), value: bands[2], cls: "seg--right" }
  ], counted) +
    '<p class="chart-sub" style="margin:10px 0 0">' + counted + " finished run" +
    (counted === 1 ? "" : "s") + " over " + dates.length + " day" +
    (dates.length === 1 ? "" : "s") + ".</p>";
}

/** Median minutes to finish, day by day. */
function renderTimeChart() {
  const el = document.getElementById("chart-time");
  const byDate = secondsByDate();
  const dates = Object.keys(byDate).sort().slice(-rangeDays);

  if (dates.length < 2) {
    el.innerHTML = '<p class="chart-empty">Needs at least two days with finish times recorded.</p>';
    return;
  }

  const mins = dates.map(function (d) { return median(byDate[d]) / 60; });
  const top = Math.max(1, Math.ceil(Math.max.apply(null, mins)));
  const plotW = CH.w - CH.left - CH.right;
  const plotH = CH.h - CH.top - CH.bottom;
  const x = function (i) { return CH.left + (plotW / Math.max(1, dates.length - 1)) * i; };
  const y = function (m) { return CH.top + plotH * (1 - Math.max(0, Math.min(top, m)) / top); };

  let svg = "";
  [0, top / 2, top].forEach(function (m) {
    svg += '<line class="ch-grid" x1="' + CH.left + '" y1="' + y(m) + '" x2="' + (CH.w - CH.right) +
           '" y2="' + y(m) + '"/>';
    svg += '<text class="ch-val" x="' + (CH.left - 4) + '" y="' + (y(m) + 2.5) +
           '" text-anchor="end">' + (m === Math.round(m) ? m : m.toFixed(1)) + "m</text>";
  });

  svg += '<polyline class="ch-line" points="' +
    mins.map(function (m, i) { return x(i).toFixed(1) + "," + y(m).toFixed(1); }).join(" ") + '"/>';
  mins.forEach(function (m, i) {
    svg += '<circle class="ch-dot" cx="' + x(i).toFixed(1) + '" cy="' + y(m).toFixed(1) + '" r="2.2">' +
           "<title>" + dates[i] + ": " + formatDuration(Math.round(median(byDate[dates[i]]))) +
           " (" + byDate[dates[i]].length + " run" + (byDate[dates[i]].length === 1 ? "" : "s") +
           ")</title></circle>";
  });
  svg += xLabels(dates, x);

  const all = dates.reduce(function (acc, d) { return acc.concat(byDate[d]); }, []);
  const fastest = Math.min.apply(null, all);
  el.innerHTML = chartFrame(svg) +
    '<p class="chart-sub" style="margin:10px 0 0">Typically ' +
    formatDuration(Math.round(median(all))) + " \u00b7 quickest " + formatDuration(fastest) + ".</p>";
}

/**
 * date → every finish time recorded that day. Signed-in players' times live
 * on their daily score; guests' on their run record. Days outside the ones
 * already read simply don't appear.
 */
function secondsByDate() {
  const byDate = {};
  const add = function (date, value) {
    const seconds = Number(value);
    if (!isNaN(seconds) && seconds > 0) (byDate[date] = byDate[date] || []).push(seconds);
  };
  // Run records carry the time for everyone, signed in or not, so they're
  // the single source here — mixing in the score documents as well would
  // count the same finish twice.
  Object.keys(runCache).forEach(function (date) {
    completedRuns(runCache[date]).forEach(function (r) { add(date, r.time_seconds); });
  });
  // Days before tracking have no run records at all, but their score
  // documents still carry times, so the chart reaches back properly.
  Object.keys(scoreCache).forEach(function (date) {
    if (byDate[date]) return;   // already covered by run records
    scoreCache[date].forEach(function (r) { add(date, r.time_seconds); });
  });
  return byDate;
}



function setKpiLabel(id, text) {
  const el = document.getElementById("kpi-" + id + "-label");
  if (el) el.textContent = text;
}

function setKpi(id, value, foot) {
  document.getElementById("kpi-" + id).innerHTML = value;
  document.getElementById("kpi-" + id + "-foot").innerHTML = foot || "&nbsp;";
}

function renderKpis() {
  const map = pointsByDate();
  const day = selectedDay;
  const when = dayInWords(day);
  const shortDay = dayChipLabel(day);
  const maxThatDay = maxPointsByDate[day] || null;

  const finished = dayFinishedRuns();
  const started = dayRuns.length;
  const guestsDone = completedRuns(guestRuns(dayRuns)).length;
  const signedInDone = dayRows.length;

  /* 1 — total players ever -------------------------------------------- */
  // Accounts are exact. Guests are counted as distinct devices across the
  // days that have been read, which is every day since tracking began, so
  // the split is honest rather than a guess.
  const guestDevices = {};
  Object.keys(runCache).forEach(function (date) {
    guestRuns(runCache[date]).forEach(function (r) { guestDevices[r.device] = true; });
  });
  const guestEver = Object.keys(guestDevices).length;
  setKpi("total", String(allTimeRows.length + guestEver) +
    ' <span class="kpi__split">(' + allTimeRows.length + " signed in + " +
    guestEver + " guest" + (guestEver === 1 ? "" : "s") + ")</span>",
    allTimeRows.length === 0 && guestEver === 0
      ? "No players yet"
      : "accounts, plus guest devices seen since " + prettyDate(RUNS_SINCE));

  /* 2 — quizzes published so far --------------------------------------- */
  const published = publishedQuizCount();
  if (published === null) {
    setKpi("published", "\u2014", "the Sheet hasn't loaded yet");
  } else {
    setKpi("published", String(published),
      "live days in the Sheet, up to and including today");
  }

  /* 3 — daily active users, against the seven days before --------------- */
  // Everyone who played that day, finished or not. The comparison underneath
  // stays on signed-in finishers, the one figure recorded far enough back
  // to compare against.
  const past = Object.keys(map).sort().filter(function (d) { return d < day; }).slice(-7);
  const average = mean(past.map(function (d) { return map[d].length; }));
  let dauFoot = "no earlier days to compare";
  if (average !== null && average > 0) {
    const diff = signedInDone - average;
    const pct = Math.round((diff / average) * 100);
    const arrow = diff >= 0 ? '<span class="up">&#9650; ' : '<span class="down">&#9660; ';
    dauFoot = arrow + Math.abs(pct) + "%</span> signed in, vs 7-day avg of " + average.toFixed(1);
  }
  // Everyone who played, split into signed in and guest, so the two parts
  // always add up to the total. Run records cover anyone who started,
  // including people who quit; a signed-in player's score document covers
  // anyone who finished. A player can be in both, so the signed-in figure
  // is whichever is larger rather than the sum \u2014 which is exact whenever
  // tracking was live, and still right for a day played before it was.
  const signedInPlayers = Math.max(
    dayRuns.filter(function (r) { return r.signed_in; }).length,
    signedInDone
  );
  const guestPlayers = dayRuns.filter(function (r) { return !r.signed_in; }).length;
  const activeUsers = signedInPlayers + guestPlayers;
  setKpi("dau", String(activeUsers) +
    ' <span class="kpi__split">(' + signedInPlayers + " signed in + " +
    guestPlayers + " guest" + (guestPlayers === 1 ? "" : "s") + ")</span>", dauFoot);
  setKpiLabel("dau", "ACTIVE USERS " + shortDay);

  /* 4 — quizzes completed vs questions answered ------------------------- */
  const answered = answeredCount(dayRuns);
  if (started === 0 && finished.length === 0) {
    setKpi("done", "\u2014", "nobody played " + when);
  } else if (started === 0) {
    setKpi("done", String(finished.length),
      "quizzes completed \u2014 question counts start from " + prettyDate(RUNS_SINCE));
  } else {
    setKpi("done", completedRuns(dayRuns).length +
      ' <span class="kpi__split">of ' + started + " started</span>",
      answered + " question" + (answered === 1 ? "" : "s") + " answered " + when);
  }
  setKpiLabel("done", "COMPLETED " + shortDay);

  /* 5 — average daily score -------------------------------------------- */
  // An average of each day's average, so a single busy day can't dominate.
  const perDay = chartDates().filter(function (d) { return maxPointsByDate[d]; })
    .map(function (d) { return (mean(map[d]) / maxPointsByDate[d]) * 100; });
  const overall = mean(perDay);
  if (overall === null) {
    // No Sheet rows to measure against — fall back to the chosen day's points.
    const avgPoints = mean(finished.map(function (r) { return r.points || 0; }));
    setKpi("score", avgPoints === null ? "\u2014" : avgPoints.toFixed(1) + '<span class="unit"> pts</span>',
      avgPoints === null ? "nobody played " + when : "average on " + shortDay.toLowerCase());
  } else {
    const todayPct = maxThatDay && finished.length
      ? Math.round((mean(finished.map(function (r) { return r.points || 0; })) / maxThatDay) * 100)
      : null;
    setKpi("score", Math.round(overall) + '<span class="unit">%</span>',
      "of the points on offer, across " + perDay.length + " day" + (perDay.length === 1 ? "" : "s") +
      (todayPct === null ? "" : " \u00b7 " + shortDay.toLowerCase() + " " + todayPct + "%"));
  }
}

/** "22 Dec 2026" — for footnotes that need to name a date plainly. */
function prettyDate(key) {
  const d = new Date(key + "T00:00:00Z");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return d.getUTCDate() + " " + months[d.getUTCMonth()] + " " + d.getUTCFullYear();
}

/**
 * How many quizzes have actually gone out: Sheet rows dated today or
 * earlier, marked live, that read without error. Drafts and broken rows
 * never reached a player, so they don't count.
 */
function publishedQuizCount() {
  if (allSheetDays.length === 0) return null;
  const today = todayKey();
  return allSheetDays.filter(function (row) {
    return row.date <= today && row.status === "live" && row.ok;
  }).length;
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

  const guestsPerDay = guestCountByDate();
  dates.forEach(function (date, i) {
    const value = map[date].length;
    const guests = guestsPerDay[date] || 0;
    const barH = top === 0 ? 0 : (value / top) * plotH;
    const x = CH.left + step * i + (step - barW) / 2;
    const note = guests > 0 ? " (" + (value - guests) + " signed in + " + guests + " guest" +
                              (guests === 1 ? "" : "s") + ")" : "";
    svg += '<rect class="ch-bar" x="' + x.toFixed(1) + '" y="' + (CH.top + plotH - barH).toFixed(1) +
           '" width="' + barW.toFixed(1) + '" height="' + Math.max(barH, value > 0 ? 1.5 : 0).toFixed(1) +
           '" rx="1.5"><title>' + date + ": " + value + " player" + (value === 1 ? "" : "s") +
           note + "</title></rect>";
  });

  svg += '<line class="ch-axis" x1="' + CH.left + '" y1="' + (CH.top + plotH) +
         '" x2="' + (CH.w - CH.right) + '" y2="' + (CH.top + plotH) + '"/>';
  svg += xLabels(dates, function (i) { return CH.left + step * i + step / 2; });

  const total = counts.reduce(function (a, b) { return a + b; }, 0);
  const guestTotal = dates.reduce(function (sum, d) { return sum + (guestsPerDay[d] || 0); }, 0);
  const guestNote = guestTotal > 0
    ? " Includes " + guestTotal + " guest run" + (guestTotal === 1 ? "" : "s") + "."
    : "";
  el.innerHTML = chartFrame(svg) +
    '<p class="chart-sub" style="margin:10px 0 0">' + total + " finishes over " + dates.length +
    " day" + (dates.length === 1 ? "" : "s") + " · busiest " + Math.max.apply(null, counts) +
    " in a day." + guestNote + "</p>";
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
  const title = document.getElementById("spread-title");
  const sub = document.getElementById("spread-sub");
  if (title) {
    title.innerHTML = isToday(selectedDay)
      ? "TODAY&rsquo;S SCORE SPREAD"
      : "SCORE SPREAD &mdash; " + dayChipLabel(selectedDay);
  }
  if (sub) {
    sub.textContent = "How " + dayInWords(selectedDay) +
      "\u2019s players did overall, then question by question. Guests included.";
  }
  const maxToday = maxPointsByDate[selectedDay] || null;

  // Guests count here: this chart is about how the quiz landed, not about
  // who gets a place on the board.
  const runs = dayFinishedRuns();

  if (runs.length === 0) {
    el.innerHTML = '<p class="chart-empty">Nobody played ' + dayInWords(selectedDay) + '.</p>';
    return;
  }

  // --- part one: how players did overall -------------------------------
  let full = 0, part = 0, none = 0;
  runs.forEach(function (row) {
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
  const total = runs.length;
  // Two columns on the wide card: overall on the left, the questions on the right
  let html = '<div class="spread__col"><p class="chart-title" style="margin:0 0 8px">OVERALL</p>' +
             horizontalBars(rows, total) + "</div>";
  let foot = "";

  // --- part two: question by question ----------------------------------
  const withMarks = runs.filter(function (r) { return Array.isArray(r.outcomes) && r.outcomes.length; });
  html += '<div class="spread__col"><p class="chart-title" style="margin:0 0 8px">BY QUESTION</p>';

  if (withMarks.length === 0) {
    html += '<p class="chart-empty" style="padding:4px 0">Per-question results are recorded from now on. ' +
            "They'll appear here once someone finishes a run.</p>";
  } else {
    const count = Math.max.apply(null, withMarks.map(function (r) { return r.outcomes.length; }));
    html += '<div class="spread__qs">';
    for (let q = 0; q < count; q++) {
      const marks = withMarks.map(function (r) { return r.outcomes[q]; }).filter(Boolean);
      const right = marks.filter(function (m) { return m === "right"; }).length;
      const partial = marks.filter(function (m) { return m === "partial"; }).length;
      const wrong = marks.filter(function (m) { return m === "wrong"; }).length;
      const skipped = marks.filter(function (m) { return m === "skipped"; }).length;
      html += '<div class="spread__q"><p class="chart-sub" style="margin:0 0 4px">QUESTION 0' + (q + 1) + " &middot; " +
              (marks.length ? Math.round((right / marks.length) * 100) : 0) + "% fully correct</p>" +
              horizontalBars([
        { label: "RIGHT", value: right, cls: "seg--right" },
        { label: "PART", value: partial, cls: "seg--partial" },
        { label: "WRONG", value: wrong, cls: "seg--wrong" },
        { label: "SKIPPED", value: skipped, cls: "seg--none" }
      ], marks.length) + "</div>";
    }
    html += "</div>";
    if (withMarks.length < runs.length) {
      foot += '<p class="chart-sub" style="margin:0">Based on ' + withMarks.length +
              " of " + runs.length + " runs \u2014 the rest finished before this was switched on.</p>";
    }
  }
  html += "</div>";

  html += '<div class="spread__foot">' + foot + '<div class="legend" style="margin-top:0">' +
    '<span><i style="background:var(--ok-ink)"></i>right</span>' +
    '<span><i style="background:var(--warn-ink)"></i>partly right</span>' +
    '<span><i style="background:var(--bad-ink)"></i>wrong</span>' +
    '<span><i style="background:var(--line)"></i>skipped</span></div></div>';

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

  // ---- tabs ----
  document.getElementById("tab-analytics").addEventListener("click", function () { selectTab("analytics"); });
  document.getElementById("tab-leaderboard").addEventListener("click", function () { selectTab("leaderboard"); });

  // The day options are built from today's date, so they're drawn rather
  // than written out in the HTML.
  renderDayChips();
  document.getElementById("day-select").addEventListener("change", function (event) {
    selectDay(event.target.value);
  });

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
