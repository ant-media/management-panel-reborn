# Streams: table, drawer, playback

The per-app **Live Streams** tab: a master table, a detail drawer that docks beside it, and the
embedded player. All of it lives in `src/features/streams/`.

## The split

`app-streams-tab.tsx` owns the layout. The drawer is a 580px dock whose *own width* animates
between 580 and 0; the inner wrapper stays fixed at 580 so content is clipped, never re-laid-out.
Below 640px (`useIsNarrow`) the drawer is a full-screen overlay instead.

**Compact is a width decision, not a breakpoint.** The table degrades to 6 columns only when the
space beside the dock drops under `FULL_TABLE_MIN_WIDTH` (1040px), so a 1080p-and-up monitor keeps
the full 9-column table docked beside the drawer. Compact drops the checkbox, Bitrate, Duration and
the inline row buttons, and swaps the thumbnail for a 44px `PlayCell` (*Playback* below); it keeps
Stream, Status, Viewers, Created and the `⋯` menu. The name cell tightens to 150px to pay for it.
The sidebar auto-collapses on the same condition (docked *and* too tight), edge-triggered so a
manual toggle isn't fought.

**The decision is computed from the viewport** (`useViewportWidth`), modelling the sidebar and
dock widths explicitly. Do not measure the table row: it animates when the sidebar collapses
(256↔60 over 200ms), so a measured width lags, `compact` flips mid-animation, and the columns
visibly pop.

## The drawer

Lives in `src/features/streams/drawer/`, one file per block it renders: `drawer.tsx` (shell, header,
empty state), `action-bar.tsx`, `metrics.tsx`, `recording.tsx`, `section.tsx`. One body, two shells
(`mode: 'inline' | 'overlay'`). The backdrop and the body scroll-lock are overlay-only; ESC and
focus-into-panel apply to both.

- **Header:** identity only. Thumbnail, name, `StreamStatus` badge, type / resolution / duration /
  origin, then the `⋯` menu and close. No action buttons: they live in the bar below.
- **Action bar:** four tappable tiles, Play / Start-Stop / Edit / Delete, above the metric tiles and
  deliberately sharing their radius, border and gap so the two rows read as one system. Tiles are
  the mobile-friendly target the header icons never were. An action that doesn't apply stays in
  place, greyed, with a tooltip saying why (offline, publisher-started, VoD), so the grid never
  reflows and the rule is discoverable. Edit is gated on `isEditable` (everything but a VoD record)
  and opens the modal described in *Editing* below.
- **Metrics:** three tiles (Bitrate / Viewers / Speed) driving one shared animated chart. Each
  metric is defined once (`METRICS` in `metrics.tsx`: label, colour, series, value, axis format) and
  both the tile and the chart read that entry, so the two cannot disagree about the same number.
- **Recording** and **Re-streaming** are collapsible sections; see below.
- **Every action resolves through `streamAction`** (`stream-actions.ts`) and executes through
  `useStreamActions`, owned by the parent. The row button, the `⋯` menu (`buildRowMenu`) and the
  drawer all read that one resolver, so a stream's label, icon and click can never disagree. Never
  branch on type/status at a call site; extend the resolver. Truth table: *Start and stop* below.
- **Recording mutates through `recordStream`** (same file), shared by the drawer section and the ⋯
  menu: the encoder guard (H.264 for MP4, VP8 for WebM) and the wording live there once. The caller
  owns its busy flag and decides what to refresh. The state reads through `recordingOf` (`types.ts`:
  per-stream override over the app default, no WebM on Community), shared by the drawer, the menu
  and the row.
- **The row shows a `REC` tally beside the status badge** while an on-air stream records; the
  tooltip names the formats. An offline stream with recording armed shows nothing in the row, only
  in the drawer. It sits in Status, not beside LIVE, because the name cell is width-capped and a
  second chip there truncates the name, worst in compact mode.

Status is the shared 5-state health model (Healthy / Unhealthy / Preparing / Offline / Error; dot
= liveness, ping = on air, breathing = connecting, background = severity, verdict in `health.ts`).
No red on a live state: Healthy is green with a `--ok-dot` ping, Unhealthy amber with its own dot,
Preparing a breathing `--pending-dot` on the khaki `pending` tone. Encoding speed rides as a sub-line
under the badge; resolution lives in the badge's tooltip.

