const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const questions = require("./questions.json");

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

const app = express();
app.use(express.static(path.join(__dirname, "public")));

const httpServer = http.createServer(app);
const io = new Server(httpServer);

const MIN_NAME_LEN = 1;
const MAX_NAME_LEN = 20;
const DEFAULT_POINTS_PER_CORRECT = 10;
const DEFAULT_QUESTIONS_PER_GAME = 5;
const DEFAULT_SECONDS_PER_QUESTION = 20;
const MIN_ROUNDS = 1;
const MAX_ROUNDS = 20;
const DIFFICULTIES = new Set(["easy", "medium", "hard", "all"]);
const ROOM_CODE_LEN = 6;
const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const AUTO_START_MODES = new Set(["manual", "1m", "2m"]);
const AUTO_START_SECONDS = { manual: 0, "1m": 60, "2m": 120 };

function normalizeName(displayName) {
  if (typeof displayName !== "string") return "";
  return displayName.trim().slice(0, MAX_NAME_LEN);
}

function standingsFrom(players, scores) {
  return Array.from(players.entries())
    .map(([id, name]) => ({ id, name, score: scores.get(id) || 0 }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

const game = {
  roomCode: null,
  hostId: null,
  settings: { rounds: DEFAULT_QUESTIONS_PER_GAME, difficulty: "all", autoStart: "manual" },
  status: "lobby", // lobby | round_active | game_end
  players: new Map(), // socketId -> displayName
  scores: new Map(), // socketId -> number
  round: 0,
  questionOrder: [],
  currentQuestion: null,
  deadlineEpochMs: null,
  answeredBy: new Set(), // socketIds who already submitted for current question
  roundTimer: null,
  autoStartTimer: null,
  autoStartAtEpochMs: null,
};

function createRoomCode() {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LEN; i += 1) {
    code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return code;
}

function inActiveRoom(socket) {
  return typeof game.roomCode === "string" && socket.rooms.has(game.roomCode);
}

function lobbyPayload() {
  return {
    status: game.status,
    roomCode: game.roomCode,
    hostId: game.hostId,
    settings: game.settings,
    autoStartAtEpochMs: game.autoStartAtEpochMs,
    players: Array.from(game.players.entries()).map(([id, name]) => ({
      id,
      name,
    })),
    scores: Object.fromEntries(game.scores.entries()),
  };
}

function broadcastLobbyState() {
  if (!game.roomCode) return;
  io.to(game.roomCode).emit("lobby_state", lobbyPayload());
}

function pickQuestions(all, count) {
  const copy = all.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length));
}

function normalizeDifficulty(value) {
  if (typeof value !== "string") return "all";
  const v = value.trim().toLowerCase();
  return DIFFICULTIES.has(v) ? v : "all";
}

function normalizeRounds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_QUESTIONS_PER_GAME;
  const r = Math.floor(n);
  if (r < MIN_ROUNDS) return MIN_ROUNDS;
  if (r > MAX_ROUNDS) return MAX_ROUNDS;
  return r;
}

function normalizeAutoStart(value) {
  if (typeof value !== "string") return "manual";
  const v = value.trim().toLowerCase();
  return AUTO_START_MODES.has(v) ? v : "manual";
}

function filterByDifficulty(all, difficulty) {
  if (difficulty === "all") return all;
  return all.filter((q) => q.difficulty === difficulty);
}

function safeQuestionForClient(q) {
  return { id: q.id, text: q.text, options: q.options };
}

function clearRoundTimer() {
  if (game.roundTimer) clearTimeout(game.roundTimer);
  game.roundTimer = null;
}

function clearAutoStartTimer() {
  if (game.autoStartTimer) clearTimeout(game.autoStartTimer);
  game.autoStartTimer = null;
  game.autoStartAtEpochMs = null;
}

function startGameAsHost(hostSocket) {
  // Settings are chosen at room creation time to keep all clients consistent.
  const difficulty = game.settings.difficulty;
  const rounds = game.settings.rounds;
  const pool = filterByDifficulty(questions, difficulty);
  if (pool.length < rounds) {
    hostSocket.emit("error", {
      code: "NOT_ENOUGH_QUESTIONS",
      message: `Not enough questions for difficulty '${difficulty}'. Have ${pool.length}, need ${rounds}.`,
    });
    return;
  }

  clearAutoStartTimer();
  game.round = 0;
  game.questionOrder = pickQuestions(pool, rounds);
  startNextRound();
}

