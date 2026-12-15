# Nuntidux protocol, draft 0.1.0

This is the first written form of the contract agreed between Ludidux and Mensadux on 13 Dec 2026, with Mappadux's screen messages folded in. Where the code and this page disagree, the code (`src/`) wins and this page is out of date.

Sources, latest first: Mensadux round 4 > R4 > Mensadux round 3 > R3 > section 0 > sections 1 to 6 of the handoff record. Anything from **R7** (topology with no hardware assumed, 15 Dec) is **provisional**: Mensadux has not answered it yet. Provisional fields are optional, so a peer that ignores them still works.

## 1. Envelope

```ts
{ id, type, source, data, ts, seq, requestId? }
```

- `source` names the sending app. `seat` lives inside `data`, never at the top level.
- `ts` is the sender's clock, advisory only. Nothing orders events across machines by it. Inside a game, the Ludidux move log gives the order.
- `seq` goes up by one per message from a sender on a connection and restarts at 1 for each `hello.epoch`. It only spots gaps: nothing is buffered or reordered by it.
- `requestId` is set on every command and echoed on its result.

Helpers: `Sender` stamps outgoing messages; `parseMessage` validates incoming ones. **Unknown types are ignored, never errors.** A command without `requestId` is invalid.

## 2. Kinds

| Kind | Meaning |
| --- | --- |
| event | Something happened. Users may bind to it (Mensadux bindings). |
| command | Something to do. Goes straight to a handler, never through bindings, and always answers `command.result {ok, error?}` with the same `requestId` (`device.command` answers `device.result`). |
| result | The answer to a command. |
| control | Connection housekeeping: hello, bye, state.request, screen roles. |

## 3. Connection

1. Each side sends `hello {app, role, protocolVersion, epoch, tableId?, seat?, capabilities[]}` first. Roles: `host`, `table`, `player`, `gm`, `screen` (`screen` replaced `projector` in round 3; `gm` is the GM's own client, a private audience, never a public screen).
2. Versions: same major is compatible; before 1.0 the minor must match too.
3. After hello each side sends its current public state unasked (Ludidux: `ludidux.session`, `turn`, `score`, any running `timer` and `waiting`; Mensadux: `table.layout`, `camera.list`, `device.capabilities`).
4. On a seq gap, or a new epoch from a peer (for example the Ludidux table restarting), the receiver sends `state.request` and the peer answers with the same messages as in step 3. `Connection` in `nuntidux/transport` does this for you.
5. `pointer.move` is the one lossy stream: drop anything older than the newest seen per seat (`LatestOnly`).

**R7, provisional:** hello may also carry `nodeId` and `endpoints: [{id, kind, ...}]`, kind one of `screen`, `camera`, `input`, `dice`, `rfid`, `audio`, `actuator`. A node offers any number of each; role is separate from node.

## 4. Coordinates

Two kinds of table millimetre, never mixed:

- **edgeMm**: distance along the table edge. Seats, LED overlays, `seat.located`.
- **planeMm** `{x, y}`: the play surface from above. Origin is the corner nearest the start of LED run 0; x runs along run 0's side, y along run 1's. Cameras, `board.pose`, `pointer.move`, every `project.*` shape.

`table.layout.plane.edgeToPlane` is the mapping as data (straight perimeter pieces); `edgeToPlane()` evaluates it. Homographies are row-major 3x3.

## 5. Authority and pausing (behaviour, not messages)

- When a Ludidux session runs, it owns turn and game state; Mensadux follows. If it drops mid-game, Mensadux pauses ("game app disconnected").
- "Continue on the table" (the companion kit on the Pi) is offered only when `ludidux.session.companionGrade` is true. Otherwise the table offers only "end game".
- Ludidux back with the same `gameId` after the table carried on: Mensadux stays paused, sends the kit's public state, players choose (default: the table's version). If they keep it, Ludidux resumes and sends `ludidux.session` with `resumedFromTable: true`. A different `gameId` is a new session.
- A physical `dice.roll` is game input, checked against the die's owner (`table.layout.dice`, or the phone/GM app's own assignment).
- Devices decide nothing; what they report is the record; a mismatch pauses the game. Moving hardware never moves while a camera sees hands in its area.
- Private camera frames (`camera.snapshot.private`) go only to the Ludidux host and are never logged or cached past the request. Images always travel by reference (`imageRef`), never on the event bus.