### Sections and what persists

**A titled block is a `Section` (`drawer/section.tsx`); an untitled one isn't.** That is the whole
rule. The action bar and the metric tiles carry no title, so they are always visible with no
"always expanded" flag to maintain. Recording and Re-streaming are titled, so they collapse.

Each section stores its own collapsed bit under `streams.drawer.<id>` (`useStoredState`), which is
why a collapse survives stream-switching, closing the drawer, and a reload. Deliberately **one key
per section, storing `collapsed`, never a shared map**: several `useStoredState` instances over one
map each hold their own copy and would clobber each other, and an absent or corrupt key must read
as *open* so bad storage can never hide content.

A collapsed header still reports its state through `meta` (`MP4 · WebM`, `1/2 forwarding`): a
failed endpoint or a running recording must not hide behind a closed header.

The open chart is not stored: it lives in `app-streams-tab.tsx` (`metric`), because the drawer is
keyed by stream id and remounts on every row click. So the picked chart follows you across streams
and dies with the tab, and the tab is keyed by app name, so a different app starts fresh.

## Start and stop

The truth table `streamAction` implements. One resolver, three call sites (row button, `⋯` menu,
drawer tile), so a stream's label, icon and click cannot disagree.

| Type | Idle (`created`, `finished`) | `preparing` | `broadcasting` | Error (`error`, `failed`, `terminated_unexpectedly`) |
| --- | --- | --- | --- | --- |
| `streamSource` | **Start** (play, green) | **Stop** (stop, red) | **Stop** (stop, red) | **Start** (play, green) |
| `ipCamera` | **Start** (play, green) | **Stop** (stop, red) | **Stop** (stop, red) | **Start** (play, green) |
| `playlist` | **Start** (play, green) | **Stop** (stop, red) | **Stop** (stop, red) | **Start** (play, green) |
| `NDI` | **Start** (play, green) | **Stop** (stop, red) | **Stop** (stop, red) | **Start** (play, green) |
| `liveStream` (publisher) | *none* | **Force Stop Ingest** (power, red) | **Force Stop Ingest** (power, red) | *none* |
| `VoD` | *none* | *none* | *none* | *none* |

- "Live" is `broadcasting` or `preparing` (`isLive`). Stopping a `preparing` pull is how an operator
  cancels a source stuck on a bad URL, so it stays enabled.
- **A publisher is never plain-stopped, only force-stopped, and that always confirms**
  (`confirm-force-stop-modal.tsx`), because it cuts a live broadcast off mid-stream. Start/Stop of a
  server-pulled source fires straight from the row. Backend: `POST /broadcasts/{id}/stop` closes the
  publisher's connection (`AntMediaApplicationAdapter.stopStreaming`, RTMP), and the enterprise
  `WebRTCApplication.stopStreaming` override extends it to WebRTC and SRT.
- **In the row**, *none* renders an empty slot of the button's exact width, so `⋯` keeps a constant
  x down the column. Compact mode (drawer docked) drops the button and keeps `⋯`.
- Row action buttons are gated by the shared `busy` flag, so rapid clicks don't fan out.
- **NDI Stop always fails on the current backend** and lands on the generic "Could not stop" toast; the
  button stays, as in the legacy console (RISKS.md, NDI). A failed NDI Start carries the server's reason.

## Editing

**Everything that writes a stream's definition lives in `src/features/streams/editor/`**: the two modals
(`new-stream-modal.tsx`, `edit-stream-modal.tsx`), the form chrome they share (`fields.tsx`), the
playlist item editor (`playlist-items.tsx`), and the draft model both speak (`draft.ts`). A stream's
*runtime* (start/stop, playback, recording, metrics) stays outside. That is the same
definition-vs-runtime line `stream-io.ts` draws for import/export.

Edit opens from the drawer's Edit tile and the `⋯` menu's *Edit Stream*. The tab owns
`editing: Broadcast | null` and mounts the modal only while it is set, so the draft seeds from props
with no reset effect. That snapshot is deliberately not a polled value: the list refreshes every 5s,
and re-seeding from a tick would stomp what is being typed.

