# MCQ Quiz Battle (Single Room)

Real-time multiplayer MCQ quiz using a client–server architecture (Socket.IO / WebSockets).

## Run

```bash
cd mcq-quiz-battle
npm install
npm run dev
```

Open in two browser windows:
- `http://localhost:3000`

## How to play

1. Enter a **display name**
2. Host clicks **Create room** (choose rounds + difficulty first)
3. Share the **room code** with others
4. Other players enter the code and click **Join room**
5. Host clicks **Start game**
6. Answer each MCQ before the timer ends

Scoring:
- Correct answer: **+10**
- Wrong/late answer: **+0** (no negative marking)

## Manual test checklist (acceptance)

- Two+ browsers join; both receive the same question.
- Submitting after deadline results in **Wrong or late (+0)**.
- Wrong answer results in **+0** (no deduction).
- Leaderboard updates after each round.
- Players in the same room share the same settings (rounds + difficulty).

## Docs

- See `PROTOCOL.md` for event names and payloads.