function broadcastLeaderboard() {
  if (!game.roomCode) return;
  io.to(game.roomCode).emit("leaderboard", {
    round: game.round,
    standings: standingsFrom(game.players, game.scores),
  });
}

function endGame() {
  clearRoundTimer();
  clearAutoStartTimer();
  game.status = "game_end";
  game.currentQuestion = null;
  game.deadlineEpochMs = null;
  game.answeredBy = new Set();

  if (!game.roomCode) return;
  io.to(game.roomCode).emit("game_end", {
    status: game.status,
    standings: standingsFrom(game.players, game.scores),
  });
  broadcastLobbyState();
}

function startNextRound() {
  clearRoundTimer();

  if (game.questionOrder.length === 0) {
    endGame();
    return;
  }

  game.round += 1;
  game.status = "round_active";
  game.currentQuestion = game.questionOrder.shift();
  game.answeredBy = new Set();
  game.deadlineEpochMs = Date.now() + DEFAULT_SECONDS_PER_QUESTION * 1000;

  if (!game.roomCode) return;
  io.to(game.roomCode).emit("question", {
    status: game.status,
    round: game.round,
    question: safeQuestionForClient(game.currentQuestion),
    deadlineEpochMs: game.deadlineEpochMs,
  });

  game.roundTimer = setTimeout(() => {
    broadcastLeaderboard();
    startNextRound();
  }, DEFAULT_SECONDS_PER_QUESTION * 1000 + 250);
}