Every type gets display name, description and the three viewer limits (WebRTC / HLS / DASH). On top:

| Type | Extra fields | Save side effect |
| --- | --- | --- |
| `liveStream` | none | none, safe while broadcasting |
| `streamSource` | Source URL, Auto start/stop | stops + restarts if live |
| `ipCamera` | Camera host (with ONVIF Discover), Username, Password, Auto start/stop | stops + restarts if live; ONVIF reconnect; bad credentials abort |
| `playlist` | Items editor, Loop, Schedule (`plannedStartDate`) | none; re-arms the schedule timer |
| `NDI` | none (the source is fixed, as in the legacy console, which has no NDI edit at all) | none, merged in place even while live |

**`draft.ts` is the whole contract, pure and outside React**, so it is checkable without a renderer:
`toDraft`/`toDraftItems` seed from a `Broadcast`, `toWire` projects a draft to the wire values for one
type, and `diff` of seed-vs-current is the request body. `PUT /broadcasts/{id}` merges the non-null
fields of a `BroadcastUpdate`, so a dirty-only patch is the endpoint's intended usage, not a shortcut.
Four properties fall out of the diff, and each is a bug the moment someone "simplifies" it away:

- **A no-op save is impossible.** Save stays disabled until the patch is non-empty, which dodges the
  Mongo phantom failure (RISKS.md).
- **Runtime state never rides along.** Viewer counts, bitrate and status are on the `Broadcast` we
  seeded from but never in `toWire`, so they cannot be written back.
- **`ipCamera` never sends `streamUrl`**, and a blank credential is omitted rather than sent as `""`.
  Both are silent-corruption traps; RISKS.md has the backend reasoning.
- **The seed is the initial state**, captured once with `useState`, never re-derived from the prop. The
  modal validates *the patch*, not the draft, so a pre-existing odd value (a `0` limit, a schedule in
  the past) can't block an unrelated edit.

Viewer limits show blank for the wire's `-1` sentinel and never surface it; inputs are digit-coerced and
length-capped, so `0` is the only invalid value a user can type. Playlist items round-trip `seekTimeInMs`
and `type` through `PlaylistDraftItem` even though neither has a UI yet (BACKLOG.md): a save replaces the whole
list, so an offset set in the old console would otherwise be silently zeroed. Editing a row's URL keeps
them and drops only the picked VoD's name.

The playlist item editor (`playlist-items.tsx`) adds VoDs through as-you-type suggestions or a
multi-select picker modal (search, thumbnails, pagination), and rows drag to reorder. A pick inserts
the VoD's playable URL via `vodPlaylistUrl` (`features/vods/url-builder.ts`), with a play JWT on
`playJwtControlEnabled` apps. URL contract: RISKS.md.

**Live pulled sources restart on save.** The backend stops, patches and restarts a live `streamSource`
or `ipCamera` whatever the field changed, and a rejected save leaves the stream down. The modal renders a
callout, relabels Save to *Save and restart*, and says so in the error. Detail: RISKS.md.

### Creating an NDI stream

Mirrors the legacy console's NDI dialog. `NdiSourceField` (`fields.tsx`) loads `GET /broadcasts/ndi-streams`
when the NDI type is picked, lists the sources with a Reload button, and takes a typed name too, which
stands in for the legacy *Custom...* option (a source not on the network yet). The display name defaults
to the source. NDI always posts `autoStart=true` and has no Options block: no start toggle, and no
*Record as MP4*, which the legacy dialog never offered for NDI.

A source the server cannot start yet still creates with `success:true` and a message (RISKS.md, NDI);
`onCreated(id, notice)` hands it to the tab, which flashes it as a `warn` toast. On Community (`/enterprise-edition` answers `success:false`) the NDI segment is disabled with a
tooltip; an unknown edition never blocks, and the server's own "NDI support is not available." still
reaches the form.

### What create and edit share, and what they must not

