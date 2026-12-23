/* =========================================================================
   SideQues — PLAYER APP LOGIC
   -------------------------------------------------------------------------
   What's working so far (STEPS 2-6, plus picture and multi-part questions):
     • today's date on screen
     • name input with validation
     • sound on/off, remembered between visits
     • 8-bit sound effects (no audio files — the browser makes the sounds)
     • replay blocking: one play per browser per day
     • moving between screens with a quick flash
     • the five questions, the clock, scoring and answer checking
     • results with today's rank, and the leaderboard (sample data for now)

     • Firebase: real scores, live leaderboard and player count
       (optional — without it the game runs on sample players)

     • Google Sheets: the daily questions, with draft preview and a
       built-in fallback quiz

   Still to come:
     STEP 7 → the admin panel (admin.html)
   ========================================================================= */


/* =========================================================================
   SETTINGS
   ========================================================================= */

// Names shorter or longer than this are rejected.
// The most answer parts one typed question can have (e.g. "name the two ...").
const MAX_PARTS = 4;

// Keys used in localStorage (this browser's own small storage).
const KEY_SOUND  = "soundEnabled";
const KEY_PLAYED = "quizPlayed_";   // + today's date, e.g. quizPlayed_2026-11-09
const KEY_SCORE  = "quizScore_";    // + today's date
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;   // the quiz day runs on India time
const KEY_INFO_SEEN = "quizInfoSeen";   // has this device ever closed the "how to play" popup
const KEY_HAS_ACCOUNT = "quizSignedIn"; // has anyone ever signed in on this device (see ensureAuth)
const KEY_DEVICE_ID = "quizDeviceId";   // a random, anonymous id — see RUN TRACKING
const KEY_RUN = "quizRun_";             // + today's date — a run left part-done


/* =========================================================================
   SHARED STATE
   Everything the app needs to remember while it is open.
   ========================================================================= */
const state = {
  playerName: "",      // what the player typed
  soundOn: true,       // set properly by loadSoundPreference()

  questions: [],       // today's five questions
  current: 0,          // which one we're on (0, 1, 2)
  points: 0,           // points so far
  startedAt: 0,        // when question 1 appeared (milliseconds)
  elapsed: 0,          // final time in seconds, once the quiz ends
  tickTimer: null,     // the once-a-second clock update
  declined: [],        // spellings waved away on this question, so a refused
                       // suggestion can't pop straight back up

  myEntry: null,       // this player's line on today's leaderboard
  boardTab: "today",   // which leaderboard tab is open

  authUser: null,      // { uid, name } once signed in with Google, else null
  remoteAlreadyPlayed: false,   // this account already has today's score saved —
                                 // checked against Firestore, not just this device

  // Where today's questions came from:
  //   "live"     a live row in the Google Sheet
  //   "preview"  a draft row, opened by the admin with ?preview=true
  //   "fallback" the built-in sample questions (no Sheet set up, or the
  //              Sheet couldn't be reached)
  //   "none"     the Sheet has nothing playable for today
  quizMode: "fallback",

  imagesPending: null, // while today's pictures are still downloading: a promise
  preloaded: [],       // keeps the downloaded pictures alive in memory
  starting: false,     // true while a quiz is being set up (blocks double starts)

  // A run in progress. These three are what gets written to storage after
  // every move, so a refresh or a quit can put the player back where they
  // were — see THE RUN IN PROGRESS.
  inRun: false,        // a run is under way (not finished, not given up on)
  runPhase: "question",// "question" or "verdict" — which of the two is showing
  runVerdict: null     // enough to redraw the verdict screen, while it's up
};


/* =========================================================================
   THE QUESTIONS
   -------------------------------------------------------------------------
   These sample questions are used until the Google Sheet is connected in
   STEP 6 — and as a safety net if the sheet can't be read.

   Each question has:
     text    — the question
     type    — "text" (they type it) or "mcq" (they pick one of four)
     answers — accepted answers, lower case, for "text" questions
     options — the four choices, for "mcq" questions
     correct — which option is right (0 = A, 1 = B, 2 = C, 3 = D)
     points  — what it's worth
   ========================================================================= */
const FALLBACK_QUESTIONS = [
  {
    text: "What is the capital of France?",
    type: "text",
    answers: ["paris"],
    points: 10
  },
  {
    text: "Which planet is closest to the Sun?",
    type: "mcq",
    options: ["Mercury", "Venus", "Mars", "Jupiter"],
    correct: 0,
    points: 15
  },
  {
    text: "How many sides does a hexagon have?",
    type: "text",
    answers: ["6", "six"],
    points: 20
  },
  {
    text: "Which is the largest ocean on Earth?",
    type: "mcq",
    options: ["Atlantic", "Indian", "Pacific", "Arctic"],
    correct: 2,
    points: 15
  },
  {
    text: "How many legs does a spider have?",
    type: "text",
    answers: ["8", "eight"],
    points: 10
  }
];

/* =========================================================================
   SAMPLE LEADERBOARD DATA
   -------------------------------------------------------------------------
   Stand-ins until Firebase is connected in STEP 5. The player's own run is
   added to today's list when they finish, so ranking can be checked now.
   ========================================================================= */
const MOCK_TODAY = [
  { name: "PIXEL_QUEEN", points: 45, time_seconds: 62,  time_display: "1m 2s" },
  { name: "ARCADE_ANNIE", points: 45, time_seconds: 88, time_display: "1m 28s" },
  { name: "BYTE_ME",     points: 30, time_seconds: 54,  time_display: "0m 54s" },
  { name: "NEON_NIK",    points: 25, time_seconds: 120, time_display: "2m 0s" },
  { name: "GLITCH",      points: 10, time_seconds: 240, time_display: "4m 0s" }
];

// Recent history is made up relative to today, so the weekly tab always has
// something to show in demo mode, whatever day this is opened.
const MOCK_ALLTIME = [
  { name: "PIXEL_QUEEN", total_points: 310, days_played: 9, current_streak: 4, longest_streak: 6,
    history: [
      { date: dateKeyOffset(-5), points: 20 }, { date: dateKeyOffset(-3), points: 35 },
      { date: dateKeyOffset(-1), points: 40 }, { date: dateKeyOffset(0), points: 45 }
    ] },
  { name: "BYTE_ME",     total_points: 240, days_played: 8, current_streak: 1, longest_streak: 5,
    history: [
      { date: dateKeyOffset(-4), points: 25 }, { date: dateKeyOffset(-2), points: 30 },
      { date: dateKeyOffset(0), points: 30 }
    ] },
  { name: "ARCADE_ANNIE", total_points: 180, days_played: 5, current_streak: 0, longest_streak: 3,
    history: [ { date: dateKeyOffset(-6), points: 15 }, { date: dateKeyOffset(0), points: 45 } ] },
  { name: "NEON_NIK",    total_points: 95,  days_played: 4, current_streak: 2, longest_streak: 2,
    history: [ { date: dateKeyOffset(-1), points: 10 }, { date: dateKeyOffset(0), points: 25 } ] },
  { name: "GLITCH",      total_points: 40,  days_played: 2, current_streak: 0, longest_streak: 1,
    history: [ { date: dateKeyOffset(-10), points: 10 }, { date: dateKeyOffset(-9), points: 30 } ] }
];


/**
 * A typed question's answer parts, each with its own points. A question that
 * is just "one answer, one number" (the sample questions) is a single part.
 */
function partsOf(question) {
  // Cached on the question, so repeat calls hand back the SAME part objects.
  // A saved run records which parts were missed by their position in this
  // array, and indexOf can only find them if they don't change identity.
  if (!question.parts) {
    question.parts = [{ answers: question.answers, points: question.points }];
  }
  return question.parts;
}

/** The highest score possible today — shown on the results screen. */
function maxPossiblePoints() {
  return state.questions.reduce(function (sum, q) {
    return sum + q.points;
  }, 0);
}


/* =========================================================================
   GOOGLE SHEETS — TODAY'S QUESTIONS
   -------------------------------------------------------------------------
   The admin writes each day's five questions in a Google Sheet (one row
   per day). This section downloads that sheet, finds today's row and turns
   it into the same question format as FALLBACK_QUESTIONS above.

   What happens in each situation:
     no Sheet ID filled in ........ built-in sample questions
     sheet can't be reached ....... built-in sample questions
     live row for today ........... that row's questions
     only a draft row for today ... "no quiz today", unless the admin opened
                                    the page with ?preview=true
     nothing for today ............ "no quiz today"
     a row that's filled in wrong . "no quiz today" (and the reason is
                                    written to the browser console), so
                                    players never get the wrong quiz

   The sheet must be shared as "Anyone with the link" (Viewer). It does NOT
   need "Publish to web". And the page must be opened from a web address
   (http://localhost:… or your hosted site), not by double-clicking the file:
   Google refuses to answer a page opened that way.
   ========================================================================= */

/** Has the owner filled in their Sheet ID yet? */
function isSheetConfigured() {
  return typeof SHEET_ID === "string" &&
         SHEET_ID.trim() !== "" &&
         !SHEET_ID.startsWith("PASTE_");
}

/** True when the admin opened the page with ?preview=true. */
function isPreviewRequested() {
  return new URLSearchParams(window.location.search).get("preview") === "true";
}

/** A sheet cell as trimmed text. Blank cells come back as "". */
function cellText(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

/**
 * Downloads the sheet and returns one plain object per row, keyed by the
 * column headings (lower-cased), e.g. { date: "2026-11-09", q1_text: "…" }.
 */
async function fetchSheetRows(onlyDay) {
  // A page opened by double-clicking the file has no web address at all
  // (its address bar shows file://…), and browsers refuse to let a page
  // like that fetch anything from docs.google.com. Catching this up front
  // gives a precise answer instead of a confusing network error — Safari
  // in particular reports this failure as the unhelpful "Load failed".
  if (location.protocol === "file:") {
    throw new Error(
      "this page was opened as a file (its address starts with file://), and browsers won't let a page " +
      "like that reach Google. Open it from a web address instead — run " +
      '"python3 -m http.server 8000" in this folder and visit http://localhost:8000, or use your hosted site.'
    );
  }

  let url = "https://docs.google.com/spreadsheets/d/" +
            encodeURIComponent(SHEET_ID.trim()) +
            "/gviz/tq?tqx=out:json&headers=1";

  // The sheet grows by a row a day, so downloading all of it gets slower
  // every day. When only one day is wanted, ask Google for just that row
  // (column A is the date). If that comes back empty or fails — a differently
  // laid-out sheet, say — fall back to the whole sheet, exactly as before.
  if (onlyDay && /^\d{4}-\d{2}-\d{2}$/.test(onlyDay)) {
    try {
      const quick = await fetch(url + "&tq=" + encodeURIComponent("select * where A = date '" + onlyDay + "'"));
      if (quick.ok) {
        const quickRows = rowsFromGviz(await quick.text());
        if (quickRows.length > 0) return quickRows;
      }
    } catch (err) { /* fall through to the full download */ }
  }

  let response;
  try {
    response = await fetch(url);
  } catch (err) {
    // A network-level failure (offline, blocked, DNS, etc.) — the browser's
    // own wording for this varies a lot ("Failed to fetch" in Chrome,
    // "Load failed" in Safari, "NetworkError…" in Firefox), so our message
    // explains what it usually means rather than repeating that wording.
    throw new Error("couldn't reach Google at all — check you're online, and that nothing " +
      "(an ad blocker, a work network) is blocking docs.google.com");
  }
  if (!response.ok) throw new Error("the sheet answered with HTTP " + response.status);
  return rowsFromGviz(await response.text());
}

/**
 * Google wraps its answer in a function call —
 *   google.visualization.Query.setResponse({...});
 * — so this cuts the JSON out and turns it into rows.
 */
function rowsFromGviz(text) {
  const start = text.indexOf("(");
  const end = text.lastIndexOf(")");
  if (start === -1 || end === -1) {
    throw new Error("that isn't a Sheets answer — is the sheet shared as \"Anyone with the link\"?");
  }

  const data = JSON.parse(text.slice(start + 1, end));
  if (data.status === "error") {
    const first = data.errors && data.errors[0];
    throw new Error("Sheets reported an error: " + (first ? first.detailed_message || first.message : "unknown"));
  }

  const headings = data.table.cols.map(function (col) {
    return String(col.label || "").trim().toLowerCase();
  });
  if (headings.indexOf("date") === -1 || headings.indexOf("status") === -1) {
    throw new Error('couldn\'t find the "date" and "status" headings in row 1');
  }

  return data.table.rows.map(function (row) {
    const obj = {};
    headings.forEach(function (heading, i) {
      const cell = row.c && row.c[i];
      if (heading && cell && cell.v !== null && cell.v !== undefined) {
        obj[heading] = cell.v;
      }
    });
    return obj;
  });
}

/**
 * Turns a date cell into "YYYY-MM-DD", whatever shape it actually arrives
 * in — a cell Sheets has turned into a real date comes back as
 * "Date(2026,10,9)" (month counts from 0); a cell that's plain text
 * because an import unticked "Convert text to numbers, dates and formulas"
 * (see the README) comes back exactly as typed, e.g. "13-11-26" — day,
 * month, two-digit year. Anything else is passed through as-is.
 */
function normalizeSheetDate(raw) {
  const text = cellText(raw);

  const asDate = text.match(/^Date\((\d+),\s*(\d+),\s*(\d+)/);
  if (asDate) {
    const month = String(Number(asDate[2]) + 1).padStart(2, "0");
    const day = String(Number(asDate[3])).padStart(2, "0");
    return asDate[1] + "-" + month + "-" + day;
  }

  const asText = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (asText) {
    const day = asText[1].padStart(2, "0");
    const month = asText[2].padStart(2, "0");
    const year = asText[3].length === 2 ? "20" + asText[3] : asText[3];
    return year + "-" + month + "-" + day;
  }

  return text;
}

/** The row for a given day with a given status ("live" or "draft"), or undefined. */
function findRow(rows, day, status) {
  return rows.find(function (row) {
    return normalizeSheetDate(row.date) === day &&
           cellText(row.status).toLowerCase() === status;
  });
}

/**
 * For a multiple-choice question: which option (0-3) is the right one?
 * The answer cell can hold the option's letter ("A") or its text ("Mercury").
 * Returns -1 if it matches nothing.
 */
function findCorrectOption(options, answers) {
  if (answers.length === 1 && /^[a-d]$/i.test(answers[0])) {
    return answers[0].toLowerCase().charCodeAt(0) - 97;
  }
  const wanted = answers.map(function (a) { return a.toLowerCase(); });
  return options.findIndex(function (option) {
    return wanted.indexOf(option.toLowerCase()) !== -1;
  });
}

/**
 * Turns the image cell into something an <img> can load.
 *   - Google Drive "share" links aren't pictures, so they're rewritten to the
 *     direct form (the file must be shared as "anyone with the link").
 *   - https:// links and file paths like images/q1.png are used as they are.
 *   - Any other kind of link is ignored, with a note in the console.
 * A blank cell means "no picture". Never throws: a picture is a bonus, and a
 * typo in it shouldn't stop the quiz.
 */
function normalizeImageUrl(raw, n) {
  const link = cellText(raw);
  if (!link) return "";

  const drive = driveFileId(link);
  if (drive) return "https://lh3.googleusercontent.com/d/" + drive;

  if (/^[a-z][a-z0-9+.-]*:/i.test(link) && !/^https?:/i.test(link)) {
    console.warn("SideQues — Q" + n + ': ignoring the image "' + link +
                 '" — it must start with https:// or be a file path like images/q1.png');
    return "";
  }
  return link;
}

/**
 * A screen-sized version of a Google Drive picture.
 * -------------------------------------------------------------------------
 * Pictures come out of Drive exactly as they were uploaded, which is often a
 * megabyte of lossless PNG for something shown a few hundred pixels wide —
 * easily the heaviest thing the game downloads. Google will shrink and
 * recompress it for us: "=s600-rw" means "longest side 600, as WebP", which
 * typically turns that megabyte into about 50 KB.
 * Only Drive links can be resized; anything else is handed back untouched.
 * The original is still used for the zoom view, where detail matters.
 */
function displayImageUrl(url) {
  return /^https:\/\/lh3\.googleusercontent\.com\/d\/[\w-]+$/.test(url) ? url + "=s600-rw" : url;
}

/** Adds the picture to a question, if it has one. */
function withImage(question, image) {
  if (image) {
    question.image = displayImageUrl(image);   // the light one, shown in the game
    question.imageFull = image;                // the original, for the zoom view
  }
  return question;
}

/** The file id out of any shape of Google Drive link, or "" if it isn't one. */
function driveFileId(link) {
  const match = link.match(/drive\.google\.com\/file\/d\/([\w-]+)/) ||
                link.match(/drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([\w-]+)/);
  return match ? match[1] : "";
}

/** The video id out of any shape of YouTube link, or "" if it isn't one. */
function youTubeId(link) {
  const match = link.match(/youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)([\w-]{6,})/i) ||
                link.match(/youtu\.be\/([\w-]{6,})/i);
  return match ? match[1] : "";
}

/**
 * Turns an audio or video cell into something playable, from any of three
 * kinds of link:
 *   - YouTube (any form, unlisted included) → its no-cookie embed player.
 *   - Google Drive → Drive's own preview player. Note this is NOT the
 *     rewrite images get: that one points at Google's image service, which
 *     only ever serves pictures. The file must be shared as "anyone with
 *     the link" either way.
 *   - An https:// link or a file path like audio/q1.mp3 → played directly.
 * The two embed kinds come back with embed:true, because they need an
 * iframe rather than an <audio>/<video> tag.
 * Returns null for a blank or unusable cell. Never throws: a clip is a
 * bonus, and a typo in one shouldn't stop the quiz.
 */
function normalizeMediaUrl(raw, n, kind) {
  const link = cellText(raw);
  if (!link) return null;

  const youTube = youTubeId(link);
  if (youTube) {
    return { kind: kind, embed: true, url: "https://www.youtube-nocookie.com/embed/" + youTube };
  }

  const drive = driveFileId(link);
  if (drive) {
    return { kind: kind, embed: true, url: "https://drive.google.com/file/d/" + drive + "/preview" };
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(link) && !/^https?:/i.test(link)) {
    console.warn("SideQues — Q" + n + ': ignoring the ' + kind + ' "' + link +
                 '" — it must be a YouTube or Google Drive link, an https:// link, ' +
                 'or a file path like ' + kind + '/q1.' + (kind === "audio" ? "mp3" : "mp4"));
    return null;
  }
  return { kind: kind, embed: false, url: link };
}

/** Adds the clip to a question, if it has one. */
function withMedia(question, media) {
  if (media) question.media = media;
  return question;
}

/** Appended to errors where a typed-in number may have been lost by Sheets. */
const PLAIN_TEXT_HINT = " (if you did type something, format that column as Plain text in Sheets)";

/**
 * Reads the points cell. One whole number ("10") for a normal question, or
 * one per answer part joined with + ("2+2") for a question with several
 * parts. Returns the numbers as an array.
 */
function parsePointsCell(raw, n) {
  const text = cellText(raw);
  if (!text) throw new Error("Q" + n + ": the points cell is empty" + PLAIN_TEXT_HINT);

  const values = text.split("+").map(function (v) { return v.trim(); });
  const allWholeAndPositive = values.every(function (v) {
    return /^\d+$/.test(v) && Number(v) > 0;
  });
  if (!allWholeAndPositive) {
    throw new Error("Q" + n + ': the points must be whole numbers above 0, joined with + when the ' +
                    'question has several parts (like 2+2) — not "' + text + '"');
  }
  return values.map(Number);
}

/**
 * Reads the answers cell of a typed question into parts. Parts are separated
 * by |, and within a part commas separate alternative spellings:
 *   "eiffel tower,eiffel | statue of liberty,liberty"  →  two parts
 */
function parseAnswerParts(raw, n) {
  const text = cellText(raw);
  if (!text) throw new Error("Q" + n + ": the answers cell is empty" + PLAIN_TEXT_HINT);

  const parts = text.split("|").map(function (part) {
    return part.split(",").map(function (a) { return a.trim(); }).filter(Boolean);
  });
  if (parts.some(function (alternatives) { return alternatives.length === 0; })) {
    throw new Error("Q" + n + ": one of the answer parts (separated by |) is empty");
  }
  if (parts.length > MAX_PARTS) {
    throw new Error("Q" + n + ": a question can have at most " + MAX_PARTS + " answer parts");
  }
  return parts;
}

/** "1 answer part" / "2 answer parts", for the error messages. */
function countWords(count, noun) {
  return count + " " + noun + (count === 1 ? "" : "s");
}

/**
 * Builds question number n (1 to 5) from a sheet row, in the same shape
 * as FALLBACK_QUESTIONS. Throws a plain-English error if it's filled in wrong.
 */
function buildQuestion(row, n) {
  const prefix = "q" + n + "_";
  const text = cellText(row[prefix + "text"]);
  const type = cellText(row[prefix + "type"]).toLowerCase();

  if (!text) throw new Error("Q" + n + ": the question text is empty");
  if (type !== "text" && type !== "mcq") throw new Error('Q' + n + ': the type must be "text" or "mcq"');

  const pointValues = parsePointsCell(row[prefix + "points"], n);
  const image = normalizeImageUrl(row[prefix + "image"], n);

  // A question gets at most one clip. Filling in both columns is a mistake
  // rather than a request for two, so the audio one wins and the other is
  // called out — quietly dropping it would look like the link was broken.
  const audio = normalizeMediaUrl(row[prefix + "audio"], n, "audio");
  const video = normalizeMediaUrl(row[prefix + "video"], n, "video");
  if (audio && video) {
    console.warn("SideQues — Q" + n + ": both the audio and video cells are filled in; " +
                 "playing the audio one and ignoring the video.");
  }
  const media = audio || video;

  if (type === "text") {
    const answerParts = parseAnswerParts(row[prefix + "answers"], n);

    // Every answer part needs its own points, and every points value needs a part
    if (answerParts.length !== pointValues.length) {
      throw new Error("Q" + n + ": the answers cell has " + countWords(answerParts.length, "part") +
                      " (separated by |) but the points cell has " + countWords(pointValues.length, "value") +
                      " (separated by +)");
    }

    const parts = answerParts.map(function (answers, i) {
      return { answers: answers, points: pointValues[i] };
    });
    const total = pointValues.reduce(function (sum, v) { return sum + v; }, 0);
    return withMedia(withImage({ text: text, type: "text", parts: parts, points: total }, image), media);
  }

  // Multiple choice: one right option, one points value
  if (pointValues.length > 1) {
    throw new Error("Q" + n + ": a multiple-choice question takes one points value, not several joined with +");
  }
  const answers = cellText(row[prefix + "answers"]).split(",")
    .map(function (a) { return a.trim(); })
    .filter(Boolean);
  if (answers.length === 0) throw new Error("Q" + n + ": the answers cell is empty" + PLAIN_TEXT_HINT);

  const options = ["a", "b", "c", "d"].map(function (letter) {
    return cellText(row[prefix + "opt_" + letter]);
  });
  if (options.some(function (o) { return !o; })) {
    throw new Error("Q" + n + ": a multiple-choice question needs all four options (A–D)" + PLAIN_TEXT_HINT);
  }
  const correct = findCorrectOption(options, answers);
  if (correct === -1) {
    throw new Error("Q" + n + ": the answer doesn't match any of the four options");
  }
  return withMedia(
    withImage({ text: text, type: "mcq", options: options, correct: correct, points: pointValues[0] }, image),
    media);
}

/**
 * From this date on, every day has FIVE questions. Days before it (already
 * played, on the Sheet as three) stay valid with three, so history and the
 * admin preview keep working. A row from this date on that is missing a
 * question is "filled in wrong" — players get no quiz, never a short one.
 */
const FIVE_QUESTIONS_FROM = "2026-12-23";
const QUESTIONS_PER_DAY = 5;
const LEGACY_QUESTIONS_PER_DAY = 3;

/** How many questions this row must have. */
function questionsExpected(row) {
  if (normalizeSheetDate(row.date) >= FIVE_QUESTIONS_FROM) return QUESTIONS_PER_DAY;
  // An older day only plays five if its fourth or fifth question is filled in.
  return (cellText(row.q4_text) || cellText(row.q5_text)) ? QUESTIONS_PER_DAY : LEGACY_QUESTIONS_PER_DAY;
}

/** All of a row's questions — five from the cut-over date, three before it. */
function buildQuestionsFromRow(row) {
  const list = [];
  for (let n = 1; n <= questionsExpected(row); n++) list.push(buildQuestion(row, n));
  return list;
}

/**
 * Works out today's questions and records where they came from in
 * state.quizMode. Never throws — see the table at the top of this section.
 */
async function loadTodaysQuestions() {
  if (!isSheetConfigured()) {
    state.questions = FALLBACK_QUESTIONS;
    state.quizMode = "fallback";
    return;
  }

  // 1. Reach the sheet. If that fails, play the sample quiz rather than nothing.
  let rows;
  try {
    rows = await withTimeout(fetchSheetRows(todayKey()), 6, "fetching the questions");
  } catch (err) {
    console.warn("SideQues — couldn't read the Google Sheet, using the sample questions.", err);
    state.questions = FALLBACK_QUESTIONS;
    state.quizMode = "fallback";
    return;
  }

  // 2. Find today's row: live first, or a draft if the admin is previewing.
  const today = todayKey();
  let row = findRow(rows, today, "live");
  let mode = "live";
  if (!row && isPreviewRequested()) {
    row = findRow(rows, today, "draft");
    mode = "preview";
  }
  if (!row) {
    state.questions = [];
    state.quizMode = "none";
    return;
  }

  // 3. Check it. A broken row means no quiz, not the wrong quiz.
  try {
    state.questions = buildQuestionsFromRow(row);
    state.quizMode = mode;
  } catch (err) {
    console.error("SideQues — today's row in the Google Sheet is filled in wrong: " + err.message);
    state.questions = [];
    state.quizMode = "none";
  }
}


/* =========================================================================
   DATES
   ========================================================================= */

/**
 * Today as "YYYY-MM-DD" — used for the storage keys and, later, for
 * looking up today's row in the Google Sheet.
 * Built from the local date, so it rolls over at the player's midnight.
 */
/**
 * The quiz runs on India time: a new day's questions go live at 12am IST
 * wherever the player is, so every date here is read off an IST clock
 * rather than the device's own. (Shifting the instant by +5:30 and reading
 * its UTC fields gives the IST wall-clock date.)
 */
function istNow() {
  return new Date(Date.now() + IST_OFFSET_MS);
}

function todayKey() {
  const d = istNow();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day   = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}-${month}-${day}`;
}
function dateKeyOffset(deltaDays) {
  const d = istNow();
  d.setUTCDate(d.getUTCDate() + deltaDays);
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day   = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}-${month}-${day}`;
}

