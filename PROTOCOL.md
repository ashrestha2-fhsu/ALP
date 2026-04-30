# Protocol (Socket.IO Events)

This project uses Socket.IO (WebSockets) for application-layer, real-time messaging.

## Conventions

- **Room code**: one room per server instance, identified by a short code.
- **Authority**: the server is authoritative for timing, scoring, and game state.
- **Data format**: JSON payloads.
- **IDs**: `playerId` is the Socket.IO `socket.id`.
- **Host-owned settings**: rounds/difficulty/auto-start are chosen when the room is created and then locked.

## Client → Server events

### `create_room`

Create a new room and become the host.

Payload:

```json
{ "displayName": "Adarsha", "rounds": 5, "difficulty": "easy", "autoStart": "manual" }
```

Server behavior:
- Trims name, validates length, rejects empty.
- Generates a room code and sets the host.
- Stores settings (`rounds`, `difficulty`, `autoStart`) for the room.
- Broadcasts `lobby_state`.

### `join_room`

Join an existing room using its code.

Payload:

```json
{ "displayName": "Sita", "roomCode": "A1B2C3" }
```

### `start_game`

Start the game (allowed only while in lobby).

Payload:

```json
{}
```

Rules:
- Only the **host** can start the game.
- Settings come from room creation (payload is ignored).

### `submit_answer`

Submit one answer for the current question.

Payload:

```json
{ "round": 1, "questionId": "q1", "choice": 2 }
```

Rules:
- `choice` is **0..3** (index into options).
- Clients may also send `choice: null` to **skip** (earns 0 points).
- **No negative marking**: wrong/late answers earn 0.
- Server ignores duplicate submissions for the same question from the same player.

## Server → Client events

### `room_created`

Sent to the host after successful room creation.

Payload:

```json
{
  "roomCode": "A1B2C3",
  "hostId": "socketId",
  "settings": { "rounds": 5, "difficulty": "easy", "autoStart": "1m" },
  "autoStartAtEpochMs": 1710000000000
}
```

### `lobby_state`

Payload:

```json
{
  "status": "lobby",
  "roomCode": "A1B2C3",
  "hostId": "socketId",
  "settings": { "rounds": 5, "difficulty": "easy", "autoStart": "1m" },
  "autoStartAtEpochMs": 1710000000000,
  "players": [{ "id": "socketId", "name": "Adarsha" }],
  "scores": { "socketId": 0 }
}
```

### `question`

Payload:

```json
{
  "status": "round_active",
  "round": 1,
  "question": {
    "id": "q1",
    "text": "What is the zero value of int in Go?",
    "options": ["-1", "0", "nil", "undefined"]
  },
  "deadlineEpochMs": 1710000000000
}
```

### `answer_result`

Acknowledgement to the submitting client.

Payload:

```json
{ "round": 1, "questionId": "q1", "correct": true, "earned": 10, "totalScore": 20 }
```

### `leaderboard`

Payload:

```json
{
  "round": 1,
  "standings": [{ "id": "socketId", "name": "Adarsha", "score": 20 }]
}
```

### `game_end`

Payload:

```json
{
  "status": "game_end",
  "standings": [{ "id": "socketId", "name": "Adarsha", "score": 80 }]
}
```

### `error`

Payload:

```json
{ "code": "BAD_REQUEST", "message": "displayName is required" }
```

