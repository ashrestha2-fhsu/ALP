const connectionStatus = document.getElementById("connectionStatus");
const joinForm = document.getElementById("joinForm");
const statePre = document.getElementById("statePre");
const startBtn = document.getElementById("startBtn");
const createBtn = document.getElementById("createBtn");
const joinBtn = document.getElementById("joinBtn");
const roomCodeInput = document.getElementById("roomCodeInput");
const roomStatus = document.getElementById("roomStatus");
const roundsInput = document.getElementById("roundsInput");
const difficultySelect = document.getElementById("difficultySelect");
const autoStartSelect = document.getElementById("autoStartSelect");
const playersList = document.getElementById("playersList");
const leaderboardList = document.getElementById("leaderboardList");
const questionBox = document.getElementById("questionBox");
const questionText = document.getElementById("questionText");
const optionsEl = document.getElementById("options");
const skipBtn = document.getElementById("skipBtn");
const answerFeedback = document.getElementById("answerFeedback");
const roundPill = document.getElementById("roundPill");
const timerPill = document.getElementById("timerPill");
const screenTitle = document.getElementById("screenTitle");

const socket = io();
let myName = null;
let myRoomCode = null;
let hostId = null;
let autoStartAtEpochMs = null;

let current = {
  status: "lobby",
  round: 0,
  questionId: null,
  deadlineEpochMs: null,
};
let timerInterval = null;

function setStatus(text) {
  connectionStatus.textContent = text;
}

function setRoomStatus(text) {
  roomStatus.textContent = text;
}

function setStartEnabled(enabled) {
  startBtn.disabled = !enabled;
}

function setSettingsLocked(locked) {
  roundsInput.disabled = locked;
  difficultySelect.disabled = locked;
  autoStartSelect.disabled = locked;
}

function clearTimer() {
  if (timerInterval) window.clearInterval(timerInterval);
  timerInterval = null;
}