/** Milliseconds until the next 12am IST, when the next quiz goes live. */
function msUntilNextQuiz() {
  const dayMs = 24 * 60 * 60 * 1000;
  return dayMs - ((Date.now() + IST_OFFSET_MS) % dayMs);
}

/** Today as "MON 09 NOV 2026" — the version players see. */
function todayLabel() {
  const days   = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const d = istNow();
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${day} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}


/* =========================================================================
   STORAGE
   Wrapped in try/catch because private browsing can block localStorage,
   and a blocked save should never crash the quiz.
   ========================================================================= */

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    /* ignore — the game still works, it just won't remember */
  }
}

function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch (err) {
    /* ignore */
  }
}

/**
 * True if today's quiz is already done — either this device played it (the
 * local flag, the only thing a guest can be checked against), or, for a
 * signed-in player, their account already has today's score saved in
 * Firestore, checked by checkRemotePlayStatus() regardless of which device
 * that happened on.
 */
function hasPlayedToday() {
  if (state.remoteAlreadyPlayed) return true;
  return storageGet(KEY_PLAYED + todayKey()) === "true";
}

/**
 * Today's saved score, e.g. { points: 25, time_display: "1m 42s" }.
 * Returns null if there isn't one (or if it can't be read).
 */
function savedScoreToday() {
  const raw = storageGet(KEY_SCORE + todayKey());
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    return null;
  }
}

/**
 * Marks today as played and stores the score.
 * Called from the results screen in STEP 4 — defined here so the
 * replay-block rules all live in one place.
 */
function markPlayedToday(score) {
  // A later re-save of the same score (e.g. confirming it from the account)
  // keeps the details only this device knew: per-question results, seconds.
  const before = savedScoreToday();
  if (before && before.points === score.points) score = Object.assign({}, before, score);
  storageSet(KEY_PLAYED + todayKey(), "true");
  storageSet(KEY_SCORE + todayKey(), JSON.stringify(score));
  // Today is finished, so there is no part-done run left to pick up
  state.inRun = false;
  clearRun();
}

/** Clears today's play so the quiz can be taken again (used by ?reset). */
function clearTodaysPlay() {
  storageRemove(KEY_PLAYED + todayKey());
  storageRemove(KEY_SCORE + todayKey());
  clearRun();
}


/* =========================================================================
   THE RUN IN PROGRESS
   -------------------------------------------------------------------------
   Until now a run lived only in memory, so a refresh lost it — and because
   nothing had been marked played, the whole quiz could then be taken again
   from question one. The run is now written to this browser's storage after
   every move, which closes that door and opens a better one: the player can
   leave and come back.

   Two ways back in, from the same record:
     • a refresh — the run is still live, so the game goes straight back to
       the question (or verdict) that was on screen;
     • QUIT — the run is marked paused, so the front page offers CONTINUE
       PLAYING instead of LET'S PLAY, and picks up at the same place.

   The record is thrown away when the run is finished (markPlayedToday) and
   ignored once the day rolls over, since the key carries the date.
   ========================================================================= */

/**
 * A short fingerprint of today's questions. If the sheet is edited while
 * someone is mid-run, the saved position would point into a different quiz
 * — so a run whose fingerprint no longer matches is dropped rather than
 * restored onto the wrong questions.
 */
function questionsSignature() {
  const text = state.questions.map(function (q) { return q.text; }).join("|");
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return state.questions.length + ":" + hash;
}

/**
 * Writes the run as it stands. `extra` overrides any field — used by
 * pauseRun() to mark it paused and to pin the clock where it stopped.
 */
function saveRun(extra) {
  if (!state.inRun || state.quizMode === "preview") return;
  const run = Object.assign({
    v: 1,
    sig: questionsSignature(),
    current: state.current,
    points: state.points,
    outcomes: (state.outcomes || []).slice(),
    elapsed: secondsSoFar(),
    paused: false,
    phase: state.runPhase,
    verdict: state.runVerdict
  }, extra || {});
  storageSet(KEY_RUN + todayKey(), JSON.stringify(run));
}

/** Today's part-done run, or null if there isn't a usable one. */
function savedRun() {
  const raw = storageGet(KEY_RUN + todayKey());
  if (!raw) return null;
  try {
    const run = JSON.parse(raw);
    if (run && run.v === 1 && run.sig === questionsSignature() &&
        run.current >= 0 && run.current < state.questions.length) {
      return run;
    }
  } catch (err) {
    // Unreadable: treat it as no run rather than breaking the front page
  }
  clearRun();
  return null;
}

function clearRun() {
  storageRemove(KEY_RUN + todayKey());
}

/**
 * Quitting mid-run. The run is kept rather than discarded, so the front
 * page can offer to pick it up — and so the questions already answered
 * can't be played a second time.
 */
function pauseRun() {
  if (!state.inRun) return;
  // stopClock() has already banked the time; secondsSoFar() would keep
  // counting past it, so the figure is pinned here.
  saveRun({ paused: true, elapsed: state.elapsed || secondsSoFar() });
  state.inRun = false;
}


/* =========================================================================
   SOUND
   All sounds are generated by the browser — there are no audio files.
   ========================================================================= */

let audioCtx = null;

/**
 * The Web Audio "context" that makes the sounds.
 * Created on the first play, because browsers only allow audio to start
 * after the player has interacted with the page.
 */
function getAudioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;             // very old browser: no sound
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume();
  }
  return audioCtx;
}

/**
 * Sets the sound engine up before it's needed. Creating it for the first time
 * is slow on phones, and if that happens inside the very first button press
 * the whole tap feels stuck. So it's built while the page sits idle after
 * loading (suspended — browsers won't let it make noise yet), and woken the
 * moment a finger first touches the screen, a little before the tap lands.
 */
function prepareAudio() {
  const build = function () {
    if (audioCtx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  };
  (window.requestIdleCallback || function (fn) { return setTimeout(fn, 400); })(build);

  const wake = function () {
    build();
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  };
  document.addEventListener("pointerdown", wake, { once: true, passive: true });
}

/**
 * Plays one short note.
 *   freq     — pitch in hertz (e.g. 523 is C5)
 *   type     — "square" or "sawtooth" (the 8-bit sounding waveforms)
 *   startAt  — seconds from now
 *   duration — how long the note lasts, in seconds
 */
function playNote(freq, type, startAt, duration) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const osc  = ctx.createOscillator();   // makes the tone
  const gain = ctx.createGain();         // controls its volume

  osc.type = type;
  osc.frequency.value = freq;

  const t = ctx.currentTime + startAt;
  // Quick fade in and out, so notes don't click
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.14, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

/** Rising 3-note chime for a correct answer. */
function playCorrectSound() {
  if (!state.soundOn) return;
  playNote(523, "square", 0,    0.13);   // C5
  playNote(659, "square", 0.13, 0.13);   // E5
  playNote(784, "square", 0.26, 0.14);   // G5
}

/** Falling 2-note buzz for a wrong answer. */
function playWrongSound() {
  if (!state.soundOn) return;
  playNote(220, "sawtooth", 0,   0.18);  // A3
  playNote(175, "sawtooth", 0.2, 0.2);   // F3
}

/** Two level-ish notes for a partly right answer: pleased, but not a fanfare. */
function playPartialSound() {
  if (!state.soundOn) return;
  playNote(523, "square", 0,    0.12);   // C5
  playNote(587, "square", 0.13, 0.18);   // D5
}

/** Tiny blip for button presses. */
function playClickSound() {
  if (!state.soundOn) return;
  playNote(262, "square", 0, 0.08);      // C4
}

/** Five-note victory melody for the results screen. */
function playFanfareSound() {
  if (!state.soundOn) return;
  playNote(523, "square", 0,    0.16);   // C5
  playNote(659, "square", 0.16, 0.16);   // E5
  playNote(784, "square", 0.32, 0.16);   // G5
  playNote(1047, "square", 0.48, 0.2);   // C6
  playNote(784, "square", 0.72, 0.4);    // G5
}

/** Quick upward sweep used when screens change. */
function playTransitionSound() {
  if (!state.soundOn) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const osc  = ctx.createOscillator();
  const gain = ctx.createGain();
  const t = ctx.currentTime;

  osc.type = "square";
  osc.frequency.setValueAtTime(330, t);
  osc.frequency.linearRampToValueAtTime(880, t + 0.1);

  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.08, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);

  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.12);
}

/** Reads the saved on/off choice (sound is on the first time). */
function loadSoundPreference() {
  state.soundOn = storageGet(KEY_SOUND) !== "false";
  updateSoundButton();
}

/** Flips sound on/off, saves the choice and updates the button. */
function toggleSound() {
  state.soundOn = !state.soundOn;
  storageSet(KEY_SOUND, String(state.soundOn));
  updateSoundButton();
  playClickSound();                       // silent when turning off
}

/** Keeps the sound button in step with the setting. The muted look is a
 *  CSS slash through the note, so the glyph itself never changes. */
function updateSoundButton() {
  const btn = document.getElementById("sound-toggle");
  if (!btn) return;
  btn.classList.toggle("is-muted", !state.soundOn);
  btn.setAttribute("aria-pressed", String(state.soundOn));
  btn.setAttribute("aria-label", state.soundOn ? "Turn sound off" : "Turn sound on");
}


/* =========================================================================
   SCREENS
   Every screen is a <section class="screen">. Showing one is just a
   matter of moving the "is-active" class.
   ========================================================================= */

/**
 * Switches to a screen, with a quick white flash over the glass.
 *   id — e.g. "screen-onboarding"
 */
function showScreen(id) {
  const next = document.getElementById(id);
  if (!next) return;

  // Leaving the question behind — including for a verdict screen, the
  // results, or a quit — takes its clip with it, rather than letting it
  // play on underneath.
  if (id !== "screen-question") stopQuestionMedia();

  flashScreen();
  playTransitionSound();
  activateScreen(id);
}

/**
 * Puts a screen up with no flash and no sound. Used for the first screen of
 * a visit — including a run being picked up after a refresh, where there is
 * nothing on screen yet to transition away from.
 */
function activateScreen(id) {
  document.querySelectorAll(".screen").forEach(function (section) {
    section.classList.toggle("is-active", section.id === id);
  });

  // Start each screen at the top, in case the last one was scrolled
  const panel = document.getElementById("panel-game");
  if (panel) panel.scrollTop = 0;
}

/** The 150ms white flash that covers the glass between screens. */
function flashScreen() {
  const flash = document.getElementById("crt-flash");
  if (!flash) return;
  flash.classList.remove("is-active");
  void flash.offsetWidth;          // forces the animation to restart
  flash.classList.add("is-active");
}


/**
 * Starts downloading today's pictures in the background, so they're ready
 * the moment the quiz begins. The clock starts at question 1, so a slow
 * picture must never be allowed to eat into a player's time.
 * Returns nothing when today has no pictures.
 */
function startImagePreload() {
  const urls = state.questions.map(function (q) { return q.image; }).filter(Boolean);
  if (urls.length === 0) return;

  state.preloaded = [];
  const downloads = urls.map(function (url) {
    return new Promise(function (resolve) {
      const img = new Image();
      img.onload = img.onerror = resolve;      // a broken one is handled when shown
      img.src = url;
      state.preloaded.push(img);
    });
  });

  // Never hold a player up for more than 8 seconds
  const pending = withTimeout(Promise.all(downloads), 8, "loading the pictures")
    .catch(function (err) { console.warn("SideQues — " + err.message + ", starting anyway."); })
    .then(function () { state.imagesPending = null; });
  state.imagesPending = pending;
}

/**
 * If the pictures are still arriving when the player presses start, wait
 * for them (the button says so). Usually they're long done by then.
 */