## 6. Screens

Any window on any client can be a screen. Local and remote screens behave the same; only the transport differs (same browser: BroadcastChannel; anything else, including another browser on the same machine: PeerJS).

- Screens announce themselves with Mappadux's `projector_hello`, plus `surface` when they show on the table. Mappadux's names (`projector_hello`, `projector_bye`, `projector_role`, `projector_shutdown`, `view_placeholder`, `starmap_show`) are kept exactly; a screen's `clientId` is its screenId.
- Each screen has one base slot (one app's view, or black) with guide layers from any app on top. The table mode picks the default holder, the host can override, an app can ask for (`screen.slot.request`) or release (`screen.slot.release`) a slot, and a screen goes black if its holder drops. The host publishes `screen.slots`.
- Views come only from an allowlist, and every entry declares its audience. Only `public` views go in a base slot or guide layer; `gm` views go only to GM clients; `seat` views only to that seat's own device; an unlabelled view is refused. `view_show` names an allowlist entry, never a URL. (Mappadux has no viewer-side allowlist today: that is new viewer work.)
- Screens are public: they never get seat-private data.
- `project.*` without `screenId` goes to every screen with a table surface (possibly none).
- Alignment belongs to the surface: Mensadux stores the warp per screenId on the Pi (`screen.calibration`, provisional). Plane-mm views and guide layers get it; Mappadux's map keeps its own calibration; screens without a surface are never warped.

`ScreenRouter` in `nuntidux/screen` implements these rules for the session host.

## 7. Topology (provisional, R7)

`nuntidux/topology`: the live topology is built from what joins (`Topology.join(hello)`); a `TableProfile` says only what is expected and how it is calibrated (`compareProfile`). `evaluateFeatures` switches off only features whose endpoints are missing and gives a reason players can read. Cameras are always a list; `bestCamera` picks the sharpest public camera covering a point, and a point no camera covers is unwatched, never guessed. Close-up cameras can be reserved for one job.

## 8. Placeholders

`nuntidux/stubs`: `FakeDice`, `fakePuckPress`, `LoggingDevice`, `fakeShuffler`, `FakeCamera` (renders from an image the app supplies, such as the Ludidux mockup board). A fake screen is any browser window. Real drivers come when hardware is chosen.

## 9. Transport

`nuntidux/transport`, lifted from Mappadux (`src/p2p`, MIT, same author) and reshaped so every app gets the same thing: a `Link` (`send`, `onReceive`, `close`) per connection, and `Connection` on top of it for hello, seq/epoch and resync.

- **PeerJS host** (`PeerHost`): registers the room code as its peer id (picks a new word code if it is taken; rebuilds the peer after a broker drop, keeping the code). Gives the app **one Link per guest**, keyed by the guest's stable `clientId`, with `onGuestOpen` / `onGuestClose` / `onGuestBlocked` (ICE failed: only the host can fix it by adding a relay). It never broadcasts; the app decides what each guest gets.
- **PeerJS guest** (`PeerGuest`): one Link for its whole life; reconnects with backoff (2, 4, 8, 16, then 30 s); `resume()` / `watchVisibility()` reconnect after more than 10 s hidden, because phone sleep often kills the channel without a close event.
- **Same-browser windows** (`LocalHost`, `LocalGuest`): BroadcastChannel with addressed frames, so the host still gets one Link per window. Pings both ways; silence for 10 s counts as gone. Only reaches the same browser profile and origin.
- **Room codes and join links**: `generateRoomCode`, `buildJoinUrl` / `parseJoinUrl` (`<page>?instance=&ice=#room-code`).
- **Relays**: `peerConfigFor`, the `ice=` param, `iceVerdict`, and `ManagedRelay` (optional short-lived TURN credentials; never blocks a connection).
- **No PeerJS dependency**: the app passes a factory, `(id, opts) => id ? new Peer(id, opts) : new Peer(opts)`, so the same code runs in browsers, on the Pi (a node-datachannel build) or in tests.
- **Offline tables**: pass `server: {host, port, path}` to point both sides at a local PeerJS server (for example `npx peer --port 9000` on the Pi or games PC).
- Not lifted: Mappadux's chunked map-blob transfer. In the suite images travel by reference.

## 10. Message catalogue

Generated from `src/families` at 0.1.0.

| Family | Type | Kind | Note |
| --- | --- | --- | --- |
| connection | `hello` | control |  |
| connection | `bye` | control |  |
| connection | `state.request` | control |  |
| connection | `command.result` | result |  |
| game | `ludidux.session` | event |  |
| game | `ludidux.turn` | event |  |
| game | `ludidux.waiting` | event | Simultaneous play: who has not answered yet. |
| game | `ludidux.phase` | event |  |
| game | `ludidux.score` | event |  |
| game | `ludidux.timer` | event |  |
| game | `ludidux.alert` | event | Soft enforcement: highlight rule breaks, do not block them. |
| game | `ludidux.gameover` | event |  |
| game | `scene.change` | event | From Mappadux, Ovid or Ludidux phases. Later chain (5c). |
| table | `table.command` | event |  |
| table | `table.load` | event | For example an RFID card loading a rule pack. |
| table | `dice.roll` | event | Senders: Mensadux, the GM app, or a player phone; envelope source names which. A physical roll is game input, checked against the die owner. |
| table | `seat.located` | event |  |
| table | `table.layout` | event | Sent on hello and whenever it changes. |
| table | `seat.map` | event | At game start, confirmed by players. Afterwards every seat in either direction is the Ludidux seat. |
| camera | `camera.list` | event |  |
| camera | `camera.request` | command |  |
| camera | `camera.snapshot` | event, private data | Private when `private` is set. |
| camera | `board.pose` | event | Per camera (R7). Sent by Mensadux or computed by Ludidux. |
| project | `project.layer` | command |  |
| project | `project.highlight` | command |  |
| project | `project.arrow` | command |  |
| project | `project.clear` | command |  |
| device | `device.capabilities` | event |  |
| device | `device.command` | command |  |
| device | `device.result` | result |  |
| device | `device.stop` | command | Either direction. Stops all moving hardware now; skips any queue. |
| screen | `projector_hello` | control | Screen to host, on connect and on resize. |
| screen | `projector_bye` | control |  |
| screen | `projector_role` | control | Host to screens; screens ignore it unless targetId is their clientId. |
| screen | `projector_shutdown` | control |  |
| screen | `view_placeholder` | control |  |
| screen | `starmap_show` | control | Mappadux legacy form of view_show (frames the SSE player view). New senders use view_show. |
| screen | `view_show` | control | Generalised "show another app's view". Names an allowlist entry, never a URL: a screen only frames allowlisted addresses. |
| screen | `screen.slot.request` | command | An app asks to hold a screen's base slot. Without screenId: every screen with a table surface. |
| screen | `screen.slot.release` | command |  |
| screen | `screen.slots` | event | Host to everyone: who holds each screen's base slot (null = black). |
| screen | `screen.calibration` | event (provisional) | Mensadux to host: the stored warp for a screen's surface. |
| screen | `table.mode` | event (provisional) | Table mode (Mensadux): picks each screen's default base slot holder. |
| capture | `capture.state` | event | Recording needs everyone's agreement; default off. |
| capture | `capture.segment` | event, private data |  |
| capture | `capture.forget` | command |  |
| notes | `notes.update` | event |  |
| pointer | `pointer.move` | event, lossy | Unreliable, unordered channel; drop anything older than the newest seen (LatestOnly). |

## 11. Not decided here

- Mensadux's answer to R7 (whether `hello.endpoints` fits how it describes its devices, or it prefers `device.capabilities` only).
- Card handler parameters (parked; `device.*` stays generic).
- The rule pack format. Alex wants it reusable everywhere; whether it lives here or in Ludidux is open.
- Camera resolution (to be measured in the watched-table spike).
