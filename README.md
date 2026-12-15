# Nuntidux

The shared message protocol for Sublime's table apps: **Ludidux** (board games), **Mensadux** (the physical table and its devices) and **Mappadux** (role-playing virtual tabletop). From *nuntius*, messenger.

It holds the message envelope, the version handshake, the message families, screen routing and an abstract topology of nodes and endpoints. It assumes no particular hardware: every endpoint kind has a placeholder driver until real hardware is chosen.

Status: **draft 0.1.0**. The full write-up is [docs/protocol.md](docs/protocol.md). Parts marked *provisional* come from the R7 topology proposal, which Mensadux has not answered yet.

## Use it

Import it straight from GitHub (npm builds it on install):

```sh
npm install github:FrunkQ/Nuntidux#v0.1.0
```

```ts
import { Sender, parseMessage } from 'nuntidux';
import { Connection } from 'nuntidux/transport';
import { ScreenRouter } from 'nuntidux/screen';
import { Topology } from 'nuntidux/topology';
import { FakeDice } from 'nuntidux/stubs';

const out = new Sender('ludidux');
link.send(out.make('ludidux.turn', { seat: 'p1', round: 3 }));

const r = parseMessage(incoming);
if (r.status === 'ok') handle(r.message); // unknown types come back as 'ignored', never errors
```

## Layout

| Path | What |
| --- | --- |
| `src/envelope.ts`, `src/hello.ts`, `src/sequence.ts`, `src/version.ts` | Envelope, hello and capabilities, seq/epoch resync, version check |
| `src/families/` | One file per family: connection, game, table, camera, project, device, screen, later chains (capture, notes, pointer) |
| `src/geometry.ts` | edgeMm and planeMm helpers, homographies, polygons |
| `src/transport/` | `Link` and `Connection`; PeerJS host and guest (one link per guest, reconnect, resume after sleep); same-browser BroadcastChannel path; room codes, join links, relays. Lifted from Mappadux |
| `src/screen/` | `ScreenRouter`: base slots, allowlist and audiences, `project.*` fan-out |
| `src/topology/` | Nodes and endpoints, table profiles, feature switch-off, camera choice (provisional) |
| `src/stubs/` | Placeholder drivers: dice, pucks, logging device, shuffler, camera |

## Develop

```sh
npm install
npm run check   # typecheck + tests
npm run build
```

Node 22 or later. Runtime dependency: zod.

## Licence

Apache License 2.0. Copyright Sublime Technologies Limited. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