async function waitForImages() {
  if (!state.imagesPending) return;

  const btn = document.getElementById("btn-start");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "LOADING PICTURES…";
  try {
    await state.imagesPending;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}


/* =========================================================================
   FIREBASE
   -------------------------------------------------------------------------
   Everything here is optional. If firebase-config.js still has the
   placeholder values — or the connection fails — the game carries on with
   the sample players, so a broken database never stops anyone playing.

   A score only ever saves for a signed-in player. A guest's run lives only
   in memory for that one session — nothing is written anywhere for them.

   What gets stored, keyed by the player's Google account id (uid), never
   by typed text — that's what lets the same person be recognised across
   devices, and keeps two different people from colliding under one name:
     /daily/{YYYY-MM-DD}/scores/{uid}   one document per player per day
     /alltime/{uid}                     running totals, streak and history
     /players/{uid}                     their chosen display name — set
                                         once via the name-setup popup, not
                                         pulled from Google every time
   ========================================================================= */

const firebase = {
  app: null,       // the Firebase app, once started
  db: null,        // the database, once connected
  fns: null,       // the Firestore functions we use
  auth: null,      // the Auth instance, once loaded (see ensureAuth)
  authFns: null,   // the Auth functions we use
  ready: false     // true only when Firestore is actually usable
};

const SDK = "https://www.gstatic.com/firebasejs/10.12.0/";

/**
 * Gives up on a slow request instead of waiting forever.
 * Firestore retries a broken connection indefinitely, which would leave
 * the player staring at "…" where their rank should be.
 */
function withTimeout(promise, seconds, what) {
  return Promise.race([
    promise,
    new Promise(function (_, reject) {
      setTimeout(function () {
        reject(new Error(what + " took too long"));
      }, seconds * 1000);
    })
  ]);
}

/**
 * Retries a Firestore operation once if it fails.
 * -------------------------------------------------------------------------
 * The very first request on a freshly created Firestore connection can
 * occasionally come back "permission-denied" even though the security
 * rules are fine — a known quirk while the connection is still warming
 * up. The exact same request always succeeds moments later, so rather
 * than chase that race, we just try again before giving up. This also
 * covers a genuinely flaky connection, which is worth doing regardless.
 */
async function withRetry(operation, options) {
  const attempts = (options && options.attempts) || 2;
  const delayMs = (options && options.delayMs) || 500;
  const timeoutSeconds = options && options.timeoutSeconds;
  const label = options && options.label;

  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await withTimeout(operation(), timeoutSeconds, label);
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        await new Promise(function (resolve) { setTimeout(resolve, delayMs); });
      }
    }
  }
  throw lastError;
}

/** Has the owner filled in their Firebase details yet? */
function isFirebaseConfigured() {
  return typeof FIREBASE_CONFIG === "object" &&
         FIREBASE_CONFIG.apiKey &&
         !FIREBASE_CONFIG.apiKey.startsWith("PASTE_") &&
         FIREBASE_CONFIG.projectId &&
         !FIREBASE_CONFIG.projectId.startsWith("your-");
}

/**
 * Connects to Firebase. The SDK is only downloaded if there are real
 * settings to use, so an unconfigured game loads nothing extra.
 */
async function connectFirebase() {
  if (!isFirebaseConfigured()) {
    console.info("SideQues — no Firebase settings yet, using sample players.");
    return;
  }

  try {
    const [app, store] = await Promise.all([
      import(SDK + "firebase-app.js"),
      import(SDK + "firebase-firestore.js")
    ]);

    firebase.app = app.initializeApp(FIREBASE_CONFIG);
    firebase.db = store.getFirestore(firebase.app);
    firebase.fns = store;
    firebase.ready = true;
  } catch (err) {
    console.warn("SideQues — couldn't reach Firebase, using sample players.", err);
    return;
  }

  // Signing in costs a further quarter of a megabyte — the Auth SDK, Google's
  // own API script and a hidden sign-in frame — and a guest never touches any
  // of it. So it's only loaded up front on a device that has signed in before
  // (where someone is probably still signed in, and the page has to know that
  // to greet them). Everyone else gets it the moment they reach for SIGN IN.
  if (storageGet(KEY_HAS_ACCOUNT) === "true") {
    await withTimeout(ensureAuth(), 5, "checking sign-in state")
      .catch(function () { /* carry on signed out */ });
  }
}

/**
 * Loads the Auth SDK (once) and waits for Firebase's first word on who, if
 * anyone, is signed in. Safe to call as often as you like: later calls get
 * the same promise back, and the answer is already in by then.
 */
let authLoading = null;
let authChecked = false;   // has Firebase told us who, if anyone, is signed in?
function ensureAuth() {
  if (!firebase.ready) return Promise.resolve();
  if (authLoading) return authLoading;

  authLoading = (async function () {
    const authLib = await import(SDK + "firebase-auth.js");
    firebase.auth = authLib.getAuth(firebase.app);
    firebase.authFns = authLib;

    // Firebase remembers a signed-in player between visits, but checking
    // that is itself async — wait for the first answer so nothing that
    // runs right after has to guess. It keeps state up to date on every
    // later sign-in/out too, not just this once — including whether this
    // account already has today's score saved from some other device,
    // via checkRemotePlayStatus().
    await new Promise(function (resolve) {
      authLib.onAuthStateChanged(firebase.auth, async function (user) {
        const firstAnswer = !authChecked;
        state.authUser = user ? { uid: user.uid, name: user.displayName || "Player" } : null;
        authChecked = true;
        // Remembering this is what lets the next visit know whether it's
        // worth loading all of the above before anyone asks for it.
        storageSet(KEY_HAS_ACCOUNT, user ? "true" : "false");

        if (user) {
          const profile = await fetchPlayerProfile(user.uid);
          if (profile && profile.name) {
            state.authUser.name = profile.name;
          } else {
            // First time this account has ever signed in — give them the
            // chance to pick a name before anything of theirs is saved
            // under it. Not awaited: a human deciding on a name shouldn't
            // hold up the opening screen appearing.
            openNameModal({ firstTime: true, suggested: user.displayName || "Player" });
          }
        }

        await checkRemotePlayStatus();
        showSignedInState();     // the popup finishes long after init() did
        refreshPlayedState();
        // Signing in or out later re-colours the Top 3 (your own row is pink).
        // The very first answer needs no refresh: start-up draws it afterwards.
        if (!firstAnswer) refreshLiveNumbers();
        resolve();
      });
    });

    // A player who came back from the full-page sign-in in signInWithGoogle()
    // still needs today's guest run attached to their account. This is NOT
    // waited for: it can take a second or two, and anything pressing SIGN IN
    // in the meantime must not be held up behind it (see signInWithGoogle).
    finishRedirectSignIn(authLib);
  })().catch(function (err) {
    console.warn("SideQues — couldn't load sign-in.", err);
    authLoading = null;          // so pressing the button again can retry
  });

  return authLoading;
}

/** Picks up a sign-in that finished on a full-page redirect and saves the guest run. */
async function finishRedirectSignIn(authLib) {
  try {
    const redirected = await authLib.getRedirectResult(firebase.auth);
    if (redirected && redirected.user) await claimGuestScoreIfAny(redirected.user);
  } catch (err) { /* nothing waiting to be claimed */ }
}

/** Is the sign-in code loaded, so a tap can open Google's window straight away? */
function authIsReady() {
  return Boolean(firebase.authFns && firebase.auth);
}

const SIGN_IN_BUTTONS = ["btn-signin", "btn-results-signin", "btn-played-signin"];

/** While the sign-in code arrives, the buttons say so rather than doing nothing. */
function holdSignInButtons() {
  SIGN_IN_BUTTONS.forEach(function (id) {
    const btn = document.getElementById(id);
    if (!btn || btn.dataset.label) return;
    rememberLabel(btn);
    btn.textContent = "… ONE MOMENT";
    btn.disabled = true;
  });
}
function releaseSignInButtons() {
  SIGN_IN_BUTTONS.forEach(function (id) {
    const btn = document.getElementById(id);
    if (!btn || !btn.dataset.label) return;
    restoreLabel(btn);
    btn.disabled = false;
  });
}

/**
 * Parks a button's label so a temporary message can take its place, noting
 * whether it had the drawn play triangle — textContent alone would lose it.
 */
function rememberLabel(btn) {
  btn.dataset.label = btn.textContent;
  btn.dataset.hadIcon = btn.querySelector(".btn__ico") ? "true" : "";
}
function restoreLabel(btn) {
  setButtonLabel(btn.id, btn.dataset.label, { icon: btn.dataset.hadIcon === "true" });
  delete btn.dataset.label;
  delete btn.dataset.hadIcon;
}

/**
 * Google sign-in. A no-op if Firebase never connected.
 *
 * Google's sign-in window has to open in the very moment of the tap —
 * phones (Safari above all) refuse any window opened after a wait, and the
 * fallback of sending the whole page to Google and back is far less
 * reliable. So nothing here is awaited before signInWithPopup: if the
 * sign-in code hasn't arrived yet, the buttons say so and the player taps
 * again, which then opens the window instantly. The code is fetched ahead
 * of time (warmUpAuth, and when a guest reaches the results) so that
 * almost never happens.
 */
async function signInWithGoogle() {
  if (!firebase.ready) return;

  if (!authIsReady()) {
    holdSignInButtons();
    ensureAuth().then(releaseSignInButtons, releaseSignInButtons);
    return;
  }

  const { GoogleAuthProvider, signInWithPopup, signInWithRedirect } = firebase.authFns;
  try {
    const result = await signInWithPopup(firebase.auth, new GoogleAuthProvider());
    await claimGuestScoreIfAny(result.user);
  } catch (err) {
    // If the Auth SDK was still arriving when the button was pressed, the
    // browser can treat the popup as unrequested and block it. Sending the
    // player to Google in this same tab always works.
    if (err.code === "auth/popup-blocked") {
      // Marks this device as one that's signing in, so on the way back the
      // page picks the result up straight away instead of after a pause.
      storageSet(KEY_HAS_ACCOUNT, "true");
      await signInWithRedirect(firebase.auth, new GoogleAuthProvider());
      return;
    }
    // Closing the popup isn't an error worth warning about
    if (err.code !== "auth/popup-closed-by-user" && err.code !== "auth/cancelled-popup-request") {
      console.warn("SideQues — sign-in didn't complete.", err);
      // Say so, rather than leaving the player tapping a button that does nothing.
      flashSignInProblem();
    }
  }
}

/** For a few seconds the sign-in buttons say it didn't work, then go back. */
function flashSignInProblem() {
  SIGN_IN_BUTTONS.forEach(function (id) {
    const btn = document.getElementById(id);
    if (!btn || btn.dataset.label) return;
    rememberLabel(btn);
    btn.textContent = "✕ COULDN'T SIGN IN — TAP TO RETRY";
  });
  setTimeout(releaseSignInButtons, 3500);
}

/**
 * Loads the sign-in code quietly once the opening screen is up, so it's
 * already there when someone taps SIGN IN. Skipped on a device that has
 * signed in before (already loaded at start-up), and skipped if the player
 * has already moved on to the quiz — a guest gets it when their results
 * appear instead, which is when they actually need it.
 */
function warmUpAuth() {
  if (authLoading || !firebase.ready || storageGet(KEY_HAS_ACCOUNT) === "true") return;
  const run = function () {
    const onFront = document.getElementById("screen-onboarding").classList.contains("is-active");
    if (onFront) ensureAuth();
  };
  if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 2500);
}

/**
 * Starts loading the Auth SDK as soon as someone looks like they're about to
 * sign in — a finger on the button, or the keyboard landing on it — so that
 * by the time the press lands it's there and the popup opens straight away.
 */
function prefetchAuth(id) {
  const btn = document.getElementById(id);
  if (!btn) return;
  ["pointerenter", "pointerdown", "focus"].forEach(function (event) {
    btn.addEventListener(event, function () { ensureAuth(); }, { once: true, passive: true });
  });
}

/**
 * A guest who finished today's quiz and then signs in — on the results
 * screen, or later from the "already played" block on this same device —
 * gets that run saved to the account, the one case where a guest's score
 * ends up tracked. Skipped if the account already has today's score from
 * somewhere else, so nobody is counted twice.
 */
async function claimGuestScoreIfAny(user) {
  const onResults = document.getElementById("screen-results").classList.contains("is-active");
  let entry = null;

  if (onResults) {
    if (state.myEntry && !state.myEntry.uid) entry = state.myEntry;
  } else {
    entry = unclaimedLocalEntry();
  }
  if (!entry) return;

  try {
    const { doc, getDoc } = firebase.fns;
    const existing = await getDoc(doc(firebase.db, "daily", todayKey(), "scores", user.uid));
    const profile = await fetchPlayerProfile(user.uid);

    if (!existing.exists()) {
      entry.uid = user.uid;
      entry.name = (profile && profile.name) || user.displayName || "Player";
      await withRetry(function () { return saveScoreToFirebase(entry); },
        { timeoutSeconds: 6, label: "saving the score" });
      // A first-time name chosen while this was saving would otherwise
      // be overwritten by the Google name just written.
      if (state.authUser && state.authUser.name && state.authUser.name !== entry.name) {
        await savePlayerName(user.uid, state.authUser.name);
        entry.name = state.authUser.name;
      }
    }
    markScoreClaimed();
    markRunSignedIn();   // they're a signed-in player now, not a guest

    if (onResults) {
      state.playerName = entry.name;
      const rows = await loadTodayRows();
      setResultRank(rankIn(rows, state.myEntry));
      document.getElementById("results-guest-cta").hidden = true;
      document.getElementById("results-guest-saved").hidden = existing.exists();
    } else {
      refreshLiveNumbers();
    }
  } catch (err) {
    console.warn("SideQues — couldn't save your score after signing in.", err);
  }
}

/** This device's finished-today run, if it hasn't been saved to an account yet. */
function unclaimedLocalEntry() {
  if (storageGet(KEY_PLAYED + todayKey()) !== "true") return null;
  const saved = savedScoreToday();
  if (!saved || saved.claimed || typeof saved.time_seconds !== "number") return null;
  return {
    name: "Player",
    uid: null,
    points: saved.points,
    time_seconds: saved.time_seconds,
    time_display: saved.time_display,
    outcomes: Array.isArray(saved.outcomes) ? saved.outcomes : null
  };
}

function markScoreClaimed() {
  const saved = savedScoreToday();
  if (saved) storageSet(KEY_SCORE + todayKey(), JSON.stringify(Object.assign({}, saved, { claimed: true })));
}

/**
 * A random id for this browser. It is not a login and says nothing about
 * who is holding the phone — it exists only so one run is counted once
 * rather than once per reload.
 */
function deviceId() {
  let id = storageGet(KEY_DEVICE_ID);
  if (!id) {
    id = "g-" + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
    storageSet(KEY_DEVICE_ID, id);
  }
  return id;
}

/* -------------------------------------------------------------------------
   RUN TRACKING
   One anonymous record per device per day, covering the whole run: when it
   started, how far it got, and how it ended. No name, no account id, no IP
   — a signed-in player's identity lives in `scores`, and nothing here can
   be tied back to a person or put anybody on a leaderboard.

   It exists so the admin page can answer questions a scoreboard can't:
   how many people started versus finished, where they gave up, how long
   it took. Every write below is fire-and-forget — the player's run must
   never wait on, or be broken by, a statistic.
   ------------------------------------------------------------------------- */

function runRef() {
  const { doc } = firebase.fns;
  return doc(firebase.db, "daily", todayKey(), "runs", deviceId());
}

/** Someone pressed START. */
function recordRunStart() {
  if (!firebase.ready) return;
  const { setDoc, serverTimestamp } = firebase.fns;
  setDoc(runRef(), {
    started_at: serverTimestamp(),
    signed_in: Boolean(state.authUser),
    answered: 0,
    completed: false
  }).catch(function (err) {
    console.warn("SideQues — couldn't note the start of the run.", err);
  });
}

/** They answered a question. Lets the admin see where people drop out. */
function recordRunProgress(answered) {
  if (!firebase.ready) return;
  const { updateDoc } = firebase.fns;
  updateDoc(runRef(), { answered: answered }).catch(function () {
    // Silent: a missing start record (rules, offline, cleared storage)
    // shouldn't fill the player's console with noise mid-quiz.
  });
}

/** They reached the results screen. */
function recordRunFinish(entry) {
  if (!firebase.ready) return;
  const { updateDoc } = firebase.fns;
  const update = {
    completed: true,
    signed_in: Boolean(state.authUser),
    answered: Array.isArray(entry.outcomes) ? entry.outcomes.length : 0,
    points: entry.points,
    time_seconds: entry.time_seconds,
    time_display: entry.time_display
  };
  if (Array.isArray(entry.outcomes) && entry.outcomes.length) update.outcomes = entry.outcomes;
  updateDoc(runRef(), update).catch(function (err) {
    console.warn("SideQues — couldn't note the end of the run.", err);
  });
}

/**
 * A guest who signed in afterwards. Flips the flag so they're counted as a
 * signed-in player rather than a guest — their score now lives in `scores`
 * like everyone else's.
 */
function markRunSignedIn() {
  if (!firebase.ready) return;
  const { updateDoc } = firebase.fns;
  updateDoc(runRef(), { signed_in: true }).catch(function () {});
}

async function signOutOfGoogle() {
  if (!firebase.ready || !firebase.auth) return;
  await firebase.authFns.signOut(firebase.auth);
}

/**
 * The authoritative check for a signed-in player: does their account
 * already have today's score saved? A Firestore read, not local storage,
 * so it holds even when they're signing in from a different device than
 * the one they actually played on — closing the gap that let the same
 * account rack up points twice in one day. Called every time the sign-in
 * state changes, from connectFirebase()'s onAuthStateChanged.
 */
async function checkRemotePlayStatus() {
  state.remoteAlreadyPlayed = false;
  if (!state.authUser || !firebase.ready) return;

  try {
    const { doc, getDoc } = firebase.fns;
    const snapshot = await getDoc(doc(firebase.db, "daily", todayKey(), "scores", state.authUser.uid));
    if (snapshot.exists()) {
      state.remoteAlreadyPlayed = true;
      // So this device's "already played" block shows the real score,
      // not just a generic placeholder — markPlayedToday() only caches it.
      const data = snapshot.data();
      markPlayedToday({ points: data.points, time_display: data.time_display });
    }
  } catch (err) {
    // Falls back to this device's own local flag, same as before this
    // check existed — a failed read here was never the thing stopping a
    // replay on the device that actually played.
    console.warn("SideQues — couldn't confirm today's play status.", err);
  }
}

/** Re-shows the right half of the onboarding screen after a sign-in state
 *  change — but only if that's actually the screen on view, so a background
 *  auth refresh never yanks a player off a quiz or another screen. */
function refreshPlayedState() {
  const screen = document.getElementById("screen-onboarding");
  if (screen && screen.classList.contains("is-active")) {
    prepareOpeningScreen("screen-onboarding");
  }
}

/**
 * A signed-in player's chosen display name — separate from whatever Google
 * calls them, and separate from the daily/alltime records, so it persists
 * from the moment they pick it, before they've necessarily played at all.
 * Returns null the very first time an account ever signs in, which is the
 * signal to open the name-setup popup instead of quietly using Google's name.
 */
async function fetchPlayerProfile(uid) {
  try {
    const { doc, getDoc } = firebase.fns;
    const snapshot = await getDoc(doc(firebase.db, "players", uid));
    return snapshot.exists() ? snapshot.data() : null;
  } catch (err) {
    console.warn("SideQues — couldn't read your saved name.", err);
    return null;
  }
}

/**
 * Saves a chosen display name against the account and brings the all-time
 * and today's leaderboard rows in step with it straight away.
 */
