# Meeting recording, live subtitles, 72-hour access

Owner request, 2026-12-09. Branch `feat/meeting-recording` off `main` (4e3d8b3).

## What the owner asked for

- A **Record** button in a live meeting, as in Google Meet. Pressing it starts the recording **and** subtitles.
- **Subtitles with the speaker's name**, shown live to everyone while people speak.
- For **72 hours after the meeting ends**, people who may see the meeting can **watch** the recording and **download**:
  1. the plain video,
  2. the subtitle file on its own,
  3. the video with the subtitles burned into the picture.
- After 72 hours, watching and downloading are no longer offered and the recording is **deleted from Cloudflare**. Nobody can get it from Edura again.
- Reason: keep storage cost down.

Decisions taken in conversation:

| Question | Decision |
|---|---|
| Where the recording is made | In the host's browser (no server-side recording) |
| Speech-to-text | The browser's built-in speech recognition (free; Chrome, Edge, Android Chrome) |
| Who records / who watches | Only the host records. The host, the invited students and staff who may see meeting history (`academics:manage`, all scope) watch and download |
| Burned-in subtitles | Built in the downloader's own browser at download time; Edura stores one clean video |

Known and accepted: a file someone downloaded stays on their device after 72 hours. Edura deletes only its own copy.

## Cost

- The free 1,000 GB a month for Cloudflare Realtime covers live traffic only. Recordings are stored in **R2**, where the first 10 GB-month is free, then $0.015 per GB-month, and downloads are always free.
- At about 1 Mbps, a 45-minute class is about 340 MB. Kept for 3 days, it counts as about 0.03 GB-month. So roughly 100 GB of recordings a month stays inside the free tier.
- Upload and playback go **straight between the browser and R2** through short-lived signed links. The video never passes through the AWS host, so AWS's outbound-data allowance isn't used.

## How it works

### 1. Recording (host's browser, `frontend/web/app/(app)/meet/`)

- **Starting.** The Record button is visible to the host only and works only while the meeting is live. Pressing it calls `POST /meetings/:id/recordings` (host only). The server:
  - creates a `meeting_recordings` row,
  - starts an R2 multipart upload,
  - broadcasts `recording: on` to everyone.
- **Banner.** Everyone in the meeting sees a red **● Recording** banner while it runs.
- **What gets recorded:**
  - **Audio:** the host's microphone plus every pulled audio track, mixed with an `AudioContext` into one track.
  - **Video:** a 1280×720 canvas at 15 fps. It shows the shared screen if anyone is sharing, otherwise the whiteboard if it's open, otherwise the camera of the person who spoke last, otherwise a title card with the meeting name. Nothing else is drawn on it.
- **Encoding.** `MediaRecorder` on `canvas.captureStream()` plus the mixed audio, at about 1 Mbps. It uses MP4 when `MediaRecorder.isTypeSupported` allows it, otherwise WebM.
- **Uploading.** The browser keeps the data until it has at least 5 MiB, R2's minimum part size. It then asks `POST /meetings/:id/recordings/:rid/part` for a signed PUT link and uploads the piece straight to R2. Only the last piece may be smaller.
- **Stopping.** Stop, the meeting ending, or the host leaving uploads the last piece and calls `.../complete`. The server finishes the multipart upload and broadcasts `recording: off`.
- **Recording again.** Pressing Record after a stop makes a new recording. One meeting can have several.
- **Crash recovery.** If the host's tab dies, the cleanup job (section 4) finishes any upload that has gone more than 10 minutes without a new piece, using the pieces R2 already has. The part not yet uploaded, at most a few minutes, is lost.

### 2. Live subtitles (every participant's browser)

- **Who produces text.** While a recording is on, each browser that has `SpeechRecognition` / `webkitSpeechRecognition` runs it on its owner's microphone, and only while that microphone is unmuted.
- **Language.** Each person picks English (`en-US`) or Urdu (`ur-PK`). The choice is remembered on that device.
- **Sending.** Each finished sentence is sent to `POST /meetings/:id/captions` (invited and admitted people only, max 500 characters, rate-limited). The server:
  - takes the speaker's name from the signed-in user, never from the browser,
  - broadcasts `caption {name, text}` to everyone in the room,
  - stores one `meeting_captions` row with the time since the recording started.
