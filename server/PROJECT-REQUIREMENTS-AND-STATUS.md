# LENS Server Requirements and Implementation Status

Last reconciled: 23 December 2026

This document reconciles the LENS product specification, technical architecture, development checkpoint, and implementation trackers with the server code that exists today. The shared Word documents describe product intent and earlier plans; the checked-in code is the authority for current behavior.

Client status is documented separately in [`../client/PROJECT-REQUIREMENTS-AND-STATUS.md`](../client/PROJECT-REQUIREMENTS-AND-STATUS.md).

## Maintenance rule

Every user-requested server, API, data-model, ingestion, processing, retrieval, security, or operational change must update this file in the same change. Update the affected requirement status, implemented behavior, limitations, roadmap, verification evidence, and `Last reconciled` date, then add a concise entry to **Change history**. Cross-cutting changes must also update the client status document. The repository-wide rule is defined in [`../AGENTS.md`](../AGENTS.md).

## Status legend

| Status | Meaning |
| --- | --- |
| **Implemented** | Present in the current server and covered by the normal verification suite. |
| **Partial** | A useful foundation exists, but the full product requirement is not complete. |
| **Not implemented** | Required by the product documents but no working server capability exists yet. |

## Product and architecture requirements

### Product boundaries

| Requirement from the shared documents | Status | Current server behavior | Remaining work |
| --- | --- | --- | --- |
| Local-first personal knowledge and perspective engine | **Partial** | Source inventory and processing results are stored in a local SQLite database. | Build the knowledge, retrieval, review, user-state, and export layers. |
| Knowledge-first storage instead of a media archive | **Implemented** | The server stores URLs, metadata, transcript-derived source statements, hashes, and processing records. It does not download or retain original video/audio. | Add richer provenance and normalized knowledge entities without changing this boundary. |
| Preserve source wording, context, uncertainty, and provenance | **Partial** | User-supplied segments and available public YouTube captions are stored verbatim as source statements with language, provider context, and optional timestamps. Automatic captions remain review drafts until approved. | Store structured provenance per statement, preserve ambiguity explicitly, and separate later LENS synthesis from source material. |
| Keep source statements, LENS interpretation, and user judgment separate | **Partial** | The processing adapter produces only source statements and does not fabricate summaries. | Add separate stores and APIs for interpretations, verification, user classifications, notes, and conclusions. |
| Avoid inventing creator credentials or identity claims | **Implemented** | Creator identity is returned as a conservative `needs-review` draft based on public source metadata. | Add reviewed creator records and evidence-backed identity fields. |
| Local ownership, export, and deletion | **Partial** | Data is local by default. Sources and saved transcripts support scoped deletion. The server can back up the SQLite stores, including the local owner credentials, and restore them to a new local data directory. | Add Markdown/JSON export, full-account deletion, and backup-retention controls. |

### Source ingestion and inventory

| Requirement from the shared documents | Status | Current server behavior | Remaining work |
| --- | --- | --- | --- |
| Accept YouTube channel, playlist, and video URLs | **Implemented** | Analysis previews channels, playlists and videos without saving. Confirming saves a channel, a keyed playlist, or a standalone video. Public video oEmbed supports standalone imports when the key is unavailable. Watch, short, Shorts, live and embed links resolve to the same video ID. | Add additional source platforms. |
| Analyze source metadata before saving | **Partial** | An optional Data API key adds channel statistics, uploads playlist IDs, and public video and playlist details. Public YouTube metadata and video oEmbed remain fallbacks. Invalid and unsupported inputs are rejected. | Improve metadata refresh, rate handling, and evidence attribution. |
| Support channel handles, IDs, custom URLs, and usernames | **Partial** | The Data API resolves handles and legacy usernames when a key is configured. Canonical IDs and public handle resolution remain available without a key. | Improve custom URL resolution and add explicit user correction. |
| Backfill full channel, selected playlists, recent content, or specific videos | **Partial** | Recent import loads one page. Import history loads up to three pages and persists a continuation for later requests through Older week. A user can select a specific playlist or video by supplying its URL. Channel recent imports fall back to the Atom feed. | Add background full-history import and multi-select from a channel's playlists or uploads. |
| Stable external identity and duplicate prevention | **Implemented** | YouTube video ID is the stable content key across channel, playlist and video sources. Overlapping sources link to a single video and reuse its review state, transcript and processing history. | Add automatic refresh of changed metadata. |
| Source library and per-source content inventory | **Implemented** | SQLite stores source accounts, editable profiles, history continuation, canonical video records and source links. Inventory returns counts, processing information, the latest completed quiz percentage for the selected source and current version, and the current draft or processed transcript for each linked video. | Add filtering, source health data and version-history browsing. |
| Delete a source and all associated data | **Implemented** | Source deletion removes its profile, links, and quiz attempts along with any exclusive videos and transcript history. Shared videos, versions, and attempts from remaining sources stay available. The operation is transactional. | Extend the transaction when future source-owned knowledge tables are introduced. |
| Delete a saved transcript and its associated processing data | **Implemented** | `DELETE /api/sources/:sourceKey/videos/:videoId/transcript` removes processing attempts, content versions, caption drafts, and quiz attempts tied to those versions in a transaction. The video returns to `needs-review` unless it was skipped. | Extend transcript deletion when normalized statement, claim, provenance, or embedding tables are added. |
| Lightweight recurring monitoring | **Partial** | A saved YouTube channel can be refreshed manually through its source key. Each refresh stores last-check and last-success timestamps and returns only newly discovered videos. | Add a scheduler, configurable cadence, background execution, notifications, and failure recovery. |

### Processing lifecycle and versioning

| Requirement from the shared documents | Status | Current server behavior | Remaining work |
| --- | --- | --- | --- |
| Track discovered, queued, processing, processed, skipped, needs-review, and failed states | **Partial** | The persisted lifecycle supports `discovered`, `processing`, `processed`, `skipped`, `needs-review`, and `failed`. A manual skip keeps the video's transcripts and versions and survives refreshes. A skipped item can return to review. | Add a real queued state and background worker. |
| Prevent concurrent processing of the same item | **Implemented** | Processing begins inside a SQLite immediate transaction and rejects an active attempt or invalid source state. | Move the same guarantee into a future job queue. |
| Record processing attempts and safe errors | **Implemented** | Each attempt stores start/end time, status, content-version link, and a sanitized error. Provider details and transcript content are not leaked in stored errors. | Add operational inspection APIs and structured failure categories. |
| Recover from interrupted work | **Implemented** | Stale `processing` attempts are recovered after the configured 15-minute threshold. | Make timeout configurable and add worker heartbeat/lease semantics. |
| Retry failed or reviewed content | **Implemented** | Failed, processed, or needs-review content can enter processing. A manual skip cannot interrupt an active attempt. Start processing a skipped video by first moving it back to review. | Add explicit retry policies, limits, and operator history. |
| Detect unchanged content and version changed content | **Implemented** | Version matching includes exact source text and its timestamps, so edits to spacing or line breaks are saved as changes. An exact resubmission reuses its stored version, including legacy versions with matching statements. | Add version comparison and rollback APIs, and version metadata for future providers. |
| Keep a content-version history | **Implemented** | `content_versions` records provider, processor version, hash, serialized result, creation time, and status. | Expose history through supported APIs and migrate serialized results into normalized knowledge tables. |