async function savePlayerName(uid, name) {
  const { doc, setDoc, getDoc, updateDoc, deleteDoc } = firebase.fns;
  await setDoc(doc(firebase.db, "players", uid), { name: name });

  const allTimeRef = doc(firebase.db, "alltime", uid);
  const existing = await getDoc(allTimeRef);
  if (existing.exists()) {
    await updateDoc(allTimeRef, { name: name });
  }

  // Today's row too. The security rules let a player create their daily
  // score but not edit it, so it's re-created under the new name instead.
  const todayRef = doc(firebase.db, "daily", todayKey(), "scores", uid);
  const today = await getDoc(todayRef);
  if (today.exists() && today.data().name !== name) {
    const renamed = Object.assign({}, today.data(), { name: name });
    await deleteDoc(todayRef);
    for (let attempt = 1; ; attempt++) {
      try { await setDoc(todayRef, renamed); break; }
      catch (err) { if (attempt === 3) throw err; }
    }
  }
}

/**
 * Opens the name popup. The first-time version (right after a brand-new
 * account's first sign-in) drops the close button — picking a name is the
 * one thing standing between signing in and playing, so there's nothing to
 * cancel back to. Opening it later from the info popup always allows
 * backing out without changing anything already saved.
 */
function openNameModal(options) {
  if (!document.getElementById("name-modal")) return;   // not on the player page
  document.getElementById("name-modal-title").textContent =
    options.firstTime ? "CHOOSE YOUR NAME" : "CHANGE YOUR NAME";
  document.getElementById("name-modal-sub").textContent = options.firstTime
    ? "This is what shows up on the leaderboard — keep it, or make it your own."
    : "Changes what shows up on the leaderboard.";
  document.getElementById("btn-name-close").hidden = Boolean(options.firstTime);

  const input = document.getElementById("name-input");
  input.value = options.suggested || "";
  document.getElementById("name-error").textContent = "";
  openModal("name-modal", input);
}

function closeNameModal() {
  closeModal("name-modal");
}

/** Validates and saves whatever's in the name box, then updates every
 *  place that already shows the signed-in player's name. */
async function submitNameModal() {
  const input = document.getElementById("name-input");
  const errorEl = document.getElementById("name-error");
  const name = input.value.trim();

  if (!name) {
    errorEl.textContent = "TYPE A NAME FIRST";
    return;
  }
  if (!state.authUser) {
    closeNameModal();     // signed out from under this somehow — nothing to save to
    return;
  }

  playClickSound();
  try {
    await withRetry(function () { return savePlayerName(state.authUser.uid, name); },
      { timeoutSeconds: 6, label: "saving your name" });
    state.authUser.name = name;
    if (state.myEntry && state.myEntry.uid === state.authUser.uid) state.myEntry.name = name;
    closeNameModal();
    showSignedInState();
    refreshPlayedState();
  } catch (err) {
    errorEl.textContent = "COULDN'T SAVE — TRY AGAIN";
    console.warn("SideQues — couldn't save the chosen name.", err);
  }
}

/** The player's IP, if the owner asked for it. Null otherwise. */
async function lookUpIp() {
  if (typeof STORE_IP === "undefined" || !STORE_IP) return null;
  try {
    const res = await fetch("https://api.ipify.org?format=json");
    const data = await res.json();
    return data.ip || null;
  } catch (err) {
    return null;         // never let this hold up saving the score
  }
}

/**
 * Saves a finished run under the signed-in player's account: today's
 * score, plus their running all-time totals, streak and recent history.
 * Never called for a guest — there's no account to save it under.
 */
async function saveScoreToFirebase(entry) {
  const { doc, setDoc, serverTimestamp } = firebase.fns;
  const uid = entry.uid || state.authUser.uid;

  const record = {
    name: entry.name,
    points: entry.points,
    time_seconds: entry.time_seconds,
    time_display: entry.time_display,
    submitted_at: serverTimestamp()
  };

  const ip = await lookUpIp();
  if (ip) record.ip = ip;
  if (Array.isArray(entry.outcomes) && entry.outcomes.length) record.outcomes = entry.outcomes;

  const ref = doc(firebase.db, "daily", todayKey(), "scores", uid);
  try {
    await setDoc(ref, record);
  } catch (err) {
    // The per-question results are a nice-to-have. If the security rules
    // haven't been told to expect that field they'll refuse the whole write,
    // and a lost score matters far more than a lost statistic — so try again
    // without it rather than let the run go unsaved.
    if (!record.outcomes) throw err;
    console.warn("SideQues — saving without the per-question results.", err);
    delete record.outcomes;
    await setDoc(ref, record);
  }
  await updateAllTimeTotals(uid, entry);
}

/** Keeps one player's running total, streak and recent history current. */
async function updateAllTimeTotals(uid, entry) {
  const { doc, getDoc, setDoc, serverTimestamp } = firebase.fns;
  const ref = doc(firebase.db, "alltime", uid);
  const existing = await getDoc(ref);
  const previous = existing.exists() ? existing.data() : null;
  const today = todayKey();
  const streak = nextStreak(previous);

  await setDoc(ref, {
    name: entry.name,
    total_points: (previous ? previous.total_points : 0) + entry.points,
    days_played: (previous ? previous.days_played : 0) + 1,
    current_streak: streak,
    longest_streak: Math.max(streak, previous ? (previous.longest_streak || 0) : 0),
    last_played_date: today,
    last_played: serverTimestamp(),
    history: appendHistory(previous ? previous.history : null, today, entry.points,
      { max: maxPossiblePoints(), outcomes: entry.outcomes })
  });
}

/** A streak only continues if the player's last run was exactly yesterday. */
function nextStreak(previous) {
  if (!previous || !previous.last_played_date) return 1;
  if (previous.last_played_date === dateKeyOffset(-1)) return (previous.current_streak || 0) + 1;
  return 1;   // a day was missed — starting over
}

/**
 * How many days of {date, points, max, outcomes} a player's history keeps.
 * It used to be 60 — plenty for a weekly chart, but the stats screen's
 * all-time figures (accuracy, perfect quizzes, best week) are worked out
 * from this list, so it has to reach back further than two months.
 */
const HISTORY_DAYS = 400;

/**
 * Adds today to a player's history. `extras` carries what was on offer that
 * day (`max`) and the per-question marks (`outcomes`), so the stats screen
 * can tell a perfect quiz from a good one without looking anything up.
 */
function appendHistory(history, date, points, extras) {
  const list = (history || []).filter(function (h) { return h.date !== date; });
  const entry = { date: date, points: points };
  if (extras && extras.max > 0) entry.max = extras.max;
  if (extras && Array.isArray(extras.outcomes) && extras.outcomes.length) entry.outcomes = extras.outcomes;
  list.push(entry);
  list.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  return list.slice(-HISTORY_DAYS);
}

/** Everyone who has played today, straight from the database. */
async function readTodayScores() {
  const { collection, getDocs } = firebase.fns;
  const snapshot = await getDocs(collection(firebase.db, "daily", todayKey(), "scores"));
  return snapshot.docs.map(function (d) {
    return Object.assign({ id: d.id }, d.data());
  });
}

/** The all-time totals for everyone. */
async function readAllTime() {
  const { collection, getDocs } = firebase.fns;
  const snapshot = await getDocs(collection(firebase.db, "alltime"));
  return snapshot.docs.map(function (d) {
    return Object.assign({ id: d.id }, d.data());
  });
}

/** The signed-in player's own all-time doc — null until they've played once. */
async function readMyAllTime() {
  const { doc, getDoc } = firebase.fns;
  const snapshot = await getDoc(doc(firebase.db, "alltime", state.authUser.uid));
  return snapshot.exists() ? snapshot.data() : null;
}

/** Points and games played across the last 7 days, today included. */
function weeklyFromHistory(history) {
  const cutoff = dateKeyOffset(-6);
  const recent = (history || []).filter(function (h) { return h.date >= cutoff; });
  return {
    points: recent.reduce(function (sum, h) { return sum + h.points; }, 0),
    games: recent.length
  };
}


/* =========================================================================
   THE CLOCK
   One clock for the whole quiz: it starts when question 1 appears and
   stops when the last answer is submitted. There is no per-question limit.
   ========================================================================= */

/** Seconds since question 1 appeared. */
function secondsSoFar() {
  if (!state.startedAt) return 0;
  return Math.floor((Date.now() - state.startedAt) / 1000);
}

/** 95 seconds → "01:35" (for the clock in the top bar). */
function formatClock(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

/** 95 seconds → "1m 35s" (for the results screen and the saved score). */
function formatDuration(totalSeconds) {
  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
}

/** Starts the clock, optionally already part-way through a resumed run. */
function startClock(fromSeconds) {
  state.startedAt = Date.now() - (fromSeconds || 0) * 1000;
  updateClock();
  clearInterval(state.tickTimer);
  state.tickTimer = setInterval(updateClock, 1000);
}

function stopClock() {
  clearInterval(state.tickTimer);
  state.tickTimer = null;
  state.elapsed = secondsSoFar();
}

function updateClock() {
  const el = document.getElementById("q-timer");
  if (el) el.textContent = formatClock(secondsSoFar());
}


/* =========================================================================
   THE QUIZ
   ========================================================================= */

/** Sets up a fresh run and shows question 1. */
async function startQuiz() {
  // The questions were loaded at start-up (sheet, draft preview or samples)
  if (state.questions.length === 0 || state.starting) return;
  state.starting = true;

  try {
    // The clock must not start until any pictures are ready
    await waitForImages();

    state.current = 0;
    state.points = 0;
    state.elapsed = 0;
    state.outcomes = [];
    state.inRun = true;
    state.runPhase = "question";
    state.runVerdict = null;

    // A draft preview is a rehearsal and must not reach the statistics.
    if (state.quizMode !== "preview") recordRunStart();

    // Dims the decorative corner icons while a quiz is in progress
    document.getElementById("crt").classList.add("is-playing");

    startClock();
    showQuestion();
    showScreen("screen-question");
    focusAnswerBox();
  } finally {
    state.starting = false;
  }
}

/**
 * Puts a part-done run back on the screen it was left on.
 *   instant — true on a page load, where there is nothing to flash away
 *             from; false when CONTINUE PLAYING was pressed.
 * Returns false if there was no run to pick up.
 */
async function resumeQuiz(instant) {
  const run = savedRun();
  if (!run || state.starting) return false;
  state.starting = true;

  try {
    await waitForImages();

    state.current = run.current;
    state.points = run.points;
    state.outcomes = (run.outcomes || []).slice();
    state.elapsed = 0;
    state.declined = [];
    state.inRun = true;

    // recordRunStart() is deliberately NOT called again: this is the same
    // run carrying on, and starting it afresh would reset how far the
    // admin's drop-out figures think this player got.
    document.getElementById("crt").classList.add("is-playing");
    startClock(run.elapsed || 0);

    const verdict = run.phase === "verdict" ? run.verdict : null;
    if (verdict) {
      const question = state.questions[state.current];
      const parts = partsOf(question);
      const missed = (verdict.missed || [])
        .map(function (i) { return parts[i]; })
        .filter(Boolean);
      state.lastAnswer = verdict.last || "";
      // The clock had already stopped if this was the last question
      if (verdict.isLast) stopClock();
      showVerdictScreen(verdict.outcome, verdict.earned, question, missed,
                        verdict.isLast, { restored: true, instant: instant });
    } else {
      showQuestion();
      if (instant) activateScreen("screen-question");
      else showScreen("screen-question");
      focusAnswerBox();
    }
    return true;
  } finally {
    state.starting = false;
  }
}

/** Draws the current question, in whichever style it needs. */
function showQuestion() {
  cancelAutocorrect();    // nothing from the last question may fire on this one
  const q = state.questions[state.current];
  const total = state.questions.length;

  // Top bar
  document.getElementById("q-counter").textContent =
    `Q.${String(state.current + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;

  // Progress dots: filled for questions already answered
  const dots = document.getElementById("q-dots");
  dots.innerHTML = "";
  for (let i = 0; i < total; i++) {
    const dot = document.createElement(i < state.current ? "b" : "span");
    dot.textContent = i < state.current ? "●" : "○";
    dots.appendChild(dot);
  }

  document.getElementById("q-points").textContent =
    "★ " + q.points + (q.points === 1 ? " PT" : " PTS");

  const textEl = document.getElementById("q-text");
  textEl.textContent = q.text;
  // Long questions get smaller type so they never push the answers off screen
  textEl.classList.toggle("question--long", q.text.length > 60);
  textEl.classList.toggle("question--xlong", q.text.length > 200);   // paragraph-length: smaller still, on wide screens
  showQuestionImage(q);
  showQuestionMedia(q);
  showPartsHint(q);

  const textBox = document.getElementById("q-type-text");
  const mcqBox  = document.getElementById("q-type-mcq");

  if (q.type === "mcq") {
    textBox.hidden = true;
    mcqBox.hidden = false;
    // The boxes from the last typed question would otherwise stay in the
    // page, still holding what was typed, and flip this button to SUBMIT.
    document.getElementById("answer-inputs").innerHTML = "";
    clearHints();
    buildOptions(q);
    updateSubmitButton();      // nothing to type here, so this reads SKIP
  } else {
    mcqBox.hidden = true;
    textBox.hidden = false;
    document.getElementById("answer-error").textContent = "";
    state.declined = [];
    buildAnswerInputs(partsOf(q).length);
    clearHints();
    updateSubmitButton();
  }

  // This question is where a refresh should come back to
  state.runPhase = "question";
  state.runVerdict = null;
  state.questionShownAt = Date.now();
  saveRun();
}

/**
 * The button under the answer area is two buttons in one.
 *
 * With every box empty there is nothing to submit, and the only thing it
 * can honestly offer is a way past the question — so it reads SKIP and is
 * drawn as quietly as the sign-in button on the front page. The moment
 * anything is typed it becomes the screen's one primary action, SUBMIT.
 * A multiple-choice question has no box to type in (tapping an option
 * answers at once), so on those it simply stays SKIP.
 */
function updateSubmitButton() {
  const btn = document.getElementById("btn-submit");
  if (!btn) return;
  const typed = Array.prototype.some.call(
    document.querySelectorAll("#answer-inputs input"),
    function (input) { return input.value.trim() !== ""; }
  );
  btn.classList.toggle("is-skip", !typed);
  btn.dataset.mode = typed ? "submit" : "skip";
  setButtonLabel("btn-submit", typed ? "SUBMIT" : "SKIP", { icon: typed });
}

/**
 * SKIP: the question is given up on and the game moves straight to the next
 * one — no verdict screen, no points. It is recorded as "skipped": it moves
 * the dots and the run forward like any other question, scores nothing, and
 * is not counted as an answer. There is no way back to it. The answer is
 * still shown in the review on the results screen, like any other miss.
 */
function skipQuestion() {
  cancelAutocorrect();
  // A quick double-click would otherwise skip this question and then the
  // next one before the player has even seen it.
  if (Date.now() - (state.questionShownAt || 0) < 500) return;

  const isLastQuestion = state.current === state.questions.length - 1;
  if (isLastQuestion) stopClock();

  state.lastAnswer = "";
  // Its own result, not "wrong": a skipped question was never answered, and
  // anything that rewards finishing the quiz by answering (a speed bonus,
  // say) has to be able to tell the two apart.
  state.outcomes.push("skipped");
  if (state.quizMode !== "preview") recordRunProgress(state.outcomes.length);

  advance();
}

/**
 * Puts the cursor in the first answer box of a typed question, so a player
 * on a computer can just start typing. Skipped on touch screens, where it
 * would pop the keyboard up over the question. Must run AFTER the question
 * screen is showing — a hidden box can't take focus.
 */
function focusAnswerBox() {
  const first = document.getElementById("answer-input");
  const typed = !document.getElementById("q-type-text").hidden;
  if (first && typed && window.matchMedia("(pointer: fine)").matches) first.focus();
}

/**
 * For a question with several answer parts, a small line telling the player
 * how many answers it wants and what each is worth, e.g. "2 ANSWERS · 2 + 2 PTS".
 * Hidden for ordinary one-answer questions.
 */
function showPartsHint(question) {
  const hint = document.getElementById("q-hint");
  const parts = question.type === "text" ? partsOf(question) : [];
  if (parts.length < 2) {
    hint.hidden = true;
    return;
  }
  hint.textContent = parts.length + " ANSWERS · " +
    parts.map(function (p) { return p.points; }).join(" + ") + " PTS";
  hint.hidden = false;
}

// Multi-part questions are phrased algebra-style ("name X and Y"), so the
// boxes are labelled to match rather than counted — falls back to a number
// past Z, which a real question should never actually reach.
const PART_LABELS = ["X", "Y", "Z"];

/**
 * Builds one text box per answer part and returns the first. Enter moves to
 * the next box, and submits from the last one. (The first box keeps the id
 * "answer-input".)
 */
function buildAnswerInputs(count) {
  const box = document.getElementById("answer-inputs");
  box.innerHTML = "";
  box.classList.toggle("answer-inputs--multi", count > 1);

  for (let i = 0; i < count; i++) {
    const label = PART_LABELS[i] || String(i + 1);

    // Each box keeps its own "did you mean?" bubble, so on a multi-part
    // question it's never in doubt which answer is being asked about
    const slot = document.createElement("div");
    slot.className = "answer-slot";

    const input = document.createElement("input");
    input.className = "input";
    input.type = "text";
    input.maxLength = 40;
    input.autocomplete = "off";
    input.placeholder = count === 1 ? "TYPE YOUR ANSWER" : "ANSWER '" + label + "'";
    input.setAttribute("aria-label", count === 1 ? "Your answer" : "Answer " + label + " of " + count);
    if (i === 0) input.id = "answer-input";

    input.addEventListener("keydown", function (event) {
      if (event.key !== "Enter") return;
      const next = box.children[i + 1];
      if (next) next.querySelector("input").focus();
      else submitTypedAnswer();
    });
    input.addEventListener("input", function (event) {
      document.getElementById("answer-error").textContent = "";
      // Typing is an answer in itself: the suggestion steps out of the way
      if (slot.classList.contains("has-hint")) dismissHint(slot, "edited");
      updateSubmitButton();
      // Every keystroke restarts the wait; a phone keyboard mid-composition
      // isn't a pause, so that waits for the composition to finish
      if (!event.isComposing) scheduleAutocorrect(input);
    });
    input.addEventListener("compositionend", function () { scheduleAutocorrect(input); });

    slot.appendChild(input);
    slot.appendChild(buildHintBubble(slot));
    box.appendChild(slot);
  }
  return box.querySelector("input");
}

/**
 * The small "did you mean?" bubble that sits under one answer box. Built
 * once with the box and shown only when that answer looks like a slip.
 */
function buildHintBubble(slot) {
  const hint = document.createElement("div");
  hint.className = "hint";
  hint.hidden = true;

  const text = document.createElement("p");
  text.className = "hint__text";

  const accept = document.createElement("button");
  accept.className = "hint__btn hint__btn--yes";
  accept.type = "button";
  accept.textContent = "USE";
  accept.title = "Use this spelling";
  accept.setAttribute("aria-label", "Use this spelling");
  accept.addEventListener("click", function () { dismissHint(slot, "accepted"); });

  const reject = document.createElement("button");
  reject.className = "hint__btn hint__btn--no";
  reject.type = "button";
  reject.textContent = "KEEP";
  reject.title = "Keep what I typed";
  reject.setAttribute("aria-label", "Keep what I typed");
  reject.addEventListener("click", function () { dismissHint(slot, "declined"); });

  const acts = document.createElement("div");
  acts.className = "hint__acts";
  acts.appendChild(accept);
  acts.appendChild(reject);

  hint.appendChild(text);
  hint.appendChild(acts);
  return hint;
}

/**
 * Shows the question's picture above the answer area, or hides the frame
 * if there isn't one. If the picture won't load, a small note takes its
 * place and the question can still be answered.
 */
function showQuestionImage(question) {
  const frame = document.getElementById("q-image");
  const img   = document.getElementById("q-image-img");
  const note  = document.getElementById("q-image-fail");

  const zoom = document.getElementById("q-image-zoom");
  if (!question.image) {
    frame.hidden = true;
    zoom.hidden = true;
    img.removeAttribute("src");
    return;
  }

  img.hidden = false;
  note.hidden = true;
  zoom.hidden = true;
  img.onload  = function () { img.hidden = false; note.hidden = true; zoom.hidden = false; };
  img.onerror = function () { img.hidden = true;  note.hidden = false; zoom.hidden = true; };
  frame.hidden = false;
  // The zoom view shows the picture as it was uploaded, not the light copy
  img.dataset.full = question.imageFull || question.image;
  img.src = question.image;
}

/**
 * Shows this question's clip, if it has one, and gives it its source — which
 * is also the moment anything starts downloading. Pictures are fetched for
 * the whole quiz up front (startImagePreload), but a clip can be hundreds of
 * times the size, so it waits until its own question is on screen, and even
 * then only fetches its opening metadata (a few KB) until play is pressed.
 * That much is worth fetching: it's what makes a dead link show up as
 * "CLIP UNAVAILABLE" straight away rather than only once someone presses
 * play, and it gives the player its running time.
 */
function showQuestionMedia(question) {
  const frame = document.getElementById("q-media");
  if (!frame) return;              // not on the player page

  stopQuestionMedia();             // whatever the last question had, gone
  const media = question.media;
  if (!media) return;

  frame.hidden = false;
  frame.classList.toggle("q-media--audio", media.kind === "audio");
  frame.classList.toggle("q-media--video", media.kind !== "audio");

  if (media.embed) {
    const embed = document.getElementById("q-media-embed");
    embed.hidden = false;
    embed.src = media.url;
    return;
  }

  const player = document.getElementById(media.kind === "audio" ? "q-media-audio" : "q-media-video");
  const note = document.getElementById("q-media-fail");
  player.hidden = false;
  player.onerror = function () { player.hidden = true; note.hidden = false; };
  player.src = media.url;
}

/**
 * Stops and unloads whatever was playing. Called whenever the question
 * screen is left (see showScreen) — without it a clip would carry on
 * playing underneath the verdict and results screens.
 */
function stopQuestionMedia() {
  const frame = document.getElementById("q-media");
  if (!frame) return;

  ["q-media-audio", "q-media-video"].forEach(function (id) {
    const player = document.getElementById(id);
    player.pause();
    player.removeAttribute("src");
    player.load();                 // drops anything already buffered
    player.hidden = true;
  });

  // For an embed there's no pause to call from out here — blanking the src
  // is what actually stops a YouTube or Drive clip.
  const embed = document.getElementById("q-media-embed");
  embed.removeAttribute("src");
  embed.hidden = true;

  document.getElementById("q-media-fail").hidden = true;
  frame.hidden = true;
}

/** Builds the four A/B/C/D buttons for a multiple-choice question. */
function buildOptions(question) {
  const box = document.getElementById("q-type-mcq");
  const letters = ["A", "B", "C", "D"];
  box.innerHTML = "";

  // Two narrow columns can't hold a wordy option without wrapping it to
  // three lines, so a long set takes one per row instead.
  const longest = question.options.reduce(function (n, text) {
    return Math.max(n, String(text).length);
  }, 0);
  box.classList.toggle("options--stacked", longest > 12);

  question.options.forEach(function (optionText, index) {
    const btn = document.createElement("button");
    btn.className = "option";
    btn.innerHTML =
      `<span class="option__letter">${letters[index]}</span>` +
      `<span class="option__text"></span>`;
    btn.querySelector(".option__text").textContent = optionText;

    // Tapping an option answers straight away — no separate submit
    btn.addEventListener("click", function () {
      playClickSound();
      disableOptions();
      btn.classList.add("is-chosen");     // the picked one stays bright
      state.lastAnswer = optionText;      // shown back on the verdict screen
      const right = index === question.correct;
      finishQuestion(right ? "right" : "wrong", right ? question.points : 0, []);
    });

    box.appendChild(btn);
  });
}

/** Stops further taps once an option has been chosen. */
function disableOptions() {
  document.querySelectorAll("#q-type-mcq .option").forEach(function (btn) {
    btn.disabled = true;
  });
}

/* ---- Forgiving answer matching -----------------------------------------
   Players were losing points to slips that aren't wrong answers: a capital
   letter, a stray hyphen, two letters typed the wrong way round. Matching
   now runs in three steps:

     1. Tidy up    — case, spacing, accents and incidental punctuation are
                     stripped from both sides. These never cost a point and
                     never interrupt: "  josé-maria " matches "Jose Maria".
     2. Exact      — the tidied strings match. Correct, silently, as before.
     3. Near miss  — one typo-shaped edit away. The player is asked to
                     confirm rather than being given it, and the clock keeps
                     running, so the help costs them time.

   Anything further out is wrong, exactly as it was.
------------------------------------------------------------------------- */

/**
 * Trims, lower-cases and tidies an answer so that the things nobody should
 * lose a point over are gone before anything is compared.
 */
function normalizeAnswer(value) {
  return String(value)
    .normalize("NFD")                   // split accented letters from their marks
    .replace(/[̀-ͯ]/g, "")    // ...and drop the marks: "José" → "Jose"
    .toLowerCase()
    .replace(/['’`]/g, "")              // o'brien → obrien
    .replace(/[-–—_/]+/g, " ")          // co-operate → co operate
    .replace(/[.,;:!?]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The same answer with its spaces closed up, so spacing alone never decides. */
function despace(value) {
  return value.replace(/ /g, "");
}

/** Damerau-Levenshtein: edits apart, counting a swap of two letters as one. */
function editDistance(a, b) {
  const grid = [];
  for (let i = 0; i <= a.length; i++) {
    grid.push(new Array(b.length + 1).fill(0));
    grid[i][0] = i;
  }
  for (let j = 0; j <= b.length; j++) grid[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i][j] = Math.min(grid[i - 1][j] + 1,
                            grid[i][j - 1] + 1,
                            grid[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        grid[i][j] = Math.min(grid[i][j], grid[i - 2][j - 2] + 1);
      }
    }
  }
  return grid[a.length][b.length];
}

