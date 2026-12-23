# LENS YouTube source sync

## Optional YouTube Data API key

1. Enable **YouTube Data API v3** in your Google Cloud project and [create an API key](https://developers.google.com/youtube/data/guides/authentication). Restrict the key to YouTube Data API v3.
2. Copy [`.env.example`](.env.example) to `.env` in the server folder if it does not exist. Set `YOUTUBE_API_KEY=your_key` in `server/.env`, then restart the server. Both `npm run dev` and `npm start` load that file when started from the server package.

With a working key, source analysis can resolve channel handles and legacy usernames, retrieve channel statistics and the uploads playlist, and look up video and playlist details. **Fetch latest** reads the first uploads or playlist page of up to 50 items. **Import history** requests up to three pages within a 12-second window. **Older week** resumes the saved continuation. Older databases with no continuation use a bounded lookup from the earliest saved publication date.

With the key blank or when the API cannot fulfill a request, LENS falls back to public YouTube pages, video oEmbed, and the channel Atom feed where available. The Atom feed only covers recent uploads. The key is kept in the gitignored server environment and is sent only in a header to the official Data API.

Caption text continues to use the public caption flow. The official [caption download method](https://developers.google.com/youtube/data/reference/rest/v3/captions/download) requires permission to edit the video's captions. A video with unavailable caption text can still be reviewed with a manual transcript.

## Supported sync input

- `/channel/UC...` uses the channel ID directly.
- `/@handle` and `/user/...` accept a canonical ID returned by the Data API. Public handle lookup remains available. Sources that cannot be resolved stay in `needs-review`.
- Confirm a playlist URL to save and refresh its inventory with the API key. Confirm a direct video URL to save it with API metadata or public oEmbed. Multiple sources can link to the same video and share its transcript. Removing a source removes a video only when no other source in the library links to it.

## Discovered video fields

- `videoId`
- `title`
- `url`
- `publishedAt`
- `discoveredAt` (added by the sync service)
- `status`

## Sync state

`data/youtube-sync.sqlite` stores source accounts and discovered video IDs. It is gitignored.

`lastCheckedAt` is updated when a sync begins. `lastSuccessfulSyncAt` advances only after the feed has been read and all discovered entries have been persisted.

Known video IDs are the authoritative deduplication identity. A regular public-feed sync stops at the first known item. Keyed pages can fill gaps around already stored videos, and older-week sync keeps previously loaded weeks available. Source analysis previews metadata without writing. Confirming imports the source and saves the editable display name and profile.

## Transcript processing checkpoint — 24 November 2026

`VideoProcessingService` defines a provider-independent processing contract. The
first connected adapter accepts a user-supplied transcript, validates its size and
timestamps, hashes normalized content, and preserves each supplied segment as a
source statement. It does not summarize text or invent claims. The HTTP processing
endpoint and Sources UI now use this path. No media download, credential, paid
service, external model call, or automatic transcript scraper was added.

Processing is transactional. Starting an owned video records an attempt and changes
its state to `processing`. Completion creates or reuses a `content_versions` row,
sets the video's current version, and changes its state to `processed`. Failures use
a safe stored message and become retryable. Identical content returns `unchanged`
and reuses the existing version; changed text creates a new version. A unique index
prevents simultaneous attempts. Attempts left active for more than 15 minutes are
recovered as interrupted failures when the store reopens.
Processing attempts retain audit metadata and a content-version reference; transcript
statements are stored once in the version rather than duplicated in the audit log.

Manual status changes can only move eligible videos to `needs-review` or `skipped`.
They cannot overwrite `processing` or `processed`. The former UI action that marked
content processed without a result has been removed. The inventory now shows the
persisted current version and source-statement count after refresh.

The current transcript input is manual and has no timestamps in the UI. The API
adapter already accepts reliable segment timestamps when a future permitted caption
provider supplies them. The stored statements are the ingestion layer; semantic
claim extraction, concepts, relationships, novelty classification, and retrieval-first
Ask remain later knowledge-engine milestones.

Verification at this checkpoint: all 33 server tests and all 32 client tests pass. Coverage includes
success, failure and retry, ownership, review gating, duplicate prevention,
unchanged and changed versions, stale-attempt recovery, validation, persistence,
transaction rollback, and the client transcript request. Source-service tests use
local HTML fixtures rather than live YouTube access. Angular's application test
bundle and production build both complete successfully. The component-style warning
threshold is 12 kB, with the existing 16 kB error limit retained; the Sources page
remains below the configured warning threshold.

## Source deletion checkpoint — 24 November 2026

`DELETE /api/sources/:sourceKey` permanently removes a source account and all of
the data currently owned by that source: discovered videos, processing attempts,
and content versions. The operation uses one immediate SQLite transaction, returns
`404` when the source does not exist, and rolls back every deletion if any step
fails. Records owned by other sources are not changed.

The Sources page exposes this action only after a source is selected. A confirmation
modal names the source, lists the associated data that will be removed, and provides
Cancel and Remove source actions. Cancel and modal close leave all data unchanged.
After a successful confirmation, the client removes the source from the library and
clears its selected videos and processing state. A failed request keeps the source
and confirmation open with an error so the user can retry.

Verification now includes all 33 server tests and all 32 client tests. The deletion
coverage checks associated-data removal, rollback-safe transactional structure,
cross-source isolation, the DELETE request, confirmation cancellation, successful UI
cleanup, and failure preservation.

## Fetch latest checkpoint — 24 November 2026

`POST /api/sources/:sourceKey/sync` refreshes a previously saved YouTube channel
using its stored canonical channel identity. The server reads the public newest-first
Atom feed and uses the YouTube video ID as the authoritative identity. It persists
new entries until it reaches the first known ID, then stops. Repeating the refresh
therefore creates no duplicate video rows and does not overwrite existing ownership.

The selected-source header now includes Fetch latest beside Remove source. While a
refresh is active, overlapping refresh/removal actions are blocked. On success, the
client reloads the inventory from the server, updates the source item count, and
reports either how many items were added or that the available content was already
current. A failed refresh preserves the existing inventory and displays a retryable
error.

Verification now includes all 34 server tests and all 35 client tests. New coverage
proves that a newer video is added before a known feed entry, repeated refreshes add
nothing, the client uses the saved-source sync endpoint, inventory counts refresh,
and failures preserve existing content.

## Ask conversation checkpoint — 24 November 2026

Ask sessions are now stored locally in `data/lens-conversations.sqlite`. The first
submitted question creates a UUID conversation and derives its display title from
that question. Follow-up questions append ordered turns to the same conversation and
advance its updated timestamp. The conversation API lists the 30 most recently
updated sessions and restores a selected session with its complete turn history.
SQLite foreign keys keep every turn owned by one conversation, and the store remains
available after a server restart.

The Angular sidebar loads the persisted Recent list. Selecting an item restores its
context, while New chat clears the active context so the next question creates a
separate session. Answers are still generated by the existing client mock and stored
only so the conversation can be replayed. Server-side knowledge retrieval, grounded
synthesis, conversation rename/delete/search, and configurable retention remain
future work.

Verification now includes all 36 server tests and all 41 client tests, plus the
Angular production build. Conversation coverage checks first-turn creation,
follow-up append, recent-list deduplication, persistence across reopen, unknown-session
rejection, API integration, session restoration, and the New chat state boundary.

Recent conversations can now be permanently deleted through
`DELETE /api/conversations/:conversationId`. SQLite foreign-key cascade ownership
removes every saved turn for that conversation and leaves other conversations
unchanged. The client asks for confirmation before calling this endpoint. Deleting
the open conversation also resets Ask to a clean new session. New chat now invalidates
pending conversation loads and saves, so a late response cannot reactivate the
previous context. Verification includes all 36 server tests and all 42 client tests.

## Saved transcript display checkpoint — 24 November 2026

The per-source video inventory now reads each video's current `content_versions`
result and returns the stored verbatim source statements, their context, and optional
start/end timestamps alongside the existing version and statement count. Result JSON
is parsed defensively so an invalid legacy payload produces an empty statement list
instead of failing the source inventory. Prior content versions remain stored but are
not yet exposed for browsing.

Selecting a source in the Angular client displays these statements below the owning
processed video. Long transcripts use a contained scroll area, timestamps are shown
as readable ranges when present, and a newly submitted transcript appears immediately
after processing. Verification includes all 36 server tests and all 42 client tests,
plus the Angular production build.

## Transcript management checkpoint — 24 November 2026

Saved transcripts now sit behind a closed View transcript / summary accordion in the
source inventory. The adjacent Modify action opens the existing transcript editor
with the current text preloaded. Delete opens a separate confirmation dialog and calls
`DELETE /api/sources/:sourceKey/videos/:videoId/transcript` only after confirmation.

The deletion transaction removes every content version and processing attempt for the
owned video, clears its current-version reference, and returns the retained video to
`needs-review`. The source and video remain available for a replacement transcript.
Verification includes all 36 server tests and all 44 client tests, plus an Angular
production build within the configured component-style budget.

## Enable local AI synthesis in Ask

Ask returns cited source excerpts by default. To enable optional synthesis on
this computer, use a local Ollama installation.

1. Install and start Ollama. Turn off its cloud features using
   `OLLAMA_NO_CLOUD=1` when starting the Ollama server or set
   `disable_ollama_cloud` to `true` in Ollama's existing `server.json` and restart
   Ollama. [Ollama local-only setup](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features)
2. Download a local model once, for example with `ollama pull qwen3:4b`.
   [Qwen3 model sizes](https://ollama.com/library/qwen3)
3. In LENS, open **Ask → Local model** and use **Check connection**. Choose an
   installed text model, including one you created or imported into Ollama, then
   select **Save selection**. Choose **Source excerpts only** to turn synthesis off.

The choice is saved in the conversation database. You can optionally set an initial
`LENS_ASK_MODEL` in the ignored `server/.env` before a choice is saved. Backups
include the preference. Install the chosen model in Ollama on each LENS host.

LENS connects to `127.0.0.1:11434` and checks Ollama's cloud status and model
metadata before each generation request. If those checks fail, if Ollama is
unavailable, or if a generated citation contains an inaccurate quote, Ask keeps
the cited source excerpts. Successful answers show **Local AI synthesis** and
its citations separately from the transcript text. Select **Stop** to cancel a
pending answer and keep the question in the composer.

## Back up LENS to Google Drive

LENS runs on your computer. Google Drive for desktop can sync its encrypted
database snapshots to your Google account. To use the data on another computer,
install LENS from the repository and restore a snapshot there. Each installation
keeps its own working copy after recovery.

### Connect Drive

1. Install Google Drive for desktop, sign in, and create a private `LENS Backups`
   folder inside My Drive. Copy the full folder path from Finder or File Explorer.
   [Google Drive for desktop setup](https://support.google.com/drive/answer/10838124?hl=en).
2. Set these two values in `server/.env`. Create the file from `server/.env.example`
   if needed. If there is no backup key yet, generate one with
   `openssl rand -hex 32`. Save a separate copy of that key in a password manager
   so you can recover the files if you lose this computer.

   ```dotenv
   LENS_BACKUP_DIRECTORY="/full/path/to/My Drive/LENS Backups"
   LENS_BACKUP_KEY=
   ```

3. From the `server` directory, build and run the first backup.

   ```sh
   npm run build
   npm run backup
   ```

4. Restart LENS to enable automatic checks. The server checks on startup and
   hourly while running, and creates a backup if the current UTC day has none
   in the configured folder. Look for the dated folder and its files under My
   Drive in your browser to confirm Google has received the copy. To turn off
   future backups, clear `LENS_BACKUP_DIRECTORY` and restart LENS.

Keep the Drive folder and key private. Git ignores the actual `server/.env` and
tracks the example with blank values. The backups contain the initialized SQLite
stores for Sources and Review, Ask, Quiz, Tracker, Life, and the local login.
Older copies retain the records they contained when created. Manage those
copies in Drive when you want to remove older recovery points.

### Recover on another computer

Download the entire dated backup folder or make it available locally through
Drive for desktop. Use the original `LENS_BACKUP_KEY` in the destination
installation's `server/.env`. From that installation's `server` directory:

```sh
npm run build
npm run backup:restore -- "/full/path/to/lens-backup-folder" data
```

If `server/data` already exists, restore to a new folder such as
`data-recovered`. Stop the server before switching folders. Move the existing
`data` folder aside, rename the restored folder to `data`, and start LENS.
Keep the previous folder until you have verified the restored library. Restore
checks the key and each database before placing the files in the new directory.

## Protect LENS with a password

Open [LENS](http://localhost:4200/login). The first-time username and password are
both `admin`. Sign in and follow the Change password screen to choose a private
password before entering the workspace. If you configured a password in the
previous version, use that password with the username `admin`.

Select **Change password** in the header anytime. Enter your current password,
choose a new password of 5–15 characters, and enter it again to confirm.
To add a reminder, fill in both **Hint question** and **Hint**. The question appears
on the login screen. Anyone who opens that screen can select the question to
reveal the hint. Save the form to apply the change immediately.

LENS saves the password hash and hint in `server/data/lens-auth.sqlite`, which Git
ignores. Password changes invalidate earlier sessions and apply to future sign-ins.
The hint is a reminder. Password recovery through the browser is future work.

The Angular app forwards `/api` through the configured local origin. If you use a
different local browser address or port, set its exact origin in `LENS_APP_ORIGIN`
and restart the server. Select **Sign out** before sharing the browser. Sessions
expire after eight hours or a server restart. Access to the files themselves follows
the operating-system permissions.