### Transcript, segmentation, and knowledge extraction

| Requirement from the shared documents | Status | Current server behavior | Remaining work |
| --- | --- | --- | --- |
| Acquire transcripts where permitted | **Partial** | Move to review and Retry captions try `youtube-transcript-plus` first, then the public watch-page provider. Retries keep the video in review, share in-flight requests for the same video, and respect existing or explicitly removed drafts. | Add configurable provider controls, detailed caption availability messages, and providers beyond public YouTube captions. |
| Provide transcript text for video summaries | **Implemented** | Source inventory returns the current caption draft or processed transcript with available time ranges. The client selects its summary excerpts from those statements. | Improve timestamp availability and caption quality through the transcript workflow. |
| Segment long-form content with timestamps | **Partial** | The API accepts one pasted block or up to 2,000 timed segments within 200,000 total text characters and validates timestamp order. | Add optional topic segmentation, segment editing, overlap/context handling, and reliable timestamps. |
| Extract claims while preserving the original statement | **Partial** | Each submitted transcript segment becomes one verbatim source statement. Validation rejects whitespace-only text and preserves whitespace in valid text. | Add normalized claim extraction, claim boundaries, evidence type, confidence, and human review. |
| Preserve ambiguous claims and possible interpretations | **Not implemented** | No interpretation layer exists yet. | Add ambiguity flags and separately stored possible interpretations without overwriting the original. |
| Classify claim/evidence type and perspective | **Not implemented** | No semantic classifier or model call is present. | Add conservative, reviewable classifiers for claim type, evidence type, creator perspective, and context. |
| Identify concepts and relationships | **Not implemented** | No concept or relationship graph is stored. | Add Concept, SharedTheme, and Relationship entities with provenance. |
| Compare with existing knowledge | **Not implemented** | Processing does not retrieve prior knowledge. | Add retrieval and comparison before classification. |
| Classify repeat, reinforcement, refinement, new perspective, contradiction, and new concept | **Not implemented** | No novelty classification exists. | Implement evidence-backed novelty classification and confidence/review rules. |
| Track recurring creator positions and their evolution | **Not implemented** | Content versions exist, but creator-position history does not. | Add creator claim timelines, change detection, and versioned summaries. |

### Retrieval, review, and personal knowledge

| Requirement from the shared documents | Status | Current server behavior | Remaining work |
| --- | --- | --- | --- |
| Persist, resume, and delete Ask conversations | **Implemented** | The local conversation store creates a session from the first question, appends later question/answer turns to that session, updates its recent timestamp, lists the 30 most recently updated sessions, restores the full ordered context after a restart, and permanently deletes a selected session with all turns through SQLite cascade ownership. | Add rename, search, pagination, and retention controls when required. |
| Check and configure the local Ask model | **Implemented** | Authenticated endpoints report Ollama connection failures and timeouts separately, list installed local models, verify text capability for the selected model, and store the owner’s choice for subsequent Ask turns. | Ollama handles model installation and local-only configuration. |
| Retrieval-first Ask service | **Partial** | Local SQLite FTS5 returns approved evidence across all sources or selected Life categories. Optional local Ollama synthesizes direct matches with verified quote references. Ask falls back to excerpts when synthesis is unavailable or evidence is insufficient and records a timeout reason when the model exceeds a deadline. | Evaluate semantic retrieval, generation quality with real models, streaming, and follow-up context. |
| Share Life dimensions and source categories | **Implemented** | Both APIs use the same stable dimension IDs and Life priority order. Sources may belong to several dimensions. Renaming retains memberships. Deleting a dimension removes its goals and assignments while retaining the sources and their transcripts. | Add category suggestions from approved transcripts if needed. |
| Compare across selected saved sources | **Implemented** | The server ranks relevant extracts from current approved transcripts, returns answer highlights and up to three passages per source, and preserves video, version, timestamps, and memberships for shared videos. | Add semantic matching, comparison of agreement or disagreement, and optional saved history. |
| Suggest Ask questions from saved sources | **Implemented** | The server derives up to four distinct questions from saved source names and up to 16 recent eligible titles per source. It balances title-based suggestions across sources, recognizes common topics, and excludes skipped videos. | Incorporate reviewed transcripts and richer topic ranking when available. |
| Ask modes: quick, deep, compare, source-only, evidence, timeline, conflicts, decision support | **Not implemented** | Conversation turns retain the selected `all`, `related`, or `deep` presentation mode, but no mode changes server-side retrieval or synthesis. | Add explicit query modes and mode-specific response contracts. |
| Explain “Why am I seeing this?” | **Not implemented** | No retrieval trace is available. | Return source, match reason, ranking signal, and provenance with each answer item. |
| Video review queue | **Implemented** | A queue query returns only `needs-review` and `skipped` videos, one record per canonical video with its saved source memberships. The client loads transcript detail on demand and uses existing process and status routes to approve, skip, or restore. | Add review reasons, priority, and decision history when required. |
| Review queue for all knowledge workflows | **Partial** | The persisted video workflow powers transcript review. The normalized ReviewItem entity is future work. | Add review items for creator identity, conflicts, missing evidence, and uncertain claims. |
| User knowledge states | **Not implemented** | No UserKnowledge entity exists. | Add the specified states: already know, know/do, know/not consistently apply, new, irrelevant, disagree, explore, and remember. |
| Generate source-grounded quizzes by topic | **Implemented** | The server builds questions from the selected approved transcript. Takeaway choices are complete statements prioritized by similar form and length, while definition choices are standalone descriptions. Correct choices, alternatives, and citations come from the same transcript. | Add semantic plausibility checks and approved multi-video topics. |
| Persist quiz results for topic analytics | **Implemented** | The server scores the submitted choices against the original quiz snapshot and stores the result with source, video, topic title, transcript version, completion time, and selected choices. Retries return the saved result. Retakes store separate records. | Add analysis of recurring misses across attempts. |
| Personal notes, goals, actions, and conclusions | **Partial** | Life goals are saved in the local Life database and scoped to a dimension. | Add personal notes, actions, conclusions, history, and provenance. |
| External research as a separate source class | **Not implemented** | Only YouTube source analysis exists. | Add web/document research with a distinct store and clear labeling. |
| List and analyze completed quiz topics by source and video | **Implemented** | The existing `/api/life/topics` routes supply the Quiz analyses view with completed topics, attempt history, transcript versions, and missed questions from the latest saved quiz snapshot. | Add search and filtering for large result histories. |
| Persist customizable Life Balance dimensions | **Implemented** | The local Life database installs 15 starter dimensions once, provides descriptions for the original starter entries, and stores optional edits to descriptions by immutable dimension ID. Deleted IDs are never assigned to new dimensions. Repeated creation requests with the same request UUID return the same dimension. Check-in history uses those IDs. | Associate other types of Life observations with dimension IDs. |
| Persist Life dimension priority order | **Implemented** | The local Life database stores display positions. A migration preserves the prior sequence and IDs. Reorder saves every current ID in one transaction, and newly created dimensions append to the saved order. | Keep future dimension observations linked to stable IDs independently of display order. |
| Store and order goals within their Life dimension | **Implemented** | Goal CRUD uses a stable goal ID and its parent dimension ID. Custom goal types, frequencies, descriptions, and priority order persist in SQLite. The dimension foreign key removes its goals when that dimension is deleted. | Add completion history and scheduling. |
| Life-event and reflective analytics data | **Partial** | Life stores editable dimensions, goals, and saved check-ins. | Build Life events and additional user-controlled observations with provenance. |
| Persist recurring Life reflection check-ins | **Implemented** | SQLite saves the eight answer fields, selected source keys, and self-ratings by stable dimension ID, with the dimension names and order at the time of the check-in. Request UUIDs deduplicate retries. | Add check-in correction and deletion. |
| Generate goal and source-informed Life recommendations | **Partial** | The server ranks positive satisfaction gaps, suggests steps using saved goals, and matches reflection and dimension terms to approved transcript excerpts from the selected sources. Excerpts include the version and timestamp when available. | Improve semantic relevance and match practical constraints explicitly. |
| Record app sessions and report content activity | **Implemented** | Tracker counts successful sign-ins that start a new authenticated session, discovered library videos, videos with a retained approved transcript, and completed quizzes. It reports 30 UTC days of activity and the current library status. Earlier browser-tab visits are retained separately. | Add session duration and richer account activity views if needed. |