- **Display.** Everyone sees the last two lines as "**Name:** text" above the controls. A **CC** button hides or shows them on that person's screen only.
- **Unsupported browsers.** Firefox and most iPhone browsers have no usable speech recognition. Their users see a one-line note that their own speech isn't subtitled, and still see everyone else's subtitles.
- **Privacy.** In Chrome, the browser sends speech to Google's speech service. The user guide says so.

### 3. Watching and downloading (`frontend/web/app/(app)/meetings/[id]/page.tsx`)

The meeting's page gets a **Recordings** section, shown to the host, invited students and staff with history access. For each recording it lists the date, the length and the time left (for example "Available for 51 more hours"), with:

- **Watch.** A `<video>` player with the subtitles as a `<track>`.
- **Download video.** The clean MP4 or WebM file.
- **Download subtitles.** An `.srt` file (opens in VLC, phones and YouTube).
- **Download with subtitles.** The downloader's browser decodes the video, draws each subtitle line onto every frame and encodes a new MP4 using WebCodecs, with the library `mediabunny`. A progress bar shows how far it has got; about 2–6 minutes for a 45-minute class on a normal laptop. Where WebCodecs isn't available (older Firefox), this button is hidden and the other two downloads still work.

Server endpoints, each checking access and the 72-hour limit on every call:

- `GET /meetings/:id/recordings`: the list.
- `GET /meetings/:id/recordings/:rid/video?download=1`: returns a signed R2 GET link that is valid for 5 minutes. The browser plays or downloads from R2 directly, and range requests (jumping around in the video) work there. With `download=1`, R2 sends the file as a download with a name like `Maths class 2026-12-09.mp4`.
- `GET /meetings/:id/recordings/:rid/captions.vtt` and `.srt`: built from `meeting_captions`. These are small, so the server sends them itself.

### 4. The 72 hours and deletion

- **When it expires.** `expires_at` = the meeting's `ended_at` + 72 h. While the meeting hasn't ended, it is the recording's stop time + 72 h. The server sets it when the meeting ends and when a recording stops, whichever is later.
- **Access stops at that minute.** At or after `expires_at`, every endpoint above answers `RECORDING_EXPIRED`, and the page shows "This recording was deleted after 72 hours." A signed link handed out earlier lasts at most 5 more minutes.
- **Cleanup job.** It runs when the server starts and then every hour. It:
  1. deletes the R2 object and the `meeting_captions` rows of every expired recording, then marks the recording `deleted`, keeping the row as a small history record;
  2. finishes or aborts stale multipart uploads (section 1).
- **Backstop.** The `edura-recordings` bucket has an R2 lifecycle rule that deletes every object older than 4 days and aborts unfinished uploads after 1 day. This holds even if the server is off for days.

### 5. Data (migration `0054_m46_meeting_recordings.sql`)

`meeting_recordings`:

| Column | Notes |
|---|---|
| `institution_id`, `campus_id`, `id` | tenant columns, as in `meetings` |
| `meeting_id` | foreign key to `meetings` |
| `started_at`, `stopped_at` | when the recording ran |
| `expires_at` | when access ends (section 4) |
| `status` | `recording` \| `ready` \| `deleted` \| `failed` |
| `object_key` | `<institutionId>/<recordingId>` |
| `upload_id` | the R2 multipart upload id |
| `parts` | count of uploaded pieces |
| `mime` | `video/mp4` or `video/webm` |
| `bytes` | file size |
| `last_part_at` | when the last piece arrived (crash recovery) |

`meeting_captions`:

| Column | Notes |
|---|---|
| `institution_id`, `recording_id` | which recording |
| `at_ms` | time since the recording started |
| `user_id`, `name` | the speaker, taken from the signed-in user |
| `text` | the sentence |

Both tables get row-level security like the other meeting tables.

### 6. Infrastructure

- **`infra/cloudflare/main.tf`:**
  - a new bucket `edura-recordings` (location `apac`),
  - the 4-day delete and 1-day abort lifecycle rules,
  - a CORS rule allowing `PUT` and `GET` from Edura's web origin and exposing the `ETag` header.