// Below three letters a single typo is most of the word, so nothing is offered
const MIN_FORGIVEN_LENGTH = 3;
// A whole phrase never gets more than this many slips, however long it is
const PHRASE_MAX_EDITS = 4;

/**
 * How many edits (a missing, extra or wrong letter, or two letters swapped)
 * a typed answer may be from the accepted one and still count as a slip.
 * Judged on the spaces-closed strings, by the LONGER of the two.
 *   one word     1–4 letters → 1,  5–8 → 2,  9 or more → 3
 *   several words up to 4 across the whole phrase, but never more than a
 *                 quarter of its letters — otherwise a short phrase like
 *                 "New York" would swallow "Newark".
 */
function allowedEdits(typedKey, answerKey, isPhrase) {
  const longest = Math.max(typedKey.length, answerKey.length);
  if (isPhrase) return Math.max(1, Math.min(PHRASE_MAX_EDITS, Math.floor(longest / 4)));
  if (longest <= 4) return 1;
  if (longest <= 8) return 2;
  return 3;
}

/* British and American spellings. Players shouldn't lose a point (or be
   "corrected") for the other side of the Atlantic, so both sides are folded
   to one form before comparing: "Flavours" and "Flavors" are the same answer.
   Only whole-word endings are touched, so "four", "hour" and "rise" are safe. */
const SPELLING_RULES = [
  [/^([a-z]{2,})our(s|ed|ing)?$/i, "$1or$2"],            // colour → color
  [/^([a-z]{3,})is(e|es|ed|ing|ation|ations)$/i, "$1iz$2"], // organise → organize
  [/^([a-z]{3,})yse(s|d)?$/i, "$1yze$2"],                // analyse → analyze
  [/^([a-z]{3,}[bt])re(s)?$/i, "$1er$2"],                // centre → center
  [/^([a-z]{2,}[aeiou])ll(ed|ing|er|ers)$/i, "$1l$2"]    // travelled → traveled
];

/** One word in its American spelling, or unchanged if no rule applies. */
function americanWord(word) {
  for (let i = 0; i < SPELLING_RULES.length; i++) {
    if (SPELLING_RULES[i][0].test(word)) {
      return word.replace(SPELLING_RULES[i][0], SPELLING_RULES[i][1]);
    }
  }
  return word;
}

/** An answer with every word in its American spelling (case kept). */
function americanSpelling(text) {
  return String(text).split(" ").map(americanWord).join(" ");
}

/** Does a typed value match any accepted spelling of this answer part? */
function partAccepts(part, typed) {
  const typedKey = despace(normalizeAnswer(americanSpelling(typed)));
  return (part.answers || []).some(function (accepted) {
    const tidy = normalizeAnswer(accepted);
    return tidy === typed || despace(tidy) === despace(typed) ||
           despace(normalizeAnswer(americanSpelling(accepted))) === typedKey;
  });
}

/**
 * The accepted spelling a typed value is clearly a slip of, as
 * { text, distance }, or null when nothing is close enough — or when two
 * different spellings are equally close, since guessing would be arbitrary.
 * `text` keeps the accepted answer's own capitals, apostrophes and spacing.
 */
function closestAccepted(part, typed, otherAnswers) {
  const typedKey = despace(typed);
  if (typedKey.length < MIN_FORGIVEN_LENGTH) return null;
  // Landing exactly on another question's answer isn't a typo
  if (otherAnswers.some(function (other) { return despace(other) === typedKey; })) return null;

  let best = null;
  let tied = false;
  (part.answers || []).forEach(function (accepted) {
    const spellings = [accepted];
    const american = americanSpelling(accepted);
    if (american !== accepted) spellings.push(american);

    spellings.forEach(function (text) {
      const tidy = normalizeAnswer(text);
      const key = despace(tidy);
      if (key.length < MIN_FORGIVEN_LENGTH) return;
      const distance = editDistance(typedKey, key);
      if (distance === 0 || distance > allowedEdits(typedKey, key, tidy.indexOf(" ") !== -1)) return;
      if (!best || distance < best.distance) {
        best = { text: text, distance: distance, key: key };
        tied = false;
      } else if (distance === best.distance && key !== best.key) {
        tied = true;
      }
    });
  });
  return best && !tied ? { text: best.text, distance: best.distance } : null;
}

/**
 * Every spelling today's quiz accepts, tidied. A typo that lands exactly on
 * one of these isn't a typo at all — it's another question's answer — so it
 * is never offered back as a correction.
 */
function acceptedAnswersInQuiz() {
  const all = [];
  state.questions.forEach(function (question) {
    partsOf(question).forEach(function (part) {
      (part.answers || []).forEach(function (accepted) {
        all.push(normalizeAnswer(accepted));
      });
    });
  });
  return all;
}

/**
 * The spelling this part was most likely reaching for, or "" if the typed
 * value isn't close enough to any of them to ask about.
 */
function nearMissFor(part, typed, otherAnswers) {
  const found = closestAccepted(part, typed, otherAnswers);
  return found ? found.text : "";
}

/**
 * Works out which answer parts the player got right.
 *   - Order doesn't matter: the right answer in the "wrong" box still counts.
 *   - A part can be won only once, so typing the same answer twice can't
 *     score two parts.
 *   - It pairs typed answers with parts the best way it can, so a part that
 *     happens to accept the same word as another can't cause a lost point.
 * Returns, for each part, the index of the typed value that won it, or -1.
 */
function matchParts(parts, typedValues) {
  const typedForPart = new Array(parts.length).fill(-1);

  function assign(t, tried) {
    for (let p = 0; p < parts.length; p++) {
      if (tried[p] || !partAccepts(parts[p], typedValues[t])) continue;
      tried[p] = true;
      if (typedForPart[p] === -1 || assign(typedForPart[p], tried)) {
        typedForPart[p] = t;
        return true;
      }
    }
    return false;
  }

  typedValues.forEach(function (_, t) {
    assign(t, new Array(parts.length).fill(false));
  });
  return typedForPart;
}

/* ---- Correcting after a pause -------------------------------------------
   When the player stops typing for AUTOCORRECT_PAUSE_MS, an answer that is
   clearly a slip of an accepted one is swapped for it, in the accepted
   answer's own capitals and punctuation. This only edits the box: nothing is
   submitted, scored or advanced, and the player can keep editing. The
   submit-time check below still works exactly as before.
------------------------------------------------------------------------- */
const AUTOCORRECT_PAUSE_MS = 700;

/** Cancels every pending correction (new question, submit, skip). */
function cancelAutocorrect() {
  document.querySelectorAll("#answer-inputs input").forEach(function (input) {
    clearTimeout(input._autocorrectTimer);
    input._autocorrectTimer = null;
  });
}

/** (Re)starts the wait for one box. */
function scheduleAutocorrect(input) {
  clearTimeout(input._autocorrectTimer);
  const questionIndex = state.current;
  input._autocorrectTimer = setTimeout(function () {
    input._autocorrectTimer = null;
    if (state.current !== questionIndex || !input.isConnected) return;
    autocorrectBox(input);
  }, AUTOCORRECT_PAUSE_MS);
}

/** Replaces this box's text with the accepted spelling, if one is clear. */
function autocorrectBox(input) {
  const q = state.questions[state.current];
  if (!q || document.getElementById("q-type-text").hidden) return;
  if (input.closest(".answer-slot").classList.contains("has-hint")) return;

  const typed = normalizeAnswer(input.value);
  if (!typed) input._autocorrected = null;     // starting over
  if (!typed || state.declined.indexOf(typed) !== -1) return;

  const parts = partsOf(q);
  // What the other boxes already hold, so a part they've won isn't offered twice
  const others = Array.prototype.filter.call(
    document.querySelectorAll("#answer-inputs input"),
    function (box) { return box !== input; }
  ).map(function (box) { return normalizeAnswer(box.value); }).filter(Boolean);
  const taken = matchParts(parts, others);

  // Right letters, wrong spacing ("kingsspeech"): set it in the accepted
  // answer's own form, "King's Speech". Only when one answer fits.
  const respaced = [];
  parts.forEach(function (part, p) {
    if (taken[p] !== -1) return;
    (part.answers || []).forEach(function (accepted) {
      const tidy = normalizeAnswer(accepted);
      if (despace(tidy) === despace(typed) && tidy !== typed && respaced.indexOf(accepted) === -1) {
        respaced.push(accepted);
      }
    });
  });
  if (respaced.length === 1 && parts.every(function (part) {
        return !(part.answers || []).some(function (a) { return normalizeAnswer(a) === typed; });
      })) {
    input.value = respaced[0];
    input._autocorrected = respaced[0];
    updateSubmitButton();
    return;
  }

  // Already a valid spelling of some part: the player's own is kept
  if (parts.some(function (part) { return partAccepts(part, typed); })) return;

  const otherAnswers = acceptedAnswersInQuiz();
  let best = null;
  let tied = false;
  parts.forEach(function (part, p) {
    if (taken[p] !== -1) return;
    const found = closestAccepted(part, typed, otherAnswers);
    if (!found) return;
    if (!best || found.distance < best.distance) { best = found; tied = false; }
    else if (found.distance === best.distance && found.text !== best.text) tied = true;
  });
  if (!best || tied) return;

  // Once corrected, a player who edits it back isn't fought over it again
  if (input._autocorrected === best.text) return;
  input._autocorrected = best.text;
  input.value = best.text;
  updateSubmitButton();
}

/** Runs when "SUBMIT" is pressed on a typed question. */
function submitTypedAnswer() {
  cancelAutocorrect();
  const q = state.questions[state.current];
  const parts = partsOf(q);
  const slots = Array.prototype.slice.call(document.querySelectorAll("#answer-inputs .answer-slot"));

  // Empty boxes are fine (answering only one part is allowed) — all empty isn't
  const filled = slots.map(function (slot) {
    return { slot: slot, value: normalizeAnswer(slot.querySelector("input").value) };
  }).filter(function (entry) { return entry.value; });

  if (filled.length === 0) {
    document.getElementById("answer-error").textContent =
      parts.length > 1 ? "FILL IN AT LEAST ONE ANSWER" : "TYPE AN ANSWER FIRST";
    slots[0].querySelector("input").focus();
    return;
  }

  playClickSound();

  const typed = filled.map(function (entry) { return entry.value; });
  // Kept so the verdict screen can show it back to them
  state.lastAnswer = typed.join("  +  ");
  const typedForPart = matchParts(parts, typed);
  const won = typedForPart.map(function (t) { return t !== -1; });

  // Anything typed that didn't win a part outright may still be a slip. Ask
  // about those, next to the box they came from, rather than marking them
  // wrong. The clock keeps running: the correction is help, and help costs
  // time. Suggestions the player has already waved away aren't raised again.
  const spent = typedForPart.filter(function (t) { return t !== -1; });
  const otherAnswers = acceptedAnswersInQuiz();
  let asked = 0;

  parts.forEach(function (part, p) {
    if (won[p]) return;
    for (let t = 0; t < typed.length; t++) {
      if (spent.indexOf(t) !== -1) continue;
      if (state.declined.indexOf(typed[t]) !== -1) continue;
      const suggestion = nearMissFor(part, typed[t], otherAnswers);
      if (!suggestion) continue;
      spent.push(t);
      showHint(filled[t].slot, typed[t], suggestion);
      asked++;
      return;
    }
  });

  // Nothing to ask about: mark it as it stands
  if (asked === 0) scoreTypedAnswer(parts, won);
}

/** Totals up a typed question once every part has been settled. */
function scoreTypedAnswer(parts, won) {
  const earned = parts.reduce(function (sum, part, i) { return sum + (won[i] ? part.points : 0); }, 0);
  const missed = parts.filter(function (part, i) { return !won[i]; });
  const outcome = missed.length === 0 ? "right" : (earned > 0 ? "partial" : "wrong");

  finishQuestion(outcome, earned, missed);
}

/** Opens one answer box's bubble on the spelling it was probably reaching for. */
function showHint(slot, typed, suggestion) {
  const hint = slot.querySelector(".hint");
  hint.querySelector(".hint__text").textContent =
    "“" + typed.toUpperCase() + "” → “" + String(suggestion).toUpperCase() + "”";
  hint.dataset.suggestion = suggestion;
  hint.dataset.typed = typed;
  hint.hidden = false;
  slot.classList.add("has-hint");
  document.getElementById("btn-submit").disabled = true;
}

/**
 * Closes one bubble.
 *   "accepted" — the suggested spelling is written into the box
 *   "declined" — what they typed stands, and isn't queried again
 *   "edited"   — they started retyping, so the suggestion steps aside
 * Once the last bubble is gone the answer is marked, except when the player
 * is mid-edit, where pressing submit is theirs to do.
 */
function dismissHint(slot, how) {
  const hint = slot.querySelector(".hint");
  if (hint.hidden) return;

  if (how === "accepted") {
    slot.querySelector("input").value = hint.dataset.suggestion;
    updateSubmitButton();        // a box that was empty now holds an answer
    playClickSound();
  } else {
    // Both a refusal and a retype retire the suggestion for this question,
    // so re-submitting can't put the same bubble straight back up
    state.declined.push(hint.dataset.typed);
    if (how === "declined") playClickSound();
  }

  hint.hidden = true;
  slot.classList.remove("has-hint");

  if (document.querySelector("#answer-inputs .answer-slot.has-hint")) return;

  document.getElementById("btn-submit").disabled = false;
  if (how !== "edited") submitTypedAnswer();
}