### Safety, operations, and cost controls

| Requirement from the shared documents | Status | Current server behavior | Remaining work |
| --- | --- | --- | --- |
| Validate untrusted input | **Implemented** | Request and transcript data are validated, including automatically fetched drafts. Caption requests require an official YouTube HTTPS caption URL and block redirects. Transcript segment count, segment size, total size, and timestamp ordering are bounded. | Apply the same approach to all future endpoints. |
| Protect ownership during updates | **Implemented** | Video operations require both source key and video ID, and transactional completion verifies the active processing state. | Add user-level authorization if the app becomes multi-user or remotely accessible. |
| Secure secrets | **Partial** | The Git-ignored server environment holds provider and backup keys. The owner database stores a salted scrypt password hash and a user-provided public display hint. An existing environment password can be imported once. | Add managed secret storage and rotation for hosted deployments. |
| Password protection for the local owner | **Implemented** | The loopback-only server seeds the `admin` owner and limits the starter password to the change-password flow. Changing the password verifies the current one, accepts a new password of 5–15 characters, saves the question and hint, and revokes earlier sessions. Failed attempts are throttled, and a browser session expires after eight hours. | Add recovery and optional inactivity locking. |
| Authentication and remote-access security | **Partial** | The single-owner password gate protects local API access, and the API accepts state changes from the configured app origin. | Design separately for hosted TLS, multiple accounts, per-user data ownership, and remote recovery. |
| Cost-aware processing | **Partial** | No paid model or media processing is invoked; unchanged transcript input is deduplicated. | Add budgets, usage accounting, caching, and explicit consent before paid processing. |
| Backup and recovery through Google Drive | **Implemented** | An opt-in server setting writes encrypted, dated SQLite snapshots to a Google Drive for desktop folder. Manual backup and restore commands are available. The server checks hourly while running and makes one automatic backup per UTC day. | Add backup status in Settings, retention controls, and optional hosted backup support. |

## Implemented server surface

### Local development

- Run `npm run dev` from `server` when developing alongside the Angular client. The server reloads after imported files change, so the client can reach new API routes as soon as they are added.
- For compiled runs, use `npm run build` and restart `npm start` after server changes. An already-running compiled server keeps the original route table. A restart clears active sign-ins and retains the saved SQLite data.

### Local sign-in