function renderPlayers(players, scores) {
  playersList.innerHTML = "";
  const items = (players || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  for (const p of items) {
    const li = document.createElement("li");
    const score = scores?.[p.id] ?? 0;
    li.textContent = `${p.name} — ${score}`;
    playersList.appendChild(li);
  }
}

function renderLeaderboard(standings) {
  leaderboardList.innerHTML = "";
  for (const s of standings || []) {
    const li = document.createElement("li");
    li.textContent = `${s.name} — ${s.score}`;
    leaderboardList.appendChild(li);
  }
}

function disableOptions() {
  for (const btn of optionsEl.querySelectorAll("button")) btn.disabled = true;
}

function setSkipVisible(visible) {
  if (visible) skipBtn.classList.remove("hidden");
  else skipBtn.classList.add("hidden");
}

socket.on("connect", () => setStatus(`Connected (${socket.id})`));
socket.on("disconnect", () => {
  setStatus("Disconnected");
  setStartEnabled(false);
  setRoomStatus("Disconnected");
  clearTimer();
});

socket.on("lobby_state", (payload) => {
  statePre.textContent = JSON.stringify(payload, null, 2);
  current.status = payload?.status || "lobby";
  myRoomCode = payload?.roomCode || myRoomCode;
  hostId = payload?.hostId || hostId;
  autoStartAtEpochMs = payload?.autoStartAtEpochMs ?? autoStartAtEpochMs;

  const isHost = hostId && socket.id === hostId;
  if (payload?.settings) {
    roundsInput.value = String(payload.settings.rounds ?? roundsInput.value);
    difficultySelect.value = String(payload.settings.difficulty ?? difficultySelect.value);
    autoStartSelect.value = String(payload.settings.autoStart ?? autoStartSelect.value);
  }
  // Before a room exists, the user should be able to choose settings for creating the room.
  if (!payload?.roomCode) {
    setSettingsLocked(false);
  } else {
    setSettingsLocked(!isHost);
  }

  if (myRoomCode) {
    if (autoStartAtEpochMs && current.status === "lobby") {
      const sec = Math.max(0, Math.ceil((autoStartAtEpochMs - Date.now()) / 1000));
      setRoomStatus(
        (isHost ? `Hosting room: ${myRoomCode}` : `Joined room: ${myRoomCode}`) +
          ` — auto start in ~${sec}s`
      );
    } else {
      setRoomStatus(isHost ? `Hosting room: ${myRoomCode}` : `Joined room: ${myRoomCode}`);
    }
  } else {
    setRoomStatus("No room yet");
  }

  screenTitle.textContent = current.status === "lobby" ? "Lobby" : "Game";
  renderPlayers(payload?.players, payload?.scores);
  const isManual = (payload?.settings?.autoStart || autoStartSelect.value) === "manual";
  setStartEnabled(Boolean(myName) && Boolean(myRoomCode) && current.status === "lobby" && isHost && isManual);
});

socket.on("room_created", (payload) => {
  statePre.textContent = JSON.stringify(payload, null, 2);
  myRoomCode = payload?.roomCode || myRoomCode;
  hostId = payload?.hostId || hostId;
  autoStartAtEpochMs = payload?.autoStartAtEpochMs ?? autoStartAtEpochMs;
  if (myRoomCode) roomCodeInput.value = myRoomCode;
  if (autoStartAtEpochMs) {
    const sec = Math.max(0, Math.ceil((autoStartAtEpochMs - Date.now()) / 1000));
    setRoomStatus(`Hosting room: ${myRoomCode} — auto start in ~${sec}s`);
  } else {
    setRoomStatus(`Hosting room: ${myRoomCode}`);
  }
  setSettingsLocked(false);
  const isManual = (payload?.settings?.autoStart || "manual") === "manual";
  setStartEnabled(isManual);
});

socket.on("question", (payload) => {
  statePre.textContent = JSON.stringify(payload, null, 2);
  current.status = payload?.status || "round_active";
  current.round = payload?.round || 0;
  current.questionId = payload?.question?.id || null;
  current.deadlineEpochMs = payload?.deadlineEpochMs || null;

  screenTitle.textContent = "Question";
  questionBox.classList.remove("hidden");
  answerFeedback.textContent = "";
  setSkipVisible(true);

  roundPill.textContent = `Round ${current.round}`;
  questionText.textContent = payload?.question?.text || "";

  optionsEl.innerHTML = "";
  const opts = payload?.question?.options || [];
  opts.forEach((label, idx) => {
    const btn = document.createElement("button");
    btn.className = "optionBtn";
    btn.type = "button";
    btn.textContent = `${String.fromCharCode(65 + idx)}. ${label}`;
    btn.addEventListener("click", () => {
      disableOptions();
      setSkipVisible(false);
      socket.emit("submit_answer", {
        round: current.round,
        questionId: current.questionId,
        choice: idx,
      });
    });
    optionsEl.appendChild(btn);
  });

  clearTimer();
  timerInterval = window.setInterval(() => {
    const now = Date.now();
    const msLeft = Math.max(0, (current.deadlineEpochMs || 0) - now);
    timerPill.textContent = `Time ${Math.ceil(msLeft / 1000)}s`;
    if (msLeft <= 0) {
      disableOptions();
      setSkipVisible(false);
      clearTimer();
    }
  }, 200);
});

socket.on("answer_result", (payload) => {
  statePre.textContent = JSON.stringify(payload, null, 2);
  setSkipVisible(false);
  if (payload?.correct) {
    answerFeedback.textContent = `Correct (+${payload.earned})`;
  } else {
    answerFeedback.textContent = "Wrong or late (+0)";
  }
});

socket.on("leaderboard", (payload) => {
  statePre.textContent = JSON.stringify(payload, null, 2);
  renderLeaderboard(payload?.standings);
});

socket.on("game_end", (payload) => {
  statePre.textContent = JSON.stringify(payload, null, 2);
  screenTitle.textContent = "Game ended";
  renderLeaderboard(payload?.standings);
  questionBox.classList.add("hidden");
  setSkipVisible(false);
  clearTimer();
});

socket.on("error", (payload) => {
  statePre.textContent = JSON.stringify(payload, null, 2);
  const msg = payload?.message || "Error";
  answerFeedback.textContent = msg;
  setRoomStatus(msg);
});

joinForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const displayName = new FormData(joinForm).get("displayName");
  myName = String(displayName || "").trim();
  // Joining happens via Create Room / Join Room buttons.
});

createBtn.addEventListener("click", () => {
  myName = String(new FormData(joinForm).get("displayName") || "").trim();
  const rounds = Number(roundsInput?.value || 5);
  const difficulty = String(difficultySelect?.value || "all");
  const autoStart = String(autoStartSelect?.value || "manual");
  socket.emit("create_room", { displayName: myName, rounds, difficulty, autoStart });
});

joinBtn.addEventListener("click", () => {
  myName = String(new FormData(joinForm).get("displayName") || "").trim();
  const roomCode = String(roomCodeInput?.value || "").trim().toUpperCase();
  socket.emit("join_room", { displayName: myName, roomCode });
});

startBtn.addEventListener("click", () => {
  socket.emit("start_game", {});
});

skipBtn.addEventListener("click", () => {
  disableOptions();
  setSkipVisible(false);
  socket.emit("submit_answer", {
    round: current.round,
    questionId: current.questionId,
    choice: null,
  });
});