/** Clears every bubble, for a fresh question. */
function clearHints() {
  document.querySelectorAll("#answer-inputs .answer-slot").forEach(function (slot) {
    slot.classList.remove("has-hint");
    const hint = slot.querySelector(".hint");
    if (hint) hint.hidden = true;
  });
  const submit = document.getElementById("btn-submit");
  if (submit) submit.disabled = false;
}

/**
 * Records the points and shows the matching screen.
 *   outcome — "right" (all of it), "partial" (some parts) or "wrong"
 *   earned  — points won
 *   missed  — the answer parts the player didn't get
 */
function finishQuestion(outcome, earned, missed) {
  const q = state.questions[state.current];
  const isLastQuestion = state.current === state.questions.length - 1;

  // The clock runs until the final answer is in
  if (isLastQuestion) stopClock();

  state.points += earned;
  state.outcomes.push(outcome);
  if (state.quizMode !== "preview") recordRunProgress(state.outcomes.length);

  showVerdictScreen(outcome, earned, q, missed, isLastQuestion);
}

/**
 * Writes the rank on the results screen. A dash means there is no rank —
 * a guest, or a preview — so the "#" and "TODAY" around it step aside
 * rather than dressing a dash up as a position.
 */
function setResultRank(value) {
  const el = document.getElementById("result-rank");
  if (!el) return;
  const text = String(value);
  el.textContent = text;
  const row = document.getElementById("result-rank-row");
  if (row) row.classList.toggle("results__row--unranked", text === "—" || text === "…");
}

/**
 * Writes a button's words, keeping the drawn play triangle in front of
 * them. Buttons whose label changes go through here so the icon is never
 * wiped out by a plain textContent assignment.
 */
function setButtonLabel(id, words, options) {
  const btn = document.getElementById(id);
  if (!btn) return;
  const icon = !options || options.icon !== false;
  btn.innerHTML = icon ? '<span class="btn__ico" aria-hidden="true"></span>' : "";
  btn.appendChild(document.createTextNode(words));
}

/** The answer parts as one line, e.g. "EIFFEL TOWER + STATUE OF LIBERTY". */
function describeParts(parts) {
  return parts.map(function (part) { return part.answers[0]; }).join("  +  ");
}

/* ---- The verdict screen ------------------------------------------------
   One screen for all three outcomes. Everything that differs between them
   is in this table, so "what does PARTLY RIGHT look like" is one place to
   read and one place to change.
   ------------------------------------------------------------------------ */
const VERDICTS = {
  right:   { word: "NAILED IT!",   mark: "✦", markClass: "",                     tone: "verdict--right" },
  partial: { word: "PARTLY RIGHT", mark: "",  markClass: "verdict__mark--half",  tone: "verdict--partial" },
  wrong:   { word: "TOUGH ONE!",   mark: "",  markClass: "verdict__mark--x",     tone: "verdict--wrong" }
};

/**
 * Shows the verdict for the question just answered.
 *   outcome — "right", "partial" or "wrong"
 *   pointsWon, question, missedParts, isLastQuestion — as finishQuestion has them
 */
function showVerdictScreen(outcome, pointsWon, question, missedParts, isLastQuestion, options) {
  const restored = Boolean(options && options.restored);
  const spec   = VERDICTS[outcome] || VERDICTS.wrong;
  const screen = document.getElementById("screen-verdict");
  const line   = document.getElementById("verdict-line");
  const mark   = document.getElementById("verdict-mark");

  // Status line
  line.className = "verdict " + spec.tone;
  mark.className = "verdict__mark " + spec.markClass;
  mark.textContent = spec.mark;
  document.getElementById("verdict-word").textContent = spec.word;

  // The screen itself carries the outcome, so the stylesheet can key its
  // entrance animations off one class instead of three screen ids.
  screen.classList.remove("is-right", "is-partial", "is-wrong");
  screen.classList.add("is-" + outcome);

  // Points won — the zero on a wrong answer stays quiet
  const pointsEl = document.getElementById("verdict-points");
  pointsEl.classList.toggle("points--zero", pointsWon === 0);

  // Partly right: how much of it they got
  const sub = document.getElementById("verdict-sub");
  if (outcome === "partial") {
    const total = partsOf(question).length;
    sub.textContent = (total - missedParts.length) + " OF " + total + " CORRECT";
    sub.hidden = false;
  } else {
    sub.hidden = true;
  }

  // What they said, and what was wanted. Nothing to reveal when they got
  // the whole thing, so the panel goes entirely.
  const reveal = document.getElementById("verdict-reveal");
  if (outcome === "right") {
    reveal.hidden = true;
  } else {
    const partial = outcome === "partial";
    document.getElementById("verdict-tag").innerHTML =
      (partial ? "ALMOST HAD IT! " : "HERE'S THE ANSWER ") + "<b>&gt;&gt;</b>";
    document.getElementById("verdict-answer-label").textContent =
      partial ? "YOU MISSED" : "THE ANSWER";
    document.getElementById("verdict-answer").textContent = partial
      ? describeParts(missedParts)
      : (question.type === "mcq" ? question.options[question.correct]
                                 : describeParts(partsOf(question)));

    // Only worth showing when there is something to compare it against —
    // and never on a partly right answer, where part of what they said was
    // right and quoting it back reads as if it weren't.
    const saidRow = document.getElementById("verdict-said-row");
    const said = state.lastAnswer;
    if (!partial && said) {
      document.getElementById("verdict-said").textContent = said;
      saidRow.hidden = false;
    } else {
      saidRow.hidden = true;
    }
    reveal.hidden = false;
  }

  setTotal("verdict-total", state.points);

  // Where this leaves them in the run
  const answered = state.outcomes.length;
  const total = state.questions.length;
  const pips = document.getElementById("verdict-progress");
  pips.innerHTML = "";
  for (let i = 0; i < total; i++) {
    const pip = document.createElement("i");
    if (i < answered) pip.className = "is-done";
    pips.appendChild(pip);
  }
  pips.setAttribute("aria-label", answered + " of " + total + " answered");

  setButtonLabel("btn-verdict-next", isLastQuestion ? "SEE RESULTS" : "NEXT QUESTION");

  // This verdict is where a refresh should come back to. The missed parts
  // are kept as positions in the question's own list, since the parts
  // themselves can't be written to storage and read back as the same things.
  const allParts = partsOf(question);
  state.runPhase = "verdict";
  state.runVerdict = {
    outcome: outcome,
    earned: pointsWon,
    missed: (missedParts || []).map(function (part) { return allParts.indexOf(part); })
                               .filter(function (i) { return i !== -1; }),
    last: state.lastAnswer || "",
    isLast: isLastQuestion
  };
  saveRun();

  // Coming back to a verdict after a refresh: it is already settled, so it
  // is simply shown. Replaying the fanfare and the shake would be the game
  // reacting to something the player did minutes ago.
  if (restored) {
    if (options && options.instant) activateScreen("screen-verdict");
    else showScreen("screen-verdict");
    pointsEl.textContent = "+" + pointsWon + " PTS";
    return;
  }

  showScreen("screen-verdict");

  if (outcome === "right") {
    rightFlash();
    playCorrectSound();
  } else if (outcome === "partial") {
    playPartialSound();
  } else {
    shakeScreen("screen-verdict");
    playWrongSound();
  }
  countUpPoints(pointsEl, pointsWon);
}

/** Moves on to the next question, or to the results. */
function advance() {
  playClickSound();

  if (state.current < state.questions.length - 1) {
    state.current += 1;
    showQuestion();
    showScreen("screen-question");
    focusAnswerBox();
  } else {
    showResults();
  }
}

/**
 * The end of a run: saves the score, works out today's rank and
 * fills in the results screen.
 */
async function showResults() {
  const timeDisplay = formatDuration(state.elapsed);

  // The name is worked out again here, not reused from when START was
  // pressed. Sign-in now finishes in the background rather than holding the
  // opening screen up, so a player can begin a run a moment before their
  // account is recognised — and the run must still save under their real
  // name, never the placeholder a guest would have had.
  if (state.authUser) state.playerName = state.authUser.name;

  // The player's own line on today's leaderboard
  state.myEntry = {
    name: state.playerName,
    uid: state.authUser ? state.authUser.uid : null,
    points: state.points,
    time_seconds: state.elapsed,
    time_display: timeDisplay,
    // Which questions went right, part-right or wrong. Saved with the score
    // so the admin page can show which question a day's players struggled
    // with — until now this only ever lived on the player's own device.
    outcomes: state.outcomes.slice()
  };

  // A draft preview is a rehearsal: nothing is saved and the admin can
  // run it again. A real run counts, and locks this browser for today.
  const isPreview = state.quizMode === "preview";
  if (!isPreview) {
    markPlayedToday({ points: state.points, time_display: timeDisplay, time_seconds: state.elapsed, outcomes: state.outcomes.slice() });
  }

  document.getElementById("result-score").textContent = state.points;
  document.getElementById("result-max").textContent = maxPossiblePoints();
  document.getElementById("result-time").textContent = timeDisplay.toUpperCase();
  setResultRank("…");   // until it's known

  // Only an unsigned-in guest, on a real run, with a database to save
  // to, gets offered the chance to claim their score.
  const guestCta = document.getElementById("results-guest-cta");
  guestCta.hidden = isPreview || Boolean(state.authUser) || !firebase.ready;
  // Signing in is the day's one unfinished piece of business for a guest,
  // so while that panel is up it keeps the primary button to itself and
  // SHARE steps back. Signed in, there is nothing left to claim and
  // sharing becomes the thing to do next.
  document.getElementById("btn-results-share")
    .classList.toggle("btn--outline", !guestCta.hidden);
  // Stays hidden until the write has actually gone through, below — a tick
  // that appears before the save would be a promise the app can't keep.
  document.getElementById("results-guest-saved").hidden = true;
  // This is exactly when a guest may reach for SIGN IN, so have it ready.
  if (!document.getElementById("results-guest-cta").hidden) ensureAuth();
  renderReview(document.getElementById("review-results"), "review-results");

  showScreen("screen-results");
  updateResultsFold();
  playFanfareSound();

  if (isPreview) {
    setResultRank("—");
    return;
  }

  // Saving and ranking happen after the screen is up, so a slow
  // connection never leaves the player staring at a blank screen.
  if (firebase.ready && state.authUser) {
    const savedEl = document.getElementById("results-guest-saved");
    try {
      await withRetry(function () { return saveScoreToFirebase(state.myEntry); },
        { timeoutSeconds: 6, label: "saving the score" });
      // Said plainly, because the whole point of signing in is that this
      // run counts — and a signed-in player shouldn't have to check.
      savedEl.textContent = "✓ SAVED TO YOUR ACCOUNT";
      savedEl.classList.remove("results-guest__saved--failed");
      savedEl.hidden = false;
    } catch (err) {
      console.warn("SideQues — score couldn't be saved.", err);
      savedEl.textContent = "✕ COULDN'T SAVE THIS RUN — CHECK YOUR CONNECTION";
      savedEl.classList.add("results-guest__saved--failed");
      savedEl.hidden = false;
    }
  } else if (!firebase.ready) {
    saveTodayEntry(state.myEntry);     // sample list, when there's no database at all
  }
  // A signed-out guest still saves no score — their run only ever lives on
  // this screen, and they stay off every leaderboard until they sign in.
  // The anonymous run record is kept for everyone either way, so the
  // analytics describe the whole room rather than half of it.
  recordRunFinish(state.myEntry);

  const rows = await loadTodayRows();
  setResultRank(rankIn(rows, state.myEntry));
}


/* =========================================================================
   SHARE
   A spoiler-free text summary of the run — the squares-and-score format
   people paste into chats — copied to the clipboard, or handed to the
   phone's own share sheet where there is one.
   ========================================================================= */
const SHARE_EMOJI = { right: "⭐", partial: "🤏🏻", wrong: "💣", skipped: "⬜" };
const SHARE_LINK = "https://sideques.vercel.app";

function buildShareText(run) {
  const marks = run.outcomes.map(function (o) { return SHARE_EMOJI[o] || SHARE_EMOJI.wrong; });
  const date = todayLabel().toLowerCase().replace(/(^|\s)([a-z])/g, function (m, sp, ch) { return sp + ch.toUpperCase(); });
  return [
    "👾 SIDEQUES",
    "📋 Quiz - " + date,
    "",
    (marks.length ? marks.join(" ") + "  " : "") + run.points + "/" + maxPossiblePoints() + (run.time ? " in " + run.time : ""),
    "",
    SHARE_LINK
  ].join("\n");
}

/** Today's run as a share-ready record: the one just finished, or the one
 *  this device saved earlier. Null when there is no saved score to share. */
function currentRun() {
  if (state.outcomes && state.outcomes.length && document.getElementById("screen-results").classList.contains("is-active")) {
    return { outcomes: state.outcomes, points: state.points, time: formatDuration(state.elapsed) };
  }
  // Runs saved before per-question results were kept (or finished on another
  // device) have no squares — they still share, as score and time alone.
  const saved = savedScoreToday();
  if (!saved || typeof saved.points !== "number") return null;
  const outcomes = Array.isArray(saved.outcomes) ? saved.outcomes : [];
  const time = typeof saved.time_seconds === "number"
    ? formatDuration(saved.time_seconds)
    : String(saved.time_display || "").toLowerCase();
  return { outcomes: outcomes, points: saved.points, time: time };
}

async function shareResult(btn) {
  const run = currentRun();
  if (!run) return;
  const text = buildShareText(run);
  const hadIcon = Boolean(btn.querySelector(".btn__ico"));
  const original = btn.textContent;

  // Phones: the native share sheet. Cancelling it isn't an error.
  if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ text: text });
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }

  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch (err) {
    const box = document.createElement("textarea");
    box.value = text;
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.appendChild(box);
    box.select();
    try { copied = document.execCommand("copy"); } catch (e) { copied = false; }
    box.remove();
  }

  btn.textContent = copied ? "✓ COPIED" : "✕ COULDN'T COPY";
  setTimeout(function () { setButtonLabel(btn.id, original, { icon: hadIcon }); }, 1800);
}


/* =========================================================================
   PICTURE ZOOM
   A small magnifier on every question picture opens it large over a
   darkened page. The quiz clock keeps running, so it isn't free time.
   ========================================================================= */
let lightboxOpener = null;

function openLightbox(src, alt, opener) {
  const box = document.getElementById("lightbox");
  if (!box || !src) return;
  document.getElementById("lightbox-img").src = src;
  document.getElementById("lightbox-img").alt = alt || "";
  lightboxOpener = opener || null;
  box.hidden = false;
  document.getElementById("lightbox-close").focus();
}

function closeLightbox() {
  const box = document.getElementById("lightbox");
  if (!box || box.hidden) return;
  box.hidden = true;
  document.getElementById("lightbox-img").removeAttribute("src");
  if (lightboxOpener) lightboxOpener.focus();
  lightboxOpener = null;
}

/** A zoom button for a picture; the picture's current src is read on click. */
function makeZoomButton(img) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "zoom-btn";
  btn.setAttribute("aria-label", "Enlarge picture");
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6M10 7v6M7 10h6"/></svg>';
  btn.addEventListener("click", function () {
    playClickSound();
    openLightbox(img.dataset.full || img.currentSrc || img.src, img.alt, btn);
  });
  return btn;
}

/* =========================================================================
   ANSWER REVIEW
   A collapsed, read-only list of today's questions and their answer key,
   shown under the results (and on the "already played" screen). It reads
   state.questions — the same data the quiz ran on — and never what the
   player typed, so it can't show a wrong answer as the right one, and it
   touches no score, rank or streak.
   ========================================================================= */

/** The answer key for one question, one line per answer part. */
function answerLines(question) {
  if (question.type === "mcq") return [question.options[question.correct]];
  return partsOf(question).map(function (part) { return part.answers[0]; });
}

/**
 * Sizes the part of the results screen above the answer review so the review
 * starts near the bottom edge of the glass: the player sees the top of its
 * card as a hint to scroll, not the whole thing.
 */
const REVIEW_PEEK_PX = 64;
function updateResultsFold() {
  const screen = document.getElementById("screen-results");
  const panel = document.querySelector(".panel");
  if (!screen || !panel) return;
  const cs = getComputedStyle(panel);
  const inner = panel.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const gap = parseFloat(getComputedStyle(screen.querySelector(".stack")).rowGap) || 0;
  screen.style.setProperty("--results-fold", Math.max(0, inner - REVIEW_PEEK_PX - gap) + "px");
}

/** Fills a slot with the review section: every question visible, each with
 *  its own collapsed answer. Leaves it empty (and hidden) if today's
 *  questions aren't there to show. */
function renderReview(slot, idPrefix) {
  slot.innerHTML = "";
  const questions = state.questions;
  const usable = questions.length > 0 && questions.every(function (q) {
    return q && q.text && answerLines(q).every(Boolean);
  });
  if (!usable) {
    slot.hidden = true;
    return;
  }
  slot.hidden = false;

  const frame = document.createElement("div");
  frame.className = "frame review";

  const heading = document.createElement("h3");
  heading.className = "review__heading";
  heading.textContent = "TODAY'S QUESTIONS & ANSWERS";
  const intro = document.createElement("p");
  intro.className = "review__intro";
  intro.textContent = "Take your time. Revisit today's questions and discover the answers.";
  frame.append(heading, intro);

  questions.forEach(function (q, i) {
    const item = document.createElement("article");
    item.className = "review__item";
    const answerId = idPrefix + "-answer-" + (i + 1);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "review__q";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", answerId);

    const label = document.createElement("span");
    label.className = "review__label";
    label.textContent = "QUESTION " + String(i + 1).padStart(2, "0");
    const chevron = document.createElement("span");
    chevron.className = "review__chevron";
    chevron.setAttribute("aria-hidden", "true");
    toggle.append(label, chevron);
    item.appendChild(toggle);

    const panel = document.createElement("div");
    panel.className = "review__panel";
    panel.id = answerId;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "Question " + (i + 1) + " and its answer");
    const inner = document.createElement("div");
    inner.className = "review__inner";

    const text = document.createElement("p");
    text.className = "review__question";
    text.textContent = q.text;
    inner.appendChild(text);

    if (q.image) {
      const img = document.createElement("img");
      img.className = "review__image";
      img.alt = "Picture for question " + (i + 1);
      img.loading = "lazy";
      img.decoding = "async";
      const figure = document.createElement("div");
      figure.className = "review__figure";
      img.onerror = function () { figure.remove(); };
      img.dataset.full = q.imageFull || q.image;
      img.src = q.image;
      figure.append(img, makeZoomButton(img));
      inner.appendChild(figure);
    }

    const ansLabel = document.createElement("p");
    ansLabel.className = "review__label review__label--answer";
    ansLabel.textContent = "CORRECT ANSWER";
    inner.appendChild(ansLabel);
    answerLines(q).forEach(function (line) {
      const p = document.createElement("p");
      p.className = "review__answer";
      p.textContent = line;
      inner.appendChild(p);
    });
    panel.appendChild(inner);
    item.appendChild(panel);

    toggle.addEventListener("click", function () {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      item.classList.toggle("is-open", open);
      playClickSound();
    });

    frame.appendChild(item);
  });

  slot.appendChild(frame);
}

/* =========================================================================
   LEADERBOARD
   ========================================================================= */

/**
 * Everyone who has played today, best first.
 * Comes from Firebase when it's connected, and from the sample list
 * when it isn't.
 */