- The first sign-in uses `admin` / `admin` and requires a private password before the workspace opens. An existing environment password is preserved on import. Subsequent password changes and hint edits happen in the app. [Login and password instructions](IMPLEMENTATION-NOTES.md#protect-lens-with-a-password).
- The Angular development server forwards `/api` from the app origin to the loopback server. The private API requires the session cookie and uses `Cache-Control: no-store`. The session cookie is HTTP-only, Secure, and SameSite Strict. [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

### Data backup and recovery

- `LENS_BACKUP_DIRECTORY` is the full path to an existing folder in My Drive. Google Drive for desktop handles Google sign-in and uploads the encrypted snapshot when sync completes. `LENS_BACKUP_KEY` is a random 32-byte key stored as 64 hex characters. Both values belong in the ignored `server/.env`.
- A dated backup contains snapshots of the initialized SQLite files for sources, transcripts, versions, review, quizzes, Tracker, Ask, Life, and the owner login. SQLite snapshots include committed changes in the write-ahead log. The original app and data continue to run locally.
- Run `npm run backup` from `server` after a build to save immediately. Restore with `npm run backup:restore -- "<dated backup folder>" "<new data directory>"`. The server authenticates each file and checks SQLite integrity before restoring. [Setup and recovery instructions](IMPLEMENTATION-NOTES.md#back-up-lens-to-google-drive).

### HTTP API

| Method and route | Current purpose |
| --- | --- |
| `GET /api/health` | Basic service health response. |
| `POST /api/compare` | Accepts a question and selected source keys. Searches retained current approved transcripts for those sources and returns attributed highlights and context per source. An empty selection is invalid. A stale source key returns `409`. |
| `GET /api/source-categories`, `POST /api/source-categories`, and `PATCH` or `DELETE /api/source-categories/:id` | Lists Life dimensions with their source memberships and supports creating, renaming, and deleting the same dimensions from Sources. |
| `PUT /api/source-categories/memberships` | Replaces one source’s dimension memberships in one transaction. Deleting a source or a dimension removes its memberships. |
| `GET /api/auth/session` | Returns session expiry, whether the starter password still needs to change, and the saved hint question and reminder. |
| `POST /api/auth/login` and `POST /api/auth/logout` | Verifies the username and password and issues an eight-hour session, or revokes the current session and clears its cookie. Starter sessions can change the password and sign out. |
| `PUT /api/auth/password` | Requires a session and the current password. Validates the new password length of 5–15 characters, confirmation, and the optional hint pair. Saves the new credentials, revokes prior sessions, and issues a replacement session. Existing passwords remain valid for verification. |
| `GET /api/sources` | Lists saved source accounts with content counts and sync state. |
| `DELETE /api/sources/:sourceKey` | Permanently deletes a source, its quiz attempts, and its exclusive videos, processing attempts, and content versions in one transaction. |
| `POST /api/sources/analyze` | Previews the type and available metadata for a YouTube URL without modifying the library. |
| `POST /api/sources/youtube/sync` | Imports a channel, playlist or video after confirmation. Accepts a profile and a recent or history import mode. |
| `GET /api/sources/:sourceKey` and `PATCH /api/sources/:sourceKey` | Reads and updates the saved source profile and display name without importing videos again. |
| `POST /api/sources/:sourceKey/sync` | Refreshes a saved source. A body with `older: true` resumes the uploads or playlist continuation, or finds a starting point by date for older channel records. |
| `GET /api/sources/:sourceKey/videos` | Lists a source's discovered videos, current version, processed time, source-statement count, and verbatim transcript statements with context and optional timestamps. `latestQuizPercentage` is the latest completed score rounded to the nearest whole percentage for that source and version, or `null` when absent. |
| `GET /api/sources/review-queue` | Lists saved source names and lightweight metadata for videos in `needs-review` or `skipped`. Shared videos are returned once with all saved source keys. |
| `GET /api/sources/ask-suggestions` | Returns up to four questions with source labels, generated from local source names and recent non-skipped video titles. The endpoint requires no YouTube or model request. |
| `GET /api/sources/:sourceKey/videos/:videoId` | Reads one video's current transcript, timestamps, processing metadata, and available current-version quiz percentage after checking saved source membership. |
| `GET /api/sources/:sourceKey/quiz-topics` | Lists video IDs and titles with approved transcript versions linked to the selected source. |
| `GET /api/sources/:sourceKey/videos/:videoId/quiz` | Previews two to five questions, options, answers, and evidence from the linked video’s approved transcript. |
| `POST /api/sources/:sourceKey/videos/:videoId/quiz-attempts` | Starts a versioned attempt and returns its ID, prompts, and options. A short or repetitive transcript can return `422`. |
| `PUT /api/sources/:sourceKey/videos/:videoId/quiz-attempts/:attemptId` | Accepts one option index per question, scores and saves the attempt, and returns the score and evidence. Repeat submissions return the original saved result. |
| `GET /api/life/topics` | Lists one card per source and video with a completed quiz, ordered by latest completion. Returns the latest score, transcript version, source label, video metadata, and completed-attempt count. |
| `GET /api/life/topics/:sourceKey/:videoId` | Returns one topic’s completed attempt history with version and score, plus missed questions and source evidence from the latest attempt. Returns `404` when the selected source and video have no completed results. |
| `GET /api/life/dimensions` | Lists the saved Life Balance dimensions in priority order. A new Life database installs the 15 defaults once. |
| `POST /api/life/dimensions` | Appends a dimension with a non-empty name and a six-digit hex slice color. A client request UUID deduplicates retries. |
| `PUT /api/life/dimensions/order` | Accepts the complete list of current dimension IDs in priority order and saves their positions atomically. A list that omits an ID, repeats an ID, or includes an unknown ID returns `409` with the current dimensions. |
| `PUT /api/life/dimensions/:dimensionId` | Updates the saved name and color and accepts an optional description of up to 2,000 characters. Omitting it keeps the saved text. An empty string clears it. Returns `404` if the dimension was removed. |
| `DELETE /api/life/dimensions/:dimensionId` | Removes a dimension and its goals. Repeating a successful deletion returns `204`. |
| `GET /api/life/dimensions/:dimensionId/goals` | Lists goals for the selected dimension in saved priority order. |
| `POST /api/life/dimensions/:dimensionId/goals` | Appends a goal with a custom title, type, frequency, and optional description text. Request UUIDs deduplicate retries within the dimension. |
| `PUT /api/life/dimensions/:dimensionId/goals/:goalId` and `DELETE /api/life/dimensions/:dimensionId/goals/:goalId` | Update or delete a goal using both IDs. An unknown goal or a goal from another dimension returns `404`. |
| `PUT /api/life/dimensions/:dimensionId/goals/order` | Saves a complete ordered goal ID list in one transaction. A stale or invalid membership returns `409` with the dimension’s current goals. |
| `GET /api/life/check-ins` and `POST /api/life/check-ins` | Lists check-ins newest first or saves a validated check-in with at least one answered prompt and one pair of 0–10 ratings. Unknown or deleted rated dimensions return `409` with the current dimensions. |
| `GET /api/life/check-ins/:checkInId/activities` | Returns actions for up to three positive gaps and qualifying evidence from current approved transcripts in the check-in’s selected saved sources. An unknown check-in returns `404`. |
| `GET /api/tracker` | Returns all-time totals including authenticated sessions, 30 UTC day buckets, current library status, and a separate count of earlier browser visits. Shared videos count once. Review activity is dated to the first retained approval. |
| `DELETE /api/sources/:sourceKey/videos/:videoId/transcript` | Removes all saved transcript versions, processing attempts, and quiz attempts tied to those versions. A skipped video keeps its status. Other videos return to `needs-review`. |
| `PATCH /api/sources/:sourceKey/videos/:videoId/status` | Supports skipping without deleting saved data. Setting `needs-review` again retries eligible captions while preserving the review state. Existing or explicitly removed drafts are respected. |
| `POST /api/sources/:sourceKey/videos/:videoId/process` | Validates a supplied transcript, runs the processing adapter, and creates or reuses a content version. A successful response includes the available quiz percentage for the resulting current version and selected source. |
| `GET /api/conversations` | Lists up to 30 Ask sessions in most-recently-updated order with titles and turn counts. |
| `GET /api/conversations/model` | Reports the saved or initial model, Ollama connection, selected-model readiness, and installed local model names. Unreachable Ollama reports `offline`. A timed-out readiness check reports `not-responding`. |
| `PUT /api/conversations/model` | Saves an installed text-capable model by name or accepts `{"model":null}` for excerpts only. Rejects unavailable choices with `409`. |
| `GET /api/conversations/:conversationId` | Restores one Ask session with all question/answer turns in chronological order. |
| `POST /api/knowledge/search` | Searches approved transcript passages locally and returns excerpts, citation details, and evidence coverage without saving a conversation turn. Accepts an optional list of category IDs. |
| `POST /api/conversations/turns` | Creates or appends a turn with approved source excerpts and optional local synthesis. A timed-out synthesis carries an optional `timeout` failure reason. Empty or omitted `categoryIds` searches the approved library. A removed category returns `409`. |
| `DELETE /api/conversations/:conversationId` | Permanently deletes one Ask session and all of its saved turns; missing sessions return `404`. |

The owner’s saved model or excerpts-only choice overrides the optional initial `LENS_ASK_MODEL` environment value. The connection check reads Ollama metadata. Ask retrieves evidence before optional local generation, then returns a single validated answer. At most one generation runs at a time. New Ask turns save evidence references and any valid synthesis. Compare and independent knowledge search remain model-free.

### Persisted data

| Current table | What it stores |
| --- | --- |
| `source_accounts` | Platform/source identity, URL, saved profile and display name, history continuation, and sync timestamps. |
| `source_dimension_memberships` | Links each saved source to zero or more Life dimension IDs. |
| `legacy_source_category_dimensions` | Maps former category IDs to Life dimension IDs for migration and saved chat history. |
| `source_video_links` | Additional source memberships for a video that already has a canonical record. |
| `youtube_videos` | Stable YouTube ID, source ownership, metadata, workflow status, current content-version reference, and automatic transcript fetch state/draft metadata. Databases from the copied-summary release may retain its unused column. |
| `video_processing_attempts` | Processing ownership, state, timing, safe error, and content-version reference. |
| `content_versions` | Immutable content hash, adapter/provider, processor version, serialized source statements, and creation state. |
| `knowledge_versions`, `knowledge_passages`, and `knowledge_passages_fts` | Stable indexed-version IDs and derived passages with inherited optional timestamps. SQLite FTS5 ranks passage text and titles. Deleting a content version cascades to its indexed text. |
| `quiz_attempts` | Source, video, transcript version, topic title, questions, chosen options, score numerator and denominator, and start/completion timestamps. Completed rows power the Quiz topic grid and analysis. Source or transcript-version deletion removes dependent attempts. |
| `tracker_sessions` | Historical browser-tab visit IDs and timestamps, retained separately from authenticated sessions. |
| `auth_sign_ins` | Server timestamps for successful logins that begin a new session, stored in the local authentication database. This table stores event IDs and timestamps. |
| `life_dimensions` | Stable ID, saved display position, name, color, description, creation and update times, and optional create-request UUID in the local `data/lens-life.sqlite` database. The description migration seeds original starter IDs with matching names. |
| `life_goals` | Stable goal ID, dimension foreign key, title, custom type and frequency, description, position, request UUID, and timestamps in the Life database. Deleting a dimension cascades to its goals. |
| `life_check_ins` | Life schema version 5 adds check-in ID, timestamp, unique request UUID, and a JSON snapshot of answers, self-ratings, dimension IDs and labels, and selected source keys. Removing a dimension leaves its historical ratings available. |
| `owner_credentials` | One owner row in `lens-auth.sqlite` stores the username, salted password hash, starter-password flag, hint question and reminder, and credential version. |
| `conversations` | Local Ask session identity, first-question title, and created/updated timestamps. |
| `ask_model_preference` | One owner preference in the conversation database. A null model selects excerpts only. Before the first save, the server uses its optional environment default. |
| `conversation_turns` | Ordered questions, presentation modes, and timestamps. New turns store the original source scope, retrieval outcome, and passage IDs. Earlier turn formats remain readable. |

The architecture documents also call for Creator, ContentItem, Segment, Claim, Concept, SharedTheme, Relationship, UserKnowledge, PersonalNote, Goal, Action, Conclusion, Provenance, ReviewItem, LifeEvent, and richer ProcessingLog models. Those normalized entities are not yet present.

## Current processing flow

1. Analyze a YouTube URL without writing to the source library.
2. Confirm the import and save the source profile. Discover a video, a playlist page, or channel uploads, then resume older pages on demand.
3. During sync, check public watch-page captions. On a manual move to review or a retry from review, try `youtube-transcript-plus` without an API key, then the watch-page provider when needed. Save the language and timestamped text as a draft and keep the video in `needs-review`.
4. Let the user review or edit the draft, or move a video to review manually.
5. Submit pasted text as one complete block, or approve existing timestamped caption segments.
6. Validate text size and optional timestamps.
7. Acquire transactional processing ownership and record an attempt.
8. Canonicalize and hash the transcript.
9. Preserve every segment as a source statement; no summary or inferred claim is invented.
10. Reuse the matching content version or create a new immutable version.
11. Mark the video processed, expose the current version and saved source statements, and retain retry/audit data.
12. On confirmed transcript deletion, remove automatic draft data, versions, and attempts together while keeping the video available for replacement text.

This covers the ingestion and safe-processing foundation. It does not yet perform the architecture's semantic extraction, knowledge comparison, graph updates, retrieval indexing, or notification steps.

## Current limitations

- Playlist inventory requires a working API key. Without a key, channel imports use the public recent feed and individual videos use public metadata. Keyed history imports start in batches of up to three pages and preserve continuation for Older week. Older legacy channel inventories may need a bounded search for the first older page.
- API statistics are fetched for source analysis. Persisted API-derived inventory metadata still needs an automated refresh or expiry policy for production use.
- Automatic acquisition depends on YouTube serving usable public caption text. YouTube can rate-limit the package or return an empty caption response. Manual paste stays available after both providers fail.
- The client derives summary excerpts from the available transcript. The server stores the canonical transcript and carries no summary-generation dependency.
- A pasted transcript is preserved as one source statement. Semantic claims and optional segment editing are future work.
- Ask discovers models through Ollama on the server host at `127.0.0.1:11434` with cloud features disabled. The on-demand readiness check reads installed model metadata and completion capability with a three-second limit. Generation has a 45-second deadline and can still fail because of model or hardware limits. A readiness or generation timeout during Ask preserves the available excerpts and records a timeout for that turn. Backups include the preference. Install model files separately on a restored host.
- Optional Ask synthesis uses a selected local Ollama model only. The model sees at most four approved excerpts and the current question. Structured output and matching quote references are checked before display. Those checks validate provenance but cannot establish that every interpretation is correct.
- Processing runs inside the request instead of a durable background queue.
- Skip is stored on the canonical video and applies to all its source links. It is a manual decision without an automated relevance score.
- The current version's source statements are exposed in the source inventory. Prior content-version and processing-attempt histories remain hidden unless the user deletes the transcript, which removes those records together.
- The SQLite result payload is serialized JSON; normalized Claim, Segment, Provenance, Concept, and Relationship tables are still needed.
- Ask indexes up to 16 previously unindexed approved versions per search. Lexical ranking uses English-oriented stemming and searches each question independently. An old answer hides its synthesis when any saved evidence is no longer eligible. Earlier preview and category-scoped turn formats remain readable.
- The category migration matches old names to existing Life dimensions by normalized name and adds unmatched names to Life with the default color. Saved chats keep their historical labels and source scope.
- Compare searches the selected sources’ current approved transcript versions directly with keyword ranking. Drafts, skipped videos, and historical versions are ineligible. Compare returns exact excerpts with provenance. Semantic matching and cross-source inference remain future work.
- Ask suggestion generation uses metadata and title-based rules. It does not use transcript text or conversation history.
- Quiz generation uses local passage selection and explicit definitions in one approved transcript. Scoring uses the saved question snapshot. Older browser-only scores cannot be recovered, and unfinished attempts have no completed score. The inventory includes only the latest completed score for the selected source and current version. Quiz analysis reads completed scores across retained versions and includes question evidence from the latest attempt for that topic and source.
- Conversation rename, search, pagination beyond the 30-item Recent list, export, and configurable retention are not implemented.
- The review queue covers video transcript workflow states. Priorities and non-video review items are future work.
- User knowledge states, other personal history, and external research storage remain future work. Goal frequency is stored as text. Check-ins store self-reported ratings and answers. Recommendations are computed from current goals and keyword matches in up to 24 currently approved videos per selected source, with up to 20 sources. Edited goals, removed channels, and transcript changes can affect recommendations for past check-ins.
- Tracker counts sign-ins from this update onward. A failed password, page reload, extra tab, or password change adds no sign-in event. Earlier browser-tab data stays in its original table and is reported separately. Videos without a discovery timestamp contribute to totals but have no dated discovery entry. Content deletion changes the corresponding totals.
- Login protects browser/API access for one local owner. Access to database files is governed by the operating system. Sessions clear on server restart. An older backup without the owner database starts with the local starter-password flow unless an earlier environment password is available for import. Hosted accounts, browser password recovery, Markdown/JSON export, full-account deletion, cross-device merging, and notifications remain future work.
- The service URL/port and operational configuration are still development-oriented.

## Future enhancement order

1. **Improve source management:** add a background full-history import, multi-select playlists and videos from a channel, and scheduled metadata refresh or expiry.
2. **Harden transcript acquisition:** add configurable provider controls, availability diagnostics, backoff, and providers beyond public YouTube captions while retaining manual paste.
3. **Normalize the knowledge model:** persist Segment, Claim, Provenance, Creator, Concept, Relationship, ProcessingLog, and ReviewItem records instead of relying on result JSON.
4. **Implement semantic processing:** topic segmentation, original/normalized claim pairs, context, evidence type, perspective, confidence, ambiguity, and conservative verification.
5. **Compare new knowledge:** retrieve relevant prior claims and classify repeat, reinforcement, refinement, new perspective, contradiction, and new concept.
6. **Extend review workflows:** queue uncertain identity, metadata, claims, conflicts, missing evidence, and failed content alongside transcript review. Carry skipped status into future review and retrieval candidates.
7. **Extend Ask and Compare:** evaluate local model choices and semantic indexing with approved examples, add background indexing and bounded follow-up memory, and implement streaming and conflict views.
8. **Add personal knowledge:** user knowledge states, notes, actions, conclusions, and versioned history in separate tables. Add completion history for Life goals and extend Quiz to approved multi-video topics.
9. **Add background operation:** durable queue, worker leases, scheduled source monitoring, notifications, retry policies, and observability.
10. **Complete data ownership:** extend source deletion to future knowledge entities, then add Markdown/JSON export, full-account deletion, backup status and retention controls, hosted secrets, and production access controls.
11. **Extend analytics and add external research:** support check-in correction and removal, improve recommendations using explicit user constraints, and add recurring-miss analysis in Quiz and descriptive events in Life.

## Verification evidence

At this reconciliation point:

- After restarting the local API in watch mode, the Angular proxy returned `200` for `/api/health` and the category endpoint requested sign-in. An isolated authenticated check verified the category workflow with the current server code.
- All **84 server tests** pass. Model coverage distinguishes readiness and generation timeouts from cancellation, offline, and cloud-enabled states. It also verifies installed-model filtering, preference persistence, and excerpt fallback.
- An isolated authenticated test verified model listing, selecting a different model, rejecting unavailable and embedding-only choices, using the saved model for synthesis, and restoring excerpts-only answers.
- An isolated Ollama-compatible fixture verified synthesis, citation persistence, fallback for an inaccurate quote, and hiding saved synthesis after deleting its evidence. Model quality and latency require a local model installation.
- An isolated authenticated API check verified independent search, server-derived turn results, matching evidence IDs on save, and removal of deleted evidence from saved conversations.
- A live check for the reported video returned HTTP 429 on the caption download in both providers. The test made no library changes.
- An isolated authenticated API check verified legacy assignment and chat migration, shared edits in both directions, one search per matching source, and retention of source content after dimension deletion.
- An authenticated isolated API check verified that Ask searched the union of selected categories once per source, excluded an unrelated source, returned versioned timestamps, and reproduced the answer on reopening the chat.
- The authenticated Compare endpoint returned relevant excerpts scoped to two selected sources in the isolated browser. A request for all sources included an explicit no-match group for an unrelated source.
- An isolated browser verified the first-sign-in password change, saved hint question and reveal, the signed-in Change password link, and sign-in with the replacement password. The running local app shows the starter sign-in instructions.
- With an isolated Drive-style folder, the backup and restore commands recovered the fixture data and two scheduler starts produced one backup for the day. Git confirmed that the real environment file is ignored and untracked. Cloud upload requires a signed-in Drive installation.
- An isolated browser check saved multiple check-ins and confirmed the recommendation endpoint exposed only the selected channel's approved excerpt, with its transcript version and timestamp. The updated local server loaded the dashboard with the existing library.
- The temporary Life API retained a custom goal frequency and rejected deletion and reorder requests using the wrong dimension ID.
- The temporary Life database contained the saved positions and original IDs after a browser reorder and reload.
- Local HTTP verified the 15 starter dimensions, validation, retry deduplication, and handling of removed dimensions. The regular server initialized the local Life database after the isolated browser check.
- The isolated Tracker HTTP and browser checks reported 30 daily buckets, kept the sign-in count stable across a reload and a second tab, and increased it once after signing out and back in.
- Quiz analysis regression coverage checks that unfinished attempts stay out of the grid, linked sources keep separate results, historical versions remain readable, and deleting source data removes the corresponding analysis. The browser loaded the saved 80% result under Quiz through the existing endpoints. Earlier HTTP checks verified one missed question and a `404` for a missing topic.
- An isolated HTTP check verified server scoring, saved topic metadata, concurrent duplicate submission, and separate retake records.
- A temporary-database HTTP check verified the queue, source-scoped transcript detail, skip, restore, and approval with timestamp preservation.
- An isolated HTTP check verified source isolation, approval and skip eligibility, short-transcript handling, and the original source evidence. The restarted server generated quizzes for six approved topics in the local library.
- The live server generated five updated questions for each of the six local topics. The reported question had three standalone choices and retained its source excerpt.
- A live public video check reached YouTube and found three listed caption tracks. Each returned HTTP 200 with an empty body, so the check confirmed failure handling. Successful retrieval was verified with test responses.
- Tests cover conversation creation, multi-turn append, recent-session deduplication, restart persistence, complete conversation deletion with unrelated-session isolation, and rejection of unknown sessions, plus source analysis/sync foundations, latest-content refresh and repeated-refresh deduplication, public-caption discovery, unavailable-caption fallback, timestamped review-draft persistence and deletion, state transitions, ownership, transactional source deletion and isolation, processing success/failure, persisted source-statement retrieval, complete per-video transcript cleanup, idempotent unchanged content, changed-content versioning, retry, concurrent-attempt prevention, stale-attempt recovery, and transcript validation.
- The default SQLite files under `server/data` are `youtube-sync.sqlite`, `lens-conversations.sqlite`, `lens-life.sqlite`, and `lens-auth.sqlite`. Runtime data, WAL files, backups, and `server/.env` are excluded from version control.

## Change history

| Date | Change recorded | Requirement/limitation impact | Verification |
| --- | --- | --- | --- |
| 23 December 2026 | Recorded model timeouts on Ask turns while preserving source excerpts and legacy unavailable answers. | A timeout records that the deadline elapsed. Ask does not retry generation automatically. | All 84 server tests and isolated browser replay passed. |
| 23 December 2026 | Distinguished Ollama timeouts from an offline service in the model status response. | Readiness checks the local service and model metadata on demand. | All 83 server tests passed, including timeouts at each readiness step. |
| 23 December 2026 | Added authenticated Ollama status and model preference endpoints and applied the saved selection to new Ask answers. | Model readiness uses metadata from local Ollama. | All 82 server tests and isolated authenticated API checks passed. |
| 23 December 2026 | Added optional Ollama synthesis for direct Ask matches and validated every generated block's passage references and quotes. | Runtime requires a locally installed model and verified disabled cloud features. Responses are returned after validation. | All 78 server tests and an isolated authenticated API check with a model fixture passed. |
| 23 December 2026 | Added local FTS5 retrieval for all Ask questions, independent authenticated search, and saved evidence references. | Ranking is lexical and indexing runs in bounded batches on demand. Local model synthesis, semantic retrieval, and streaming remain future work. | All 75 server tests and isolated authenticated API checks passed. |
| 23 December 2026 | Allowed caption retries from `needs-review` and shared concurrent retries for the same video. | YouTube rate limits still prevent retrieval. The review status and manual paste path remain available. | All 75 server tests passed. Both providers received HTTP 429 for the reported video's caption download. |
| 23 December 2026 | Integrated Transcript Plus into the manual move-to-review flow with public watch-page fallback. | Both providers depend on public captions and YouTube availability. Drafts still require approval. | All 75 server tests passed, including fixture-based success and rate-limit fallback. Both public samples in the feasibility check were rate-limited. |
| 23 December 2026 | Made Life dimensions the shared categories for Sources, Ask, and Compare. Migrated previous assignments and preserved saved chat scopes. | Legacy names without a normalized match become new Life dimensions. Category-scoped Ask still uses keyword retrieval. | All 73 server tests and an isolated authenticated API check passed. |
| 23 December 2026 | Restarted the local API in watch mode after a stale compiled process blocked category loading. | Watch mode reloads backend changes. Existing sessions require a fresh sign-in after server restarts. | Confirmed the live API responds through Angular and prompts for sign-in on the private category route. |
| 23 December 2026 | Added persistent source categories, membership management, and category-scoped Ask retrieval from approved transcripts. | Saved turns keep the source selection and refresh evidence on reopen. Retrieval uses keyword ranking. | Server build, all 73 tests, and an isolated authenticated API check passed. |
| 24 November 2026 | Reconciled all five shared LENS documents with the current server; documented source ingestion, SQLite inventory, transcript processing, content versioning, retry, ownership, and stale-attempt recovery. Added the mandatory documentation-maintenance rule. | Requirements are now classified as Implemented, Partial, or Not implemented. Automatic transcript acquisition, semantic knowledge extraction, retrieval, review, personal knowledge, background monitoring, export, and production access controls remain future work. | Server build and all 32 server tests passed. Documentation consistency check passed. |
| 24 November 2026 | Added permanent source deletion through `DELETE /api/sources/:sourceKey`. The deletion transaction removes the source account, owned videos, processing attempts, and content versions while preserving unrelated sources. | Source-level deletion is implemented. Future source-owned knowledge tables must join the same transaction; export, backup, retention, and full-account deletion remain future work. | Server build and all 33 server tests passed, including associated-data deletion and cross-source isolation. |
| 24 November 2026 | Added `POST /api/sources/:sourceKey/sync` for manually fetching the latest content from a saved YouTube channel. It uses the stored canonical channel identity and stops at the first known stable YouTube video ID. | Manual latest-content refresh is implemented for saved YouTube channels. Scheduled monitoring and playlist/direct-video refresh remain future work. | Server build and all 34 server tests passed, including new-before-known discovery and repeated-refresh duplicate prevention. |
| 24 November 2026 | Added local Ask conversation storage and APIs. A first turn creates a titled session, later turns append to the same context, Recent is ordered by the updated timestamp, and full ordered history survives server restart. | Ask session persistence is implemented. Answers remain client-generated mock data; retrieval, grounded synthesis, rename/delete/search, and retention controls remain future work. | Server build and all 36 server tests passed, including multi-turn append, recent-session behavior, restart persistence, and unknown-session rejection. |
| 24 November 2026 | Added `DELETE /api/conversations/:conversationId`. Deleting a conversation removes its complete turn history through the conversation foreign key while preserving every other session. | Ask conversation deletion is implemented. Rename, search, pagination, export, and configurable retention remain future work. | Server build and all 36 server tests passed, including complete deletion, repeat-delete handling, and unrelated-session isolation. |
| 24 November 2026 | Extended the per-source video inventory to return the current content version's stored source statements, context, and optional timestamps. Malformed legacy result JSON falls back to an empty statement list without breaking the inventory. | Saved transcripts can now be read when a source is selected. Prior-version browsing, attempt history, transcript editing, and normalized provenance remain future work. | Server build and all 36 server tests passed, including persisted statement and timestamp retrieval. |
| 24 November 2026 | Added transactional deletion for an individual video's saved transcript. The operation removes all content versions and processing attempts, clears the current version, returns the retained video to `needs-review`, and rejects missing or cross-source data. | Per-video transcript ownership and deletion are implemented. Future normalized statements, claims, provenance, and embeddings must join the same deletion boundary. | Server build and all 36 server tests passed, including complete transcript-history cleanup; all 44 client tests and the Angular production build passed. |
| 1 December 2026 | Added automatic public YouTube caption retrieval during channel sync. Available captions are grouped into timestamped draft statements with language/provider metadata, remain in `needs-review`, and can be approved, edited, or deleted before processing. | Automatic acquisition is implemented for publicly exposed YouTube caption tracks with manual paste fallback. Provider controls, retries/backoff, speech-to-text, and non-YouTube transcript sources remain future work. | Server build and all 39 server tests passed, including caption parsing, unavailable-caption fallback, review-state persistence, timestamp retention, and draft deletion. All 50 client tests passed. |
| 21 December 2026 | Added fallback across public YouTube caption tracks, validated draft text before saving, and guarded draft writes against later review and deletion decisions. Retrieved drafts remain in `needs-review`. | YouTube can return empty text for listed tracks. Manual paste remains available when retrieval fails. | Server build and all 40 tests passed. The live sample returned empty bodies for all three listed tracks. |
| 21 December 2026 | Added an optional server-side YouTube Data API key for source metadata, channel resolution, recent uploads, and older upload pages. Public fallback and caption review remain available. | Archive scans are bounded. Playlist and direct-video sources support metadata lookup. | Server build and all 43 tests passed, including keyed metadata, archive paging, and rejected-key fallback. |
| 21 December 2026 | Completed confirmed imports for channels, playlists and individual videos. Added saved source profile edits, resumable history, and shared video records with transactional source deletion. | Playlist import requires the key. History is loaded in batches. | Server build, all 44 tests, and an isolated Sources HTTP smoke test passed. |
| 21 December 2026 | Added automatic caption retrieval when a video moves to `needs-review`, including a retry for previously unavailable captions. The status endpoint returns the saved draft without processing it. | Retrieval depends on public YouTube captions. Manual entry remains available. | All 46 server tests and the status endpoint smoke test passed. |
| 21 December 2026 | Preserved transcript whitespace during validation, storage, and version matching. The processing endpoint accepts the full 200,000-character plain-text limit as one statement. | Past versions retain their saved content. | All 47 server tests passed. An HTTP round trip preserved a 200,000-character Unicode transcript. |
| 21 December 2026 | Added source-scoped save, read, edit, and removal of pasted summaries on canonical YouTube video records. | A video stores one plain-text summary, and YouTube controls availability of its watch-page feature. | All 48 server tests passed. A temporary-database HTTP check verified save, edit, removal, validation, ownership, and review-state preservation. |
| 21 December 2026 | Retired the separate pasted-summary API and restored inventory to canonical transcript data used by the client for summaries. | Earlier databases can retain an unused summary column for compatibility. | All 47 server tests passed. Local HTTP checks verified inventory, transcript availability, and removal of the copied-summary API. |
| 21 December 2026 | Enabled repeatable skips for processed videos and old inventory entries, kept transcript history on skip, and restored skipped videos to review on request. | Skipping is manual, shared across source links, and blocked during active processing. | All 48 server tests and an isolated HTTP skip and restore check passed. |
| 21 December 2026 | Added a metadata-only query for pending and skipped videos and source-scoped transcript detail for Review. Approval uses existing transcript processing and removes the video from the queue. | Review concerns beyond transcript workflow states need a broader review model. | All 49 server tests and the temporary-database HTTP review flow passed. |
| 21 December 2026 | Added a local endpoint for distinct Ask suggestions based on saved source names and recent eligible titles. | Transcript-based topic analysis remains future work. | All 51 server tests passed. The live API returned four different questions from the current library. |
| 21 December 2026 | Added approved quiz topics and a source-scoped quiz generator that uses the selected transcript for questions, choices, and citations. | A topic is one approved video. Question formats require sufficient transcript text and attempts are not stored. | All 53 server tests and isolated HTTP checks passed. Six topics generated quizzes in the current library. |
| 21 December 2026 | Replaced cloze fragments with source-native statements and definitions. Alternatives favor similar sentence form and length, with variety across the quiz. | The generator requires enough complete transcript material. | All 54 server tests passed, including a regression based on the reported question. The live API generated five questions for all six approved topics. |
| 22 December 2026 | Added durable, server-scored quiz attempts with source, topic, version, answer choices, and completion timestamps for future Life analysis. | Life aggregation remains future work. Deleting a source or transcript removes its dependent attempts. | All 55 server tests passed. Isolated HTTP checks verified persistence, duplicate protection, and retakes. |
| 22 December 2026 | Exposed the latest completed quiz percentage in video inventory, detail, and successful transcript processing responses. | The percentage is scoped to the selected source and current transcript version. Life analytics remain future work. | All 55 server tests passed. Local HTTP checks confirmed the saved 80% score in inventory and detail. |
| 22 December 2026 | Added read-only Life endpoints for completed quiz cards and topic analysis with original transcript evidence. | Life analytics currently use completed quizzes and show misses from the latest attempt. Non-quiz Life data remains future work. | All 55 server tests passed. Local HTTP confirmed a saved topic, its score and missed question, and a 404 for a missing topic. |
| 22 December 2026 | Added durable session registration and dashboard totals for discovery, review, quiz completion, and library status. | Session history starts with this release. The dashboard reflects retained content and uses UTC day buckets. | All 56 server tests passed. The isolated HTTP check confirmed deduplication, 30 day buckets, and invalid ID handling. |
| 22 December 2026 | Added a local Life dimensions database and create, list, update, and delete endpoints. | The 15 defaults are installed once. Dimension observations and scoring remain future work. | All 58 server tests passed. Local HTTP verified validation and retry handling. |
| 22 December 2026 | Verified the existing database ID contract for the Life dimension accordions and future mappings. | Dimension-specific records are still future work. | All 58 server tests passed, including rename and reopen stability and ID non-reuse after deletion. |
| 22 December 2026 | Added a display-position migration and an endpoint to save Life dimension priority order by ID. | The order controls presentation. Scores and dimension weights remain future work. | All 60 server tests passed. SQLite and the browser confirmed that the saved order persisted. |
| 22 December 2026 | Added scoped Life goal CRUD, priority order, and a dimension foreign key. | Goal frequency is saved as text. Scheduling and completion history remain future work. | All 61 server tests passed and local HTTP checks confirmed cross-dimension rejection. |
| 22 December 2026 | Added stored Life check-ins with reflection answers, self-ratings, selected sources, and recommendations that can cite approved transcripts. | Check-ins preserve historical dimension names and ratings. Matching uses local keywords, and past recommendations reflect current goals and approved transcripts. | All 63 server tests passed. Isolated browser verification confirmed persistence and selected-source evidence. |
| 22 December 2026 | Added an editable description field and a one-time backfill for original starter entries. | Descriptions are optional for custom or renamed dimensions. | All 61 server tests passed, including persistence, omission, and clearing. |
| 22 December 2026 | Added manual and scheduled encrypted backups to a private Drive for desktop folder and restore to a fresh LENS data directory. | The folder and key are configured in an ignored environment file. Drive handles upload, and restore runs on one installation at a time. | All 66 server tests passed. An isolated command-line run verified backup, restore, and same-day scheduling. |
| 22 December 2026 | Documented that Quiz analyses uses the existing completed-topic endpoints and stored attempts. | The API remains at `/api/life/topics` for compatibility. Recurring-miss analysis remains future work. | All 66 server tests passed, and the browser opened an existing saved result in Quiz. |
| 22 December 2026 | Added a loopback-only password gate, a local setup command, a visible reminder and server-enforced sessions. | One owner signs in per installation. Hosted accounts, inactivity locking and sign-in analytics remain future work. | All 69 server tests and isolated terminal/browser sign-in tests passed. |
| 22 December 2026 | Moved owner credentials into SQLite, added the starter admin login, and added in-app password and hint changes. | The starter password must change before saved data opens. The hint is a public reminder, and browser recovery remains future work. | All 70 server tests passed. Browser verification covered first sign-in, password change, and hint reveal. |
| 22 December 2026 | Enforced a length of 5–15 characters for new passwords. | Existing passwords remain usable for sign-in and confirmation of password changes. | All 70 server tests passed, including both accepted and rejected boundaries and a longer existing password. |
| 22 December 2026 | Added an authenticated Compare endpoint that retrieves and ranks approved transcript passages for the selected sources and attaches video and version evidence. | Matching uses local keywords. Semantic comparison and stored history remain future work. | All 71 server tests passed. The isolated browser confirmed source scoping and citation links. |
| 22 December 2026 | Replaced browser-reported Tracker sessions with server-recorded sign-ins. | Counts begin with new logins. Earlier browser visits remain available as a separate total. | All 72 server tests passed. Isolated verification covered failed and successful logins, existing sessions, password changes, and retained history. |

## Source documents reconciled

- `LENS_Product_Concept_and_V1_Specification.docx`
- `LENS_Technical_Architecture_V1_final.docx`
- `LENS_Development_Prompts_and_Checkpoint.docx`
- `LENS_Implementation_Progress_Tracker_2026-08-30.docx`
- `LENS_Implementation_Tracker_2026-08-31.docx`

The early architecture proposed possible Python/FastAPI and React choices. The implemented project currently uses TypeScript, Express, Node's SQLite API, and an Angular client. This document records that implemented stack while preserving the product and data-design requirements that remain applicable.