They share the **leaf fields** (`fields.tsx`: `FieldLabel`, `TextField`, `ToggleRow`,
`OnvifCameraHostField`), the **playlist item editor**, and the **draft model** (`draft.ts`, whose
`STREAM_URL_RE` is the one place the backend's scheme whitelist is encoded). Those compose cleanly
precisely because they sit *below* the create/edit distinction and neither knows which modal it is in.
`fields.tsx` carries its own input chrome, a size apart from the shared `Field` kit in
`components/shared/form.tsx`, so don't mix the two kits in one modal.

**Do not factor the per-type sections into shared "views."** It looks like duplication and isn't: the
two modals disagree on nearly every field, so a shared `<IpCameraFields mode="create" | "edit">` would
thread that flag through all of it and hide the divergence instead of expressing it.

- Create has a **type switcher**; edit has none (the backend ignores `type` on update).
- Create has an editable **Stream ID**; in edit it is identity, a read-only chip in the header.
- Create has **Record as MP4**; edit cannot, because `updateStreamInfo` silently ignores `mp4Enabled`
  (recording only moves through `PUT /broadcasts/{id}/recording/{bool}`).
- Create's pulled-source toggle is **"start fetching now"** (the `?autoStart` query param, not a field);
  edit's is **`autoStartStopEnabled`** (a persisted field). They look like the same switch and are not.
- IP camera credentials are **required** on create and **"blank keeps the stored one"** on edit.
- **Viewer limits** and **Schedule** are edit-only.
- Create POSTs a whole object; edit diffs against a seed and PATCHes only what moved.

The JSX that is actually near-identical between them comes to roughly 20 lines, because each block
already delegates to a shared leaf. That is not worth an abstraction.

## Playback

An `iframe` of the app's own `play.html` inside an `xl` `Modal` (`player-modal.tsx`). No player
dependency (`@antmedia/web_player` is ~5.5MB); the page negotiates the protocol itself. The modal
is rendered only while playing, so closing unmounts the iframe and the session dies with it.

**PTZ** (`ptz.ts`, `ipCamera` only) is the legacy console's own overlay, not a rebuild. Legacy builds
`@antmedia/web_player` with `isIPCamera` and a `restAPIPromise` that tunnels through the backend proxy.
`play.html` exposes the same player as `window.webPlayer`, so `PlayerFrame`'s `onPlayerLoad` sets those
two fields on it, and the player behaves exactly as in legacy: once the video fires `play`, a **PTZ**
button joins the control bar and toggles an overlay (zoom -/+ above four arrows, bottom-right, kept in
fullscreen). Each click is one `relative` move of 0.1 (left is +X, up is +Y, zoom in is +Z). There is no
hold and no stop. One addition over legacy, which only logs failures: a rejected move floats a short
error pill over the top of the video (`PlayerFrame`'s `notice`, fed by `useToast`). It clears itself
after 8s, or on the next good move. It sits in the panel, outside the iframe, so fullscreen hides it. The
move carries the panel's stream id, not the player's subFolder-prefixed one, which misses the route in
legacy. Same-origin only, so not under `pnpm dev` ([RISKS.md](../RISKS.md)).

Launch points: the **row's leading cell** (broadcasting rows), the drawer's **Play tile**, and
`⋯ > Play > Play Embedded Player`. `Play With WebRTC` / `Play With HLS` and row middle-click stay
new-tab openers. The row deliberately has **no** play button in its *action* cell: play lives on the
left, and the right cell stays quiet for start/stop.

**The leading cell is the play control in both modes**, which is what makes a near-miss
recoverable: a missed click opens the drawer, the table compacts, and the affordance is still the
leftmost thing in the row. Full mode renders the `Thumb` and the *whole cell* plays (the thumb is
34px tall in a ~49px row, so the gutters around it were the misses); the thumb's own button stops
propagation first, so the two never double-fire.

**Red means live, green means play**, and nothing crosses over. The badge sits at rest as a dimmed
`--ok-deep` circle at 75% opacity and 99% scale, so the thumb reads as playable without a hover; row
hover brings it to full `--ok`, full opacity, over a `black/70` scrim. The row's LIVE tag is a solid
`--live` chip in ProtocolBadge's shape, **right after the name**, in both modes. It left the thumb
because the play badge covered it there; `Thumb` still overlays one only when it has no play badge
(the drawer's). The LIVE tag and every play control gate on `isOnAir` (broadcasting only), not
`isLive`: a preparing stream is stoppable and editable, but has nothing to play yet.

**An on-air thumb never looks offline.** With no image (preview generation off, the server default, or
a failed fetch) an on-air thumb shows a placeholder picture instead of the grey eye-off box:
`--thumb-ph` blue with faint hills and a sun in `--thumb-ph-art`, both theme-aware. Offline keeps the
grey box, so on air vs offline reads at a glance. The tooltip still says why there is no preview. A
preparing stream renders exactly like an offline one, with a `Stream is starting` tooltip.

Hover also **pops** the badge: `animate-play-pop` (`index.css`) runs 99 -> 119 -> 101 -> 114 -> 106
-> 110% over 500ms, an overshoot settle rather than a linear grow. Three constraints hold it
together. The keyframes animate `scale`, **not** `transform`: Tailwind v4's `scale-*` utilities set
the `scale` property, so a transform multiplies against them instead of replacing them and lands at
1.31. The 0% keyframe must equal the rest `scale-99` and the 100% keyframe `group-hover:scale-110`,
or the badge jumps when the animation starts or hands back. Reduced motion **swaps
`--animate-play-pop`** to `none`, because a same-name `@keyframes` override loses (Tailwind hoists the `@theme` copy to the end of the bundle, and the last definition
wins) and `animation: none` loses on specificity; an unlayered `:root` outranks `@layer theme`.

Compact renders `PlayCell`: a full-bleed button flush to the card edge, **painted as the drawer's
Play tile unrolled to fill a cell**, because the drawer is open whenever this cell renders and the
two have to read as one control in two shapes. Neutral `--bg-2` surface, `--ok` glyph, right border
strengthening on row hover; hover goes to `--bg-3`, not `--bg-2`, or the cell dissolves into the
row's own hover. It never shows an image (unreadable at 44px), so `hasPreview` does not reach it.
Offline streams keep the same surface with a muted `video` glyph, so the column width is constant and nothing reflows when a stream goes live.

Every state carries a tooltip (`Play stream` / `Stream is starting` / `Stream offline`) anchored on a
`grid` wrapper, because `Tooltip` measures its own span: wrap the absolutely positioned button
directly and that span is zero-sized, so the bubble lands in the cell's corner. `focusable={false}`,
unlike `Thumb`, since the offline reason is already visible text in the Status cell beside it and a tab stop per row buys
nothing. `PlayCell` is a **sibling** of `Thumb`, not a size of it: a `size="xs"` would need four
`size === 'xs'` branches (image, placeholder, LIVE tag, tooltip), hiding the divergence instead of
expressing it.

`usePlayUrl` (`use-play-url.ts`) resolves the URL, and carries the three things legacy taught us:

- **Play order** is `webrtc,hls,dash`. Playlists are HLS-only.
- **`subFolder` apps** namespace the stream id. The token is still minted against the raw id.
- **Play tokens.** `playTokenControlEnabled` mints a one-time token, `playJwtControlEnabled` a
  JWT, both per playback with a 100s expiry. TOTP can't be minted in a browser, so the modal says
  so instead of showing a black player. A failed mint degrades to a bare URL and lets the player
  report the auth error itself. Caveats: [RISKS.md](../RISKS.md), *Playback tokens ride on the
  player URL*.

VoDs play in the same modal through `useVodPlayUrl` (`features/vods/use-vod-play-url.ts`): the
same gating and fallbacks, with the token minted for the `vodId` and the file path as the player id
(the player detects VoD from its `streams/` prefix).

## Gotchas

- **Every media URL comes from `mediaOrigin()`** (`lib/media-origin.ts`), never `window.location`
  directly. In dev it resolves to `VITE_BACKEND`, because vite proxies `/rest/v2` only and an
  iframe or `<img>` has to actually load.
- **ESC closes the top layer only** (player, confirm or `⋯` menu before the drawer under it), via
  `useEscapeKey`; see RISKS.md.
- **The future cross-app streams table** (BACKLOG.md) should reuse this table + drawer, not fork
  them.