async function loadTodayRows() {
  if (firebase.ready) {
    try {
      const rows = await withRetry(readTodayScores, { timeoutSeconds: 6, label: "reading today's scores" });
      return sortToday(rows);
    } catch (err) {
      console.warn("SideQues — couldn't read today's scores.", err);
    }
  }
  return sortToday(MOCK_TODAY.slice());
}

/** The all-time table, best first. */
async function loadAllTimeRows() {
  if (firebase.ready) {
    try {
      const rows = await withRetry(readAllTime, { timeoutSeconds: 6, label: "reading the all-time table" });
      return rows.sort(function (a, b) {
        return (b.total_points || 0) - (a.total_points || 0);
      });
    } catch (err) {
      console.warn("SideQues — couldn't read the all-time table.", err);
    }
  }
  return MOCK_ALLTIME.slice().sort(function (a, b) {
    return b.total_points - a.total_points;
  });
}

/** Everyone who's played in the last 7 days, weekly points first. Computed
 *  from the same all-time table client-side — no extra reads or billing. */
async function loadWeeklyRows() {
  let rows = MOCK_ALLTIME.slice();
  if (firebase.ready) {
    try {
      rows = await withRetry(readAllTime, { timeoutSeconds: 6, label: "reading the weekly table" });
    } catch (err) {
      console.warn("SideQues — couldn't read the weekly table.", err);
    }
  }
  return rows
    .map(function (row) {
      const week = weeklyFromHistory(row.history);
      return Object.assign({}, row, { weekly_points: week.points, weekly_games: week.games });
    })
    .filter(function (row) { return row.weekly_games > 0; })
    .sort(function (a, b) { return b.weekly_points - a.weekly_points; });
}

/** Most points wins; if two are level, the quicker time wins. */
function sortToday(entries) {
  return entries.sort(function (a, b) {
    if (b.points !== a.points) return b.points - a.points;
    return a.time_seconds - b.time_seconds;
  });
}

/** Adds a finished run to the sample list (only used without Firebase). */
function saveTodayEntry(entry) {
  const existing = MOCK_TODAY.findIndex(function (row) {
    return row.name.toLowerCase() === entry.name.toLowerCase();
  });
  if (existing !== -1) {
    MOCK_TODAY[existing] = entry;      // keep one row per player
  } else {
    MOCK_TODAY.push(entry);
  }
}

/** What position a run came in today — 1 is first. */
function rankIn(rows, entry) {
  const position = rows.findIndex(function (row) {
    return entry.uid ? row.id === entry.uid : row.name.toLowerCase() === entry.name.toLowerCase();
  });
  return position === -1 ? "—" : position + 1;
}

/** Everyone gets their number — the top three are picked out in colour
 *  by CSS instead, via the data-rank attribute set where rows are drawn. */
function rankBadge(position) {
  return String(position);
}

/** True if a leaderboard row belongs to the player who just finished. */
function isMyRow(row) {
  // A signed-in player is recognised on every tab, whenever they open it —
  // not only straight after finishing a run.
  if (state.authUser && row.id === state.authUser.uid) return true;
  if (!state.myEntry) return false;
  if (state.myEntry.uid) return row.id === state.myEntry.uid;
  return row.name.toLowerCase() === state.myEntry.name.toLowerCase();
}

/** What each leaderboard tab puts in its two value columns. */
const BOARD_COLUMNS = {
  today:   { head: "<tr><th>#</th><th>NAME</th><th>PTS</th><th>TIME</th></tr>",
             main: function (r) { return r.points; }, extra: function (r) { return r.time_display; },
             empty: "BE THE FIRST TO TAKE TODAY'S CHALLENGE!" },
  weekly:  { head: "<tr><th>#</th><th>NAME</th><th>PTS</th><th>DAYS</th></tr>",
             main: function (r) { return r.weekly_points; }, extra: function (r) { return r.weekly_games; },
             empty: "BE THE FIRST ON THIS WEEK'S BOARD!" },
  alltime: { head: "<tr><th>#</th><th>NAME</th><th>TOTAL</th><th>DAYS</th></tr>",
             main: function (r) { return r.total_points; }, extra: function (r) { return r.days_played; },
             empty: "NO SCORES YET — BE THE FIRST ON THE BOARD!" }
};

async function renderLeaderboard() {
  const head  = document.getElementById("board-head");
  const body  = document.getElementById("board-body");
  const empty = document.getElementById("board-empty");
  const tab   = state.boardTab;
  const cols  = BOARD_COLUMNS[tab];

  // Reading may take a moment over the network
  empty.hidden = false;
  empty.textContent = "LOADING…";

  const rows = tab === "today"   ? await loadTodayRows()
             : tab === "weekly"  ? await loadWeeklyRows()
             :                     await loadAllTimeRows();

  // The player may have switched tabs while this was loading
  if (state.boardTab !== tab) return;

  head.innerHTML = cols.head;

  body.innerHTML = "";
  rows.forEach(function (row, index) {
    const tr = document.createElement("tr");
    // Top three in green; the signed-in player's own row in pink, which wins
    // if they're also in the top three.
    const classes = [];
    if (index < 3) classes.push("is-top3");
    if (isMyRow(row)) classes.push("is-me");
    tr.className = classes.join(" ");

    const rank = document.createElement("td");
    rank.className = "rank";
    rank.dataset.rank = index + 1;     // 1-3 get picked out in colour
    rank.textContent = rankBadge(index + 1);

    const name = document.createElement("td");
    name.textContent = row.name;
    // Said in words as well as colour, so your own row is findable whether
    // or not you can tell these two colours apart.
    if (isMyRow(row)) {
      const you = document.createElement("span");
      you.className = "board__you";
      you.textContent = "YOU";
      name.appendChild(you);
    }

    const main = document.createElement("td");
    main.textContent = cols.main(row);

    const extra = document.createElement("td");
    extra.textContent = cols.extra(row);

    tr.append(rank, name, main, extra);
    body.appendChild(tr);
  });

  const nothingToShow = rows.length === 0;
  empty.textContent = cols.empty;
  empty.hidden = !nothingToShow;
  document.getElementById("board-table").hidden = nothingToShow;
}

/** Switches between the TODAY, WEEKLY and ALL TIME tabs. */
function selectTab(which) {
  state.boardTab = which;

  ["today", "weekly", "alltime"].forEach(function (name) {
    const btn = document.getElementById("tab-" + name);
    btn.classList.toggle("is-selected", name === which);
    btn.setAttribute("aria-selected", String(name === which));
  });

  renderLeaderboard();
}

/** Opens the leaderboard screen, always starting on TODAY. */
function openLeaderboard() {
  playClickSound();
  selectTab("today");
  showScreen("screen-leaderboard");
}

/**
 * Fills the top-3 box on the onboarding screen.
 * Takes rows that have already been loaded, so the box and the
 * "players today" count can never disagree.
 */
function renderTopThree(allRows) {
  const list = document.getElementById("top3-list");
  if (!list) return;

  const rows = allRows.slice(0, 3);
  list.innerHTML = "";

  if (rows.length === 0) {
    const li = document.createElement("li");
    li.className = "top3__empty";
    li.textContent = "BE THE FIRST TO TAKE TODAY'S CHALLENGE!";
    list.appendChild(li);
    return;
  }

  rows.forEach(function (row, index) {
    const li = document.createElement("li");
    // Same colours as the full leaderboard: everyone here is top three, so
    // green, and the signed-in player's own row is pink.
    li.className = "top3__row is-top3" + (isMyRow(row) ? " is-me" : "");
    li.innerHTML =
      `<span class="top3__rank" data-rank="${index + 1}">${rankBadge(index + 1)}</span>` +
      `<span class="top3__name"></span>` +
      `<span class="top3__pts">${row.points} PTS</span>`;
    li.querySelector(".top3__name").textContent = row.name;
    list.appendChild(li);
  });
}


/* =========================================================================
   SMALL VISUAL EFFECTS
   ========================================================================= */

/** Updates a running total and gives the number a small kick. */
function setTotal(elementId, value) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = value;
  el.classList.remove("is-popped");
  void el.offsetWidth;                  // restarts the animation
  el.classList.add("is-popped");
}

/** Counts a number up from zero, e.g. 0 → 15 over 600ms. */
function countUpPoints(element, target) {
  if (!element) return;
  const duration = 600;
  const startedAt = performance.now();

  function frame(now) {
    const progress = Math.min((now - startedAt) / duration, 1);
    const value = Math.round(target * progress);
    element.textContent = `+${value} PTS`;
    if (progress < 1) requestAnimationFrame(frame);
  }

  element.textContent = "+0 PTS";
  requestAnimationFrame(frame);
}

/** A green wash over the glass, used when an answer is right. */
function rightFlash() {
  const flash = document.getElementById("crt-flash");
  if (!flash) return;
  flash.classList.add("crt__flash--right");
  flash.classList.remove("is-active");
  void flash.offsetWidth;
  flash.classList.add("is-active");
  // Back to a white flash for ordinary screen changes
  setTimeout(function () {
    flash.classList.remove("crt__flash--right");
  }, 400);
}

/** Shakes a screen briefly, used for a wrong answer. */
function shakeScreen(id) {
  const section = document.getElementById(id);
  if (!section) return;
  section.classList.remove("is-shaking");
  void section.offsetWidth;
  section.classList.add("is-shaking");
  setTimeout(function () {
    section.classList.remove("is-shaking");
  }, 320);
}


/* =========================================================================
   ONBOARDING
   ========================================================================= */

/**
 * Checks the typed name.
 * Returns the cleaned-up name, or null if it isn't usable (and shows why).
 */
/** Runs when "LET'S PLAY" is pressed. */
function handleStart() {
  playClickSound();

  // The button should already be hidden whenever this is true — this is
  // just a second lock on the same door, in case a sign-in resolves at an
  // awkward moment right as it's clicked.
  if (hasPlayedToday()) {
    goHome();
    return;
  }

  // A signed-in player plays as their Google name; a guest needs no name,
  // since nothing about their run is saved or ranked.
  state.playerName = state.authUser ? state.authUser.name : "GUEST";

  // CONTINUE PLAYING: carry on from where they quit, rather than handing
  // them the questions they have already answered a second time.
  if (document.getElementById("btn-start").dataset.resume === "true") {
    resumeQuiz(false);
    return;
  }
  startQuiz();
}

/** Fills in the "already played" block from the saved score. */
let playedCountdownTimer = null;

/** Ticks "SAME TIME TOMORROW? HH:MM:SS" down to 12am IST, then reloads
 *  into the new day's quiz (only if the player is still on the front page). */
function startPlayedCountdown() {
  clearInterval(playedCountdownTimer);
  const el = document.getElementById("played-countdown");
  if (!el) return;

  function tick() {
    const left = msUntilNextQuiz();
    const total = Math.floor(left / 1000);
    const pad = function (n) { return String(n).padStart(2, "0"); };
    el.textContent = pad(Math.floor(total / 3600)) + ":" + pad(Math.floor(total / 60) % 60) + ":" + pad(total % 60);
  }
  tick();
  const dayAtStart = todayKey();
  playedCountdownTimer = setInterval(function () {
    tick();
    if (todayKey() === dayAtStart) return;
    clearInterval(playedCountdownTimer);
    const onFront = document.getElementById("screen-onboarding").classList.contains("is-active");
    if (onFront) location.reload();
  }, 1000);
}

function stopPlayedCountdown() {
  clearInterval(playedCountdownTimer);
}

function fillPlayedBlock() {
  startPlayedCountdown();
  document.getElementById("played-share-row").hidden = !currentRun();
  const reviewSlot = document.getElementById("review-played");
  if (reviewSlot.firstChild) reviewSlot.hidden = false;
  else renderReview(reviewSlot, "review-played");
  const scoreEl = document.getElementById("played-score");
  const timeEl  = document.getElementById("played-time");
  const saved   = savedScoreToday();

  if (scoreEl) {
    scoreEl.textContent = saved ? `${saved.points} PTS` : "SCORE SAVED";
  }
  if (timeEl) {
    timeEl.textContent = saved && saved.time_display
      ? `IN ${String(saved.time_display).toUpperCase()}`
      : "";
  }
}

/**
 * Which screen a player lands on: "no quiz today", or the onboarding screen
 * — which is the same screen whether today's run is still to come or
 * already done, see prepareOpeningScreen(). A draft preview skips the
 * played check, so the admin can rehearse as often as they like.
 */
function openingScreenId() {
  if (state.quizMode === "none") return "screen-no-quiz";
  return "screen-onboarding";
}

/** Fills in whatever the chosen opening screen needs to show. */
function prepareOpeningScreen(id) {
  if (id === "screen-onboarding") {
    // Already played today: the "already played" block takes the cta
    // block's place, but the top-3 panel below stays exactly where it is
    // either way — same page, not a different one.
    const played = state.quizMode !== "preview" && hasPlayedToday();
    document.getElementById("cta-block").hidden = played;
    document.getElementById("played-block").hidden = !played;
    // A run that was quit part-way: the button offers to pick it up rather
    // than to start again, so the answered questions stay answered.
    if (!played) {
      const pending = state.quizMode === "preview" ? null : savedRun();
      updateStartButton(pending);
      fillTodayTeaser(pending);
    }
    if (played) {
      fillPlayedBlock();
    } else {
      stopPlayedCountdown();
      document.getElementById("review-played").hidden = true;
    }
  }
  if (id === "screen-no-quiz") {
    document.getElementById("no-quiz-date").textContent = todayLabel();
  }
  // A small pink banner for the two situations where players aren't seeing
  // a normal live quiz. (The sample quiz is only worth flagging when a Sheet
  // IS set up — then it means the Sheet couldn't be read.)
  let note = "";
  if (state.quizMode === "preview") {
    note = "PREVIEW · SCORES NOT SAVED";
  } else if (state.quizMode === "fallback" && isSheetConfigured()) {
    note = "SAMPLE QUIZ · SHEET NOT REACHED";
  }
  const banner = document.getElementById("preview-banner");
  banner.textContent = note;
  banner.hidden = note === "";
  // lets the stylesheet keep content clear of the banner
  document.getElementById("crt").classList.toggle("has-banner", note !== "");
}

/**
 * One line above the play button saying what today's run actually is, so
 * nobody has to press it to find out how long it takes or what it's worth.
 */
function fillTodayTeaser(run) {
  const el = document.getElementById("today-teaser");
  if (!el) return;
  const count = state.questions.length;
  if (!count) { el.hidden = true; return; }

  if (run) {
    // Picking up: where they got to matters more than what the day is worth
    el.textContent = "Q." + String(run.current + 1).padStart(2, "0")
      + " OF " + String(count).padStart(2, "0")
      + " · " + run.points + (run.points === 1 ? " PT SO FAR" : " PTS SO FAR");
  } else {
    el.textContent = count + (count === 1 ? " QUESTION" : " QUESTIONS")
      + " · " + maxPossiblePoints() + " PTS ON OFFER";
  }
  el.hidden = false;
}

/**
 * The play button. It reads CONTINUE PLAYING when there is a run waiting to
 * be picked up, and the press is routed to resumeQuiz() rather than to a
 * fresh start — see handleStart().
 */
function updateStartButton(run) {
  const btn = document.getElementById("btn-start");
  if (!btn) return;
  const resuming = Boolean(run);
  btn.dataset.resume = resuming ? "true" : "";
  setButtonLabel("btn-start", resuming ? "CONTINUE PLAYING" : "LET'S PLAY");
}

/**
 * The very first screen. It goes straight in, with no flash or sound,
 * because nothing has been clicked yet.
 */
function showOpeningScreen() {
  document.getElementById("crt").classList.remove("is-playing");
  refreshLiveNumbers();

  const id = openingScreenId();
  prepareOpeningScreen(id);
  showSignedInState();
  document.querySelectorAll(".screen").forEach(function (section) {
    section.classList.toggle("is-active", section.id === id);
  });
}

/**
 * Dresses the opening screen for whoever is (or isn't) signed in.
 * Signed out: signing in is the primary action, playing anyway the quieter
 * one, with a note saying what a guest gives up. Signed in: playing becomes
 * primary, STATS joins it, and the note goes.
 */
function showSignedInState() {
  const signedIn = Boolean(state.authUser);

  const signInBtn = document.getElementById("btn-signin");
  const who       = document.getElementById("cta-who");
  const startBtn  = document.getElementById("btn-start");
  const statsBtn  = document.getElementById("btn-stats");
  if (!signInBtn) return;     // not on the player page

  // A device that was signed in last time almost certainly still is, but
  // Firebase takes a moment to confirm it. Rather than flash SIGN IN at
  // someone who is already signed in, it stays out of the way for that
  // moment.
  const pending = !authChecked && storageGet(KEY_HAS_ACCOUNT) === "true";

  signInBtn.hidden = signedIn || pending;
  who.hidden       = !signedIn;
  statsBtn.hidden  = !signedIn;

  // Playing is the primary action either way: a guest can play too, and
  // being asked to sign in before the game will let you start is the kind
  // of gate that loses a daily player. (startBtn is left alone here.)
  void startBtn;

  // Same STATS button on the "already played" block, since a signed-in
  // player can still want to check it after they've finished for the day.
  // Hide the whole row (not just the button) so a guest doesn't leave an
  // empty gap where it would have been.
  document.getElementById("played-btn-row").hidden = !signedIn;

  // A guest who already played gets the same chance to save that run
  document.getElementById("played-guest-cta").hidden = signedIn || !firebase.ready;

  // A guest has no chosen name to change, and nowhere signed in means
  // nothing to show it against either.
  document.getElementById("change-name-row").hidden = !signedIn;

  if (signedIn) {
    document.getElementById("signed-in-name").textContent = state.authUser.name;
  }
}

/** A one-line nudge under the title, keyed to how long the streak is. */
function streakMessage(streak) {
  if (streak === 0) return "PLAY TODAY TO START A STREAK";
  if (streak === 1) return "DAY ONE — KEEP IT GOING";
  if (streak < 5) return `★ ${streak} DAY STREAK`;
  if (streak < 10) return `★ ON FIRE — ${streak} DAYS STRONG`;
  return `★ LEGENDARY — ${streak} DAY STREAK`;
}

/* -------------------------------------------------------------------------
   PLAYER STATS
   Everything on the stats screen is worked out here from the player's own
   all-time record, so none of it needs a new place to store anything.

   A day's history entry is {date, points} on its own. From now on it also
   carries `max` (the points on offer) and `outcomes` (right / partial /
   wrong per question). Days saved before that have neither, so their
   maximum is looked up from the Google Sheet and, for the question-by-
   question record, a perfect day on an old three-question day counts as three right answers while any
   other old day is treated as unknown — which ends a run rather than
   inventing one. Those two figures are therefore a floor for past days and
   become exact for everything played from here on.
   ------------------------------------------------------------------------- */

const QUESTIONS_PER_QUIZ = QUESTIONS_PER_DAY;   // columns to read per Sheet row
let sheetMaxima = null;   // date → points on offer, once the Sheet has been read

/** Points on offer in one Sheet row: every qN_points, parts joined with +. */
function pointsOnOffer(row) {
  let total = 0;
  for (let n = 1; n <= QUESTIONS_PER_QUIZ; n++) {
    cellText(row["q" + n + "_points"]).split("+").forEach(function (part) {
      const value = Number(part.trim());
      if (part.trim() !== "" && isFinite(value)) total += value;
    });
  }
  return total;
}