io.on("connection", (socket) => {
  socket.emit("lobby_state", lobbyPayload());

  socket.on("create_room", (payload) => {
    if (game.roomCode) {
      socket.emit("error", { code: "ROOM_EXISTS", message: "A room already exists on this server" });
      return;
    }

    const name = normalizeName(payload?.displayName);
    if (name.length < MIN_NAME_LEN) {
      socket.emit("error", { code: "BAD_REQUEST", message: "displayName is required" });
      return;
    }

    const difficulty = normalizeDifficulty(payload?.difficulty);
    const rounds = normalizeRounds(payload?.rounds);
    const autoStart = normalizeAutoStart(payload?.autoStart);
    const pool = filterByDifficulty(questions, difficulty);
    if (pool.length < rounds) {
      socket.emit("error", {
        code: "NOT_ENOUGH_QUESTIONS",
        message: `Not enough questions for difficulty '${difficulty}'. Have ${pool.length}, need ${rounds}.`,
      });
      return;
    }

    game.roomCode = createRoomCode();
    game.hostId = socket.id;
    game.settings = { rounds, difficulty, autoStart };
    game.status = "lobby";

    socket.join(game.roomCode);
    game.players.set(socket.id, name);
    game.scores.set(socket.id, 0);

    clearAutoStartTimer();
    const delaySec = AUTO_START_SECONDS[autoStart] || 0;
    if (delaySec > 0) {
      game.autoStartAtEpochMs = Date.now() + delaySec * 1000;
      game.autoStartTimer = setTimeout(() => {
        if (game.status !== "lobby") return;
        // Host might have disconnected; only start if host still exists.
        const hostSocket = io.sockets.sockets.get(game.hostId);
        if (!hostSocket) return;
        startGameAsHost(hostSocket);
      }, delaySec * 1000);
    }

    socket.emit("room_created", {
      roomCode: game.roomCode,
      hostId: game.hostId,
      settings: game.settings,
      autoStartAtEpochMs: game.autoStartAtEpochMs,
    });
    broadcastLobbyState();
  });

  socket.on("join_room", (payload) => {
    if (!game.roomCode) {
      socket.emit("error", { code: "NO_ROOM", message: "No room exists yet. Create one first." });
      return;
    }
    if (game.status !== "lobby") {
      socket.emit("error", { code: "GAME_ALREADY_STARTED", message: "Game already started" });
      return;
    }

    const code = typeof payload?.roomCode === "string" ? payload.roomCode.trim().toUpperCase() : "";
    if (code !== game.roomCode) {
      socket.emit("error", { code: "BAD_ROOM_CODE", message: "Invalid room code" });
      return;
    }

    const name = normalizeName(payload?.displayName);
    if (name.length < MIN_NAME_LEN) {
      socket.emit("error", { code: "BAD_REQUEST", message: "displayName is required" });
      return;
    }

    socket.join(game.roomCode);
    game.players.set(socket.id, name);
    if (!game.scores.has(socket.id)) game.scores.set(socket.id, 0);
    broadcastLobbyState();
  });

  socket.on("start_game", (payload) => {
    if (!inActiveRoom(socket)) {
      socket.emit("error", { code: "NOT_IN_ROOM", message: "Join the room first" });
      return;
    }
    if (socket.id !== game.hostId) {
      socket.emit("error", { code: "NOT_HOST", message: "Only the host can start the game" });
      return;
    }
    if (game.status !== "lobby") {
      socket.emit("error", { code: "BAD_STATE", message: "Game is not in lobby" });
      return;
    }
    if (game.players.size < 1) {
      socket.emit("error", { code: "NOT_ENOUGH_PLAYERS", message: "Need at least 1 player" });
      return;
    }
    if (game.settings.autoStart !== "manual") {
      socket.emit("error", {
        code: "AUTO_START_ENABLED",
        message: "Auto-start is enabled for this room. Manual start is disabled.",
      });
      return;
    }

    startGameAsHost(socket);
  });

  socket.on("submit_answer", (payload) => {
    if (!inActiveRoom(socket)) {
      socket.emit("error", { code: "NOT_IN_ROOM", message: "Join the room first" });
      return;
    }
    if (game.status !== "round_active" || !game.currentQuestion) {
      socket.emit("error", { code: "BAD_STATE", message: "No active question" });
      return;
    }

    if (!game.players.has(socket.id)) {
      socket.emit("error", { code: "NOT_JOINED", message: "Join first" });
      return;
    }

    const { round, questionId, choice } = payload || {};
    if (round !== game.round || questionId !== game.currentQuestion.id) {
      socket.emit("error", { code: "BAD_REQUEST", message: "Round/question mismatch" });
      return;
    }

    if (game.answeredBy.has(socket.id)) return;
    game.answeredBy.add(socket.id);

    const now = Date.now();
    const onTime = typeof game.deadlineEpochMs === "number" && now <= game.deadlineEpochMs;
    const choiceNum = Number(choice);
    const validChoice = Number.isInteger(choiceNum) && choiceNum >= 0 && choiceNum <= 3;

    const correct = onTime && validChoice && choiceNum === game.currentQuestion.answerIndex;
    const earned = correct ? DEFAULT_POINTS_PER_CORRECT : 0;
    game.scores.set(socket.id, (game.scores.get(socket.id) || 0) + earned);

    socket.emit("answer_result", {
      round: game.round,
      questionId: game.currentQuestion.id,
      correct,
      earned,
      totalScore: game.scores.get(socket.id) || 0,
    });

    // Optional: if everyone answered, end early.
    if (game.answeredBy.size >= game.players.size) {
      broadcastLeaderboard();
      startNextRound();
    }
  });

  socket.on("disconnect", () => {
    // Keep scores by default, but remove from current player list.
    game.players.delete(socket.id);

    // If host leaves, end the room (simple behavior for course project).
    if (socket.id === game.hostId) {
      clearRoundTimer();
      clearAutoStartTimer();
      const oldCode = game.roomCode;
      game.roomCode = null;
      game.hostId = null;
      game.status = "lobby";
      game.players = new Map();
      game.scores = new Map();
      game.round = 0;
      game.questionOrder = [];
      game.currentQuestion = null;
      game.deadlineEpochMs = null;
      game.answeredBy = new Set();
      game.roundTimer = null;
      game.autoStartTimer = null;
      game.autoStartAtEpochMs = null;

      if (oldCode) io.to(oldCode).emit("error", { code: "ROOM_CLOSED", message: "Host disconnected. Room closed." });
      return;
    }

    broadcastLobbyState();
  });
});

httpServer.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Server running on http://localhost:${PORT}`);
});

