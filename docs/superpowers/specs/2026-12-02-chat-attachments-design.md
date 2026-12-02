# Chat attachments and voice messages

Date: 2026-12-02. Owner-approved in chat (parts 1 and 2), then "complete the message work in one go".

## Owner decisions

- Everyone who can send a message can send files and voice messages (students and guardians included).
- Per-file caps: image 5 MB (large photos shrunk in the browser first), video 20 MB, audio 8 MB,
  document 10 MB, voice message up to 5 minutes.
- **No storage quota for now.** The old 500 MB per-school quota (`STORAGE_QUOTA_MB`,
  `FILE_QUOTA_EXCEEDED`) is removed too. Storage limits are to be decided before Domain day / launch
  (owner asked to be reminded; see `infra-architecture.md` Domain day checklist).
- Upload first, then send (approach A): no new dependency, reuses the octet-stream route and R2 store.

## Backend

- New table `dm_files` (organization table like the other `dm_*` tables, since a chat can span
  campuses; the campus-scoped `files` table would hide a file from the other person).
  Columns: id, uploaded_by, kind (`image|video|audio|voice|doc`), content_type, size_bytes,
  original_name, storage_key, duration_s (voice), created_at.
- Row rules (migration): tenant RLS; read = the uploader, or anyone who can see a message that
  carries the file (the `dm_messages` participant rule), or super-admin review mode; insert = only
  as yourself; no update or delete.
- `dm_messages.file_id` (optional, unique). A message needs text or a file; the text is the caption.
- What a file is comes from its bytes: images/audio/PDF as before, MP4/MOV/WebM video, Word, Excel,
  PowerPoint (OOXML by `[Content_Types].xml`, legacy OLE), UTF-8 `.txt`/`.csv`. Voice uploads
  (`?voice=1`) accept WebM, Ogg and MP4 audio. Everything else (zip, exe, html, svg) is refused.
- Routes: `POST /messages/upload?name=&voice=1&duration=`; `POST /messages/threads` and
  `POST /messages/threads/:id/messages` take `{ body?, fileId? }` (the file must be mine and unused);
  `GET /messages/files/:id` (participants, uploader); `GET /messages/review/files/:id` (super admin).
- Served with `nosniff`, a sandbox CSP, private caching, byte ranges (video seeking on iPhone);
  documents always download, media display inline.
- Upload rate limit: 30 files per person per minute.
- Messages to a whole role stay text only.

## Web

- Composer: paperclip, text, then mic (empty) or send (typed).
- Paperclip menu: Document, Photos & videos, Camera (touch devices only), Audio.
- Tray above the composer: previews, per-file errors (type, size) before any upload, caption, send;
  each file is its own message (caption on the first), with upload progress.
- Voice: tap mic, timer to 5:00 (auto-stop), cancel or send; clear message if the microphone is blocked.
- Bubbles: image (opens full size), video and voice (native players), document card with download.
- Thread list shows "Photo", "Video", "Voice message (0:42)", "Document: name" when there is no text.
- Super-admin review shows the same attachments.

## Not now

Unsent uploads are not cleaned up; hold-to-record; attachments in messages to a role; per-school
storage limits (before launch).