/** date → points on offer, for every day in the Sheet. Empty if it can't be read. */
async function readSheetMaxima() {
  if (sheetMaxima) return sheetMaxima;
  try {
    const rows = await withTimeout(fetchSheetRows(), 8, "reading past quizzes");
    const maxima = {};
    rows.forEach(function (row) {
      const date = normalizeSheetDate(row.date);
      const max = pointsOnOffer(row);
      if (date && max > 0) maxima[date] = max;
    });
    sheetMaxima = maxima;
    return maxima;
  } catch (err) {
    console.warn("SideQues — couldn't look up past quizzes for the stats.", err);
    return {};
  }
}

/** A date key moved by some days, independent of today's date. */
function shiftDateKey(key, days) {
  const parts = key.split("-").map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") +
         "-" + String(d.getUTCDate()).padStart(2, "0");
}

/**
 * The streak as it stands right now. The stored figure only updates when a
 * quiz is saved, so it goes on saying "4" for days after the player stopped;
 * a streak that wasn't played yesterday or today has ended.
 */
function liveStreak(data) {
  const last = data.last_played_date;
  if (!last) return 0;
  return last === todayKey() || last === dateKeyOffset(-1) ? (data.current_streak || 0) : 0;
}

/**
 * The figures on the stats screen. `maxima` is the Sheet lookup for days
 * saved without their own `max`.
 *
 *   accuracy  — points earned ÷ points on offer, over every quiz played
 *               (partial answers earn partial credit, as they do in play)
 *   perfect   — quizzes where every point on offer was won
 *   bestWeek  — most points in any 7 days in a row
 *   bestRun   — most fully-correct answers in a row, across quizzes
 */
function computePlayerStats(data, maxima) {
  const history = (data.history || []).slice().sort(function (a, b) {
    return a.date < b.date ? -1 : 1;
  });

  let earned = 0, offered = 0, perfect = 0, measured = 0;
  let run = 0, bestRun = 0;

  history.forEach(function (day) {
    const max = day.max || maxima[day.date] || 0;
    if (max > 0) {
      measured++;
      earned += day.points || 0;
      offered += max;
      if ((day.points || 0) >= max) perfect++;
    }

    let marks = null;
    if (Array.isArray(day.outcomes) && day.outcomes.length) {
      marks = day.outcomes;
    } else if (max > 0 && (day.points || 0) >= max) {
      marks = new Array(LEGACY_QUESTIONS_PER_DAY).fill("right");   // days saved without marks were all three-question days
    }
    if (!marks) { run = 0; return; }
    marks.forEach(function (mark) {
      if (mark === "right") { run++; if (run > bestRun) bestRun = run; }
      else run = 0;
    });
  });

  let bestWeek = 0;
  history.forEach(function (end) {
    const from = shiftDateKey(end.date, -6);
    const total = history.reduce(function (sum, day) {
      return day.date >= from && day.date <= end.date ? sum + (day.points || 0) : sum;
    }, 0);
    if (total > bestWeek) bestWeek = total;
  });

  return {
    accuracy: offered > 0 ? Math.round((earned / offered) * 100) : null,
    perfect: measured > 0 ? perfect : null,
    bestWeek: history.length ? bestWeek : null,
    bestRun: history.length ? bestRun : null
  };
}

function setStat(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

/** Shows a signed-in player's headline numbers, personal records and last 7 days. */
async function openStats() {
  playClickSound();
  showScreen("screen-stats");

  const body  = document.getElementById("stats-body");
  const empty = document.getElementById("stats-empty");
  empty.hidden = true;

  if (!firebase.ready || !state.authUser) {
    body.hidden = true;
    empty.hidden = false;
    empty.textContent = "SIGN IN TO SEE YOUR STATS";
    return;
  }

  // Blank the figures so a previous visit's numbers never flash up while
  // the new ones load.
  ["stats-total", "stats-rank", "stats-perfect", "stats-streak", "stats-accuracy",
   "stats-longest", "stats-bestweek"].forEach(function (id) { setStat(id, "…"); });
  setStat("stats-perfect-of", "");

  let data = null, ranked = [], maxima = {};
  try {
    const loaded = await Promise.all([
      withRetry(readMyAllTime, { timeoutSeconds: 6, label: "reading your stats" }),
      readAllTime().catch(function () { return []; }),
      readSheetMaxima()
    ]);
    data = loaded[0];
    ranked = loaded[1];
    maxima = loaded[2];
  } catch (err) {
    console.warn("SideQues — couldn't read your stats.", err);
  }

  if (!data) {
    body.hidden = true;
    empty.hidden = false;
    empty.textContent = "YOUR STATS JOURNEY STARTS WITH YOUR FIRST QUIZ.";
    document.getElementById("stats-streakline").textContent = "";
    return;
  }

  body.hidden = false;

  const stats = computePlayerStats(data, maxima);
  const streak = liveStreak(data);
  const dash = "—";

  // Same order the leaderboard uses, so the rank here is the rank there.
  ranked.sort(function (a, b) { return (b.total_points || 0) - (a.total_points || 0); });
  const position = ranked.findIndex(function (row) { return row.id === state.authUser.uid; });

  document.getElementById("stats-streakline").textContent = streakMessage(streak);
  setStat("stats-total", data.total_points || 0);
  setStat("stats-rank", position === -1 ? dash : "#" + (position + 1));
  setStat("stats-perfect", stats.perfect === null ? dash : stats.perfect);
  setStat("stats-perfect-of", "of " + (data.days_played || 0) + " played");
  setStat("stats-streak", streak);

  setStat("stats-accuracy", stats.accuracy === null ? dash : stats.accuracy + "%");
  setStat("stats-longest", (data.longest_streak || 0) + " DAYS");
  setStat("stats-bestweek", stats.bestWeek === null ? dash : stats.bestWeek + " PTS");

  const week = weeklyFromHistory(data.history);
  setStat("stats-week-points", week.points);
  setStat("stats-week-games", week.games);
  renderStatsChart(data.history);
}

/**
 * "2026-11-12" → "THU" (the weekday, for the chart's axis).
 * Three letters, not one: a week of "S M T W T F S" has two T's and two
 * S's, which is no help at all when the point of the chart is which day
 * was which.
 */
function dayInitial(dateKey) {
  const parts = dateKey.split("-").map(Number);
  const day = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
  return ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][day];
}

/**
 * The last 7 days as a small bar chart. Bars are scaled against the best
 * day in the week, so the shape is readable whatever the points were; a day
 * that wasn't played gets an empty track rather than a zero-height bar.
 */
function renderStatsChart(history) {
  const plot = document.getElementById("stats-chart");
  if (!plot) return;

  const byDate = {};
  (history || []).forEach(function (h) { byDate[h.date] = h.points; });

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const key = dateKeyOffset(-i);
    days.push({ key: key, points: byDate[key], isToday: i === 0 });
  }

  const best = days.reduce(function (top, d) {
    return Math.max(top, d.points || 0);
  }, 0) || 1;

  plot.innerHTML = "";
  days.forEach(function (day) {
    const played = day.points !== undefined;

    const col = document.createElement("div");
    col.className = "chart__col"
      + (played ? "" : " chart__col--missed")
      + (day.isToday ? " chart__col--today" : "");

    const track = document.createElement("div");
    track.className = "chart__track";

    const value = document.createElement("span");
    value.className = "chart__value";
    value.textContent = played ? day.points : "·";

    if (played) {
      const bar = document.createElement("div");
      bar.className = "chart__bar";
      // Tops out at 82% so the number above the tallest bar still has room,
      // with a floor of 8% so a low-scoring day is still visibly a bar.
      bar.style.height = Math.max(8, Math.round((day.points / best) * 82)) + "%";
      bar.appendChild(value);          // the number rides on top of its bar
      track.appendChild(bar);
    } else {
      track.appendChild(value);
    }

    const label = document.createElement("span");
    label.className = "chart__day";
    label.textContent = dayInitial(day.key);

    col.append(track, label);
    plot.appendChild(col);
  });
}

/* ---- Modals -------------------------------------------------------------
   All three popups (quit, how to play, your name) behave the same way:
   opening one puts the keyboard inside it, Tab stays inside it, Escape
   closes it — except the one popup with nothing to go back to, the
   first-time name prompt — and closing it hands focus back to whatever
   opened it. Only their contents differ.
   ------------------------------------------------------------------------ */

/** What Escape closes, per modal. One missing here can't be escaped. */
const MODAL_CLOSERS = {
  "exit-modal": function () { closeModal("exit-modal"); },
  "info-modal": function () { closeInfoModal(); },
  "name-modal": function () {
    // The first time an account signs in there's no way past this but to
    // choose a name, so Escape doesn't offer one either.
    if (document.getElementById("btn-name-close").hidden) return;
    closeNameModal();
  }
};

let modalOpener = null;

/** Everything inside an element that can take focus, in tab order. */
function focusablesIn(root) {
  return Array.prototype.filter.call(
    root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
    function (el) { return !el.hidden && !el.disabled && el.offsetParent !== null; }
  );
}

/** Opens a modal and moves the keyboard into it. */
function openModal(id, focusTarget) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modalOpener = document.activeElement;
  modal.classList.add("is-active");
  const target = focusTarget || focusablesIn(modal)[0];
  if (target) target.focus();
}

/** Closes a modal and gives focus back to whatever opened it. */
function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.remove("is-active");
  if (modalOpener && document.contains(modalOpener)) modalOpener.focus();
  modalOpener = null;
}

/** Escape closes the popup; Tab is kept inside it. */
function handleModalKeys(event) {
  const modal = document.querySelector(".modal-overlay.is-active");
  if (!modal) return;

  if (event.key === "Escape") {
    const close = MODAL_CLOSERS[modal.id];
    if (close) { event.preventDefault(); close(); }
    return;
  }

  if (event.key !== "Tab") return;
  const items = focusablesIn(modal);
  if (items.length === 0) return;
  const first = items[0];
  const last  = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function openInfoModal() {
  openModal("info-modal");
}

/** Closing it — by the ✕ or after reading it the first time — is what
 *  marks it as seen, so it won't open on its own again on this device. */
function closeInfoModal() {
  closeModal("info-modal");
  storageSet(KEY_INFO_SEEN, "true");
}

/** The HOME buttons: back to the opening screen, with the usual flash. */
function goHome() {
  playClickSound();
  document.getElementById("crt").classList.remove("is-playing");
  refreshLiveNumbers();

  const id = openingScreenId();
  prepareOpeningScreen(id);
  showSignedInState();   // keeps the played screen's STATS button in step too
  showScreen(id);
}


/* =========================================================================
   START-UP
   ========================================================================= */

async function init() {
  // admin.html loads this same file so it can reuse the Sheet-reading and
  // Firebase functions below — but it has none of the game's screens, and
  // shouldn't try to start a quiz. admin.js does its own start-up instead.
  if (document.body.dataset.page !== "player") return;

  // ?reset=true wipes today's play, so the quiz can be tested again
  if (new URLSearchParams(window.location.search).get("reset") === "true") {
    clearTodaysPlay();
  }

  // Today's date under the title
  const dateEl = document.getElementById("today-date");
  if (dateEl) dateEl.textContent = todayLabel();

  loadSoundPreference();
  prepareAudio();

  // --- Buttons ---
  document.getElementById("sound-toggle").addEventListener("click", toggleSound);
  document.getElementById("btn-start").addEventListener("click", handleStart);

  // --- Signing in and out ---
  document.getElementById("btn-signin").addEventListener("click", function () {
    playClickSound();
    signInWithGoogle();
  });
  document.getElementById("btn-signout").addEventListener("click", function () {
    playClickSound();
    signOutOfGoogle();
  });
  document.getElementById("btn-stats").addEventListener("click", openStats);
  document.getElementById("btn-played-stats").addEventListener("click", openStats);
  document.getElementById("btn-results-signin").addEventListener("click", function () {
    playClickSound();
    signInWithGoogle();
  });
  document.getElementById("btn-played-signin").addEventListener("click", function () {
    playClickSound();
    signInWithGoogle();
  });

  document.getElementById("btn-leaderboard").addEventListener("click", openLeaderboard);
  document.getElementById("btn-results-leaderboard").addEventListener("click", openLeaderboard);
  window.addEventListener("resize", updateResultsFold);
  document.getElementById("q-image-zoom").addEventListener("click", function (event) {
    const img = document.getElementById("q-image-img");
    playClickSound();
    openLightbox(img.dataset.full || img.currentSrc || img.src, img.alt, event.currentTarget);
  });
  document.getElementById("lightbox-close").addEventListener("click", closeLightbox);
  document.getElementById("lightbox").addEventListener("click", function (event) {
    if (event.target === event.currentTarget) closeLightbox();
  });
  document.addEventListener("keydown", function (event) {
    // The enlarged picture sits above the popups, so it answers first
    if (event.key === "Escape" && !document.getElementById("lightbox").hidden) {
      closeLightbox();
      return;
    }
    handleModalKeys(event);
  });
  ["btn-results-share", "btn-played-share"].forEach(function (id) {
    const btn = document.getElementById(id);
    btn.addEventListener("click", function () {
      playClickSound();
      shareResult(btn);
    });
  });
  document.getElementById("btn-noquiz-leaderboard").addEventListener("click", openLeaderboard);

  document.getElementById("tab-today").addEventListener("click", function () {
    playClickSound();
    selectTab("today");
  });
  document.getElementById("tab-weekly").addEventListener("click", function () {
    playClickSound();
    selectTab("weekly");
  });
  document.getElementById("tab-alltime").addEventListener("click", function () {
    playClickSound();
    selectTab("alltime");
  });

  // Any button marked data-home goes back to the opening screen
  document.querySelectorAll("[data-home]").forEach(function (btn) {
    btn.addEventListener("click", goHome);
  });

  // A refresh or a closed tab gives no warning, so the run is banked on the
  // way out too. Without this the player would come back to the start of
  // the question they were reading and lose the seconds spent on it.
  window.addEventListener("pagehide", function () { saveRun(); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") saveRun();
  });

  // --- Quiz buttons ---
  document.getElementById("btn-submit").addEventListener("click", function (event) {
    if (event.currentTarget.dataset.mode === "skip") skipQuestion();
    else submitTypedAnswer();
  });
  document.getElementById("btn-verdict-next").addEventListener("click", advance);

  // --- Quit confirmation ---
  document.getElementById("btn-exit").addEventListener("click", function () {
    playClickSound();
    // Opens on CONTINUE, not QUIT: the safe one is the one under your thumb
    openModal("exit-modal", document.getElementById("btn-exit-cancel"));
  });
  document.getElementById("btn-exit-cancel").addEventListener("click", function () {
    playClickSound();
    closeModal("exit-modal");
  });
  document.getElementById("btn-exit-confirm").addEventListener("click", function () {
    playClickSound();
    closeModal("exit-modal");
    stopClock();       // the clock keeps running behind the confirmation screen
    pauseRun();        // kept, not discarded: the front page offers to resume it
    goHome();
  });

  // --- How to play ---
  document.getElementById("btn-info").addEventListener("click", function () {
    playClickSound();
    openInfoModal();
  });
  document.getElementById("btn-info-close").addEventListener("click", function () {
    playClickSound();
    closeInfoModal();
  });

  // --- Choosing / changing your name ---
  document.getElementById("btn-change-name").addEventListener("click", function () {
    playClickSound();
    closeInfoModal();     // one overlay open at a time, not stacked
    openNameModal({ firstTime: false, suggested: state.authUser ? state.authUser.name : "" });
  });
  document.getElementById("btn-name-close").addEventListener("click", function () {
    playClickSound();
    closeNameModal();
  });
  document.getElementById("btn-name-save").addEventListener("click", submitNameModal);
  document.getElementById("name-input").addEventListener("keydown", function (event) {
    if (event.key === "Enter") submitNameModal();
  });

  // Signing in loads a good deal of code, so it waits until someone reaches
  // for one of these buttons rather than landing on every guest.
  ["btn-signin", "btn-results-signin", "btn-played-signin"].forEach(prefetchAuth);

  // The "LOADING…" screen is showing. Firebase starts connecting now but is
  // deliberately NOT waited for: on a phone it can take five seconds, and the
  // front page needs none of it to be useful. Only today's questions decide
  // which opening screen to show, and that's a single row from the sheet.
  // The player count, the top 3 and the signed-in greeting fill themselves
  // in the moment the database answers — see below, and onAuthStateChanged.
  const firebaseConnected = withTimeout(connectFirebase(), 8, "connecting to Firebase")
    .catch(function (err) {
      console.warn("SideQues — " + err.message + ", carrying on without it.");
    });

  await loadTodaysQuestions();

  // The pictures are the heaviest thing the game downloads, so they're only
  // fetched for someone who is actually going to be shown them.
  if (state.quizMode === "preview" || !hasPlayedToday()) {
    startImagePreload();   // pictures download while the player reads the screen
  }
  showOpeningScreen();

  // A run that was still live when the page went away — a refresh, or a tab
  // restored by the browser. It goes straight back to where the player was,
  // instead of offering them the front page and a second go at the quiz. A
  // run they QUIT is paused, and waits behind CONTINUE PLAYING instead.
  if (state.quizMode !== "preview" && !hasPlayedToday()) {
    const live = savedRun();
    if (live && !live.paused) await resumeQuiz(true);
  }

  firebaseConnected.then(function () {
    refreshLiveNumbers();  // swaps the placeholders for the real numbers
    showSignedInState();
    refreshPlayedState();
    warmUpAuth();
  });

  // First time this device has ever loaded the game: show how-to-play
  // before anything else, same as a first-run tutorial.
  if (storageGet(KEY_INFO_SEEN) !== "true") {
    openInfoModal();
  }
}

/**
 * Re-reads today's players once, then updates both the count on the
 * front page and the top-3 box from that same list.
 */
async function refreshLiveNumbers() {
  const countEl = document.getElementById("player-count");

  // Called once before Firebase has answered (so the opening screen can go
  // up straight away) and again as soon as it has. On that first pass there
  // are no real scores to show yet — and showing the sample ones would mean
  // flashing made-up names at everybody — so it waits, quietly.
  if (isFirebaseConfigured() && !firebase.ready) {
    if (countEl) countEl.textContent = "…";
    const list = document.getElementById("top3-list");
    if (list) list.innerHTML = '<li class="top3__empty">LOADING TODAY\'S SCORES…</li>';
    return;
  }

  const rows = await loadTodayRows();

  // The leaderboard only ever lists signed-in players, so it's drawn first
  // and the count follows once guests have been added in.
  renderTopThree(rows);
  if (countEl) countEl.textContent = await playersTodayTotal(rows);
}

/**
 * Everyone who has played today, signed in or not. The scores only hold
 * signed-in players, so guests are added from today's anonymous run records.
 * Works the same way as the admin page's ACTIVE USERS figure, so the two
 * always agree: a signed-in player counts once whether they appear in the
 * scores, the run records, or both, and the larger of the two is used.
 * Falls back to the plain leaderboard count if the run records can't be read.
 */
async function playersTodayTotal(scoreRows) {
  if (!firebase.ready) return scoreRows.length;
  try {
    const { collection, getDocs } = firebase.fns;
    const snapshot = await getDocs(collection(firebase.db, "daily", todayKey(), "runs"));
    let signedIn = 0, guests = 0;
    snapshot.forEach(function (d) { if (d.data().signed_in) signedIn++; else guests++; });
    return Math.max(signedIn, scoreRows.length) + guests;
  } catch (err) {
    console.warn("SideQues — couldn't count today's guests, showing signed-in players only.", err);
    return scoreRows.length;
  }
}

// Modules run after the page is parsed, but check anyway
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