- **Backend:**
  - `R2Store` gains presigned URLs and the multipart calls (create, sign part, complete, abort, list parts) using the existing `sigv4.ts`.
  - New setting `R2_RECORDINGS_BUCKET` (default `edura-recordings`).
  - With no R2 keys (development), recording is turned off and the button says so.
- **Applying it.** The owner applies the Terraform through the existing `cloudflare.yml` workflow. Nothing is created in the Cloudflare account without the owner.

### 7. Plan and permissions

- Meetings are Enterprise-only, so recording is too.
- No new permission: the host is the meeting's host, and viewers are checked exactly as meeting history is (`assertInvited`, or staff with all scope).
- Starting and stopping are written to the audit log.

### 8. Out of scope

- **Flutter app.** It has no meetings screens yet. Recordings come with the meetings screens there.
- **Server-side recording, cloud transcription, translation.**
- **Recordings longer than about 4 hours.** No limit is set; the backstop rule covers storage.

## Risks to check while building

1. **Jumping around in the video.** Videos recorded by a browser often have no index to jump with. MP4 from Chrome's `MediaRecorder` should support jumping, but WebM may not. If jumping doesn't work, the fix is to rewrite the file's index in the uploader's browser after the last piece (no re-encoding). Check this first, before building the rest.
2. **Speech recognition stops every ~60 s in Chrome.** Restart it on `end` while recording and unmuted.
3. **One mixed audio track while the host is muted.** The pulled tracks still go into the mix, so students are recorded even when the host is silent.

## Tests

Backend, `backend/test/meetings.test.ts`:

- only the host can start, add pieces to and stop a recording;
- someone not invited can't list, watch or download;
- an expired recording answers `RECORDING_EXPIRED`;
- the cleanup job deletes the object and the subtitle rows and marks the recording `deleted`;
- the server takes the subtitle speaker's name from the session, never from the browser;
- the `.srt` and `.vtt` output is correctly formatted.

R2 calls run against the existing local test server used by `storage.test.ts`.

Web, `frontend/web/test/meetings.test.ts`: the Recordings section shows time left, and shows the expired message after expiry.

Manual check in Chrome: record a short meeting with two people, read the live subtitles, watch with subtitles, jump around in the video, and try all three downloads.

## Hand-over duties

- Update the user guide in `docs/user-guide/build.py` (recording, subtitles, 72 hours, downloads, the Google speech note). Rebuild the PDF and run `export-assistant.py`.
- Android: none. The shell was dropped.

## Changes after approval (2026-12-09, while planning)

1. **Cameras in the recording (owner, 2026-12-09).** This replaces "the camera of the person who spoke last" in section 1:
   - **Something is shared** (screen or whiteboard): it fills the frame. The presenter's camera appears in a corner box, when it's on. The presenter is the screen sharer, or the host for the whiteboard.
   - **Nothing is shared:** a grid of up to 9 cameras that are on, each with the person's name.
   - **No camera on:** the title card.
2. **MP4 only.** A headless Chrome test on 2026-12-09 recorded the same canvas both ways:
   - `video/mp4;codecs=avc1,opus` had a known length and could be jumped around in;
   - WebM had no length and could not.

   So recording uses MP4 only, preferring `avc1,mp4a.40.2` and then `avc1,opus`. Where neither is supported (Firefox), Record says "Recording needs Chrome or Edge". Risk 1 is closed: no WebM index repair is needed.
3. **The recordings get their own page.** The meeting history page (`/meetings/[id]`) is staff-only, so recordings live on a new `/meetings/[id]/recordings` page that invited students can also open. The history page and the meetings list link to it.
4. **`expires_at` is a column, set in three places:**
   - when a recording stops: the stop time + 72 h;
   - when the meeting ends: `ended_at` + 72 h, for every recording of the meeting;
   - when the cleanup job finishes a crashed upload: the meeting's `ended_at` or the last piece's time, + 72 h.

   A recording in progress has none and can't be watched yet.
5. **Watch links refresh themselves.** The player asks for a fresh 5-minute link whenever the old one stops working, and resumes at the same second. That way a 45-minute watch keeps working.
6. **Subtitle timing lives on the server.** It is the only place cue times are worked out. `captions?format=json|vtt|srt` all come from one function, and the "with subtitles" download uses the JSON form.
