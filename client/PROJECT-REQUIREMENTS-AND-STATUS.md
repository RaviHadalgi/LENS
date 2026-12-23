# LENS Client Requirements and Implementation Status

Last reconciled: 23 December 2026

This document reconciles the LENS product specification, technical architecture, development checkpoint, and implementation trackers with the client code that exists today. The shared Word documents describe intended behavior and earlier plans; the checked-in Angular application is the authority for current behavior.

Server status is documented separately in [`../server/PROJECT-REQUIREMENTS-AND-STATUS.md`](../server/PROJECT-REQUIREMENTS-AND-STATUS.md).

## Maintenance rule

Every user-requested client, route, component, user-flow, presentation, accessibility, or client-integration change must update this file in the same change. Update the affected requirement status, implemented behavior, limitations, roadmap, verification evidence, and `Last reconciled` date, then add a concise entry to **Change history**. Cross-cutting changes must also update the server status document. The repository-wide rule is defined in [`../AGENTS.md`](../AGENTS.md).

## Status legend

| Status | Meaning |
| --- | --- |
| **Implemented** | Present in the current client and covered by the normal verification suite. |
| **Partial** | A visible or useful foundation exists, but the complete product workflow is not available. |
| **Not implemented** | Required by the product documents but no working client workflow exists yet. |

## Product and experience requirements

### Application structure and design principles

| Requirement from the shared documents | Status | Current client behavior | Remaining work |
| --- | --- | --- | --- |
| Calm, non-technical interface around Listen, Extract, Navigate, and Synthesize | **Partial** | A consistent application shell, sidebar, top bar, cards, badges, buttons, fields, and modal patterns are present. Technical ingestion details are mostly hidden. | Complete the core product pages and replace placeholder content with real knowledge workflows. |
| Main areas: Ask, Sources, Knowledge, Review, Compare, Quiz, Life, Tracker, and Settings | **Partial** | Ask, Sources, Review, Compare, Quiz, Life, and Tracker have working sidebar routes. | Implement Knowledge and Settings. |
| Protect saved data behind a password login | **Implemented** | Sign in with a username and password. On a fresh installation, use `admin` / `admin` to choose a private password before opening saved data. Open the header avatar to change your password or sign out. The Change password form accepts new passwords of 5–15 characters and an optional hint question and reminder. On the login page, clicking the saved question reveals the reminder. | Add browser password recovery and optional inactivity locking. |
| Responsive desktop-first experience | **Partial** | The shell, source modal, compact video cards, week navigation, overflow actions, and knowledge panels adapt across desktop and mobile layouts. | Test and refine all final workflows at supported desktop/tablet sizes and define accessibility targets. |
| Shared reusable UI components | **Implemented** | The client uses shared `LensButton`, `LensCard`, `LensBadge`, `LensFormField`, `LensModal`, and temporary `LensToast` components plus reusable Ask components. | Expand the system with tables, empty/error states, evidence displays, review controls, and notifications. |
| Make source material, LENS synthesis, and user judgment visually distinct | **Partial** | Saved transcript panels explicitly label verbatim source material, while Ask cards and perspective labels demonstrate the intended synthesis presentation. | Bind Ask to real data and add explicit labels for verification and user notes. |

### Sources and ingestion

| Requirement from the shared documents | Status | Current client behavior | Remaining work |
| --- | --- | --- | --- |
| Add a YouTube channel, playlist, or video by URL | **Implemented** | The modal previews supported YouTube URLs. Save source imports a channel, a playlist, or one video and opens its inventory. Playlists require a working server API key. | Add additional source platforms. |
| Organize saved sources by Life dimension | **Implemented** | Sources shares its categories with Life. Each card shows the first two assigned dimensions in Life priority order and a `+N` chip for any others. Hover or activate it to reveal the remaining names directly below the chip. Filter by category searches all assignments. | Add assignment suggestions if needed. |
| Show source metadata before processing | **Implemented** | The analysis step shows a conservative creator draft and the available source metadata. With a server API key, it also shows YouTube's channel statistics or public video and playlist details when provided. | Add source identity corrections and display more of the available metadata where useful. |
| Review and edit creator identity without fabricated credentials | **Partial** | The profile step uses public metadata and marks identity for review. Profile changes and personal notes save with the source and can be reopened and changed with Edit profile. | Store evidence for individual profile fields and verify credentials independently. |
| Choose full channel, playlists, recent videos, or selected videos | **Partial** | Add a specific playlist or video by its URL. A channel or playlist can start with one page or import a larger history batch. Older week continues from the saved position. | Add multi-select from a channel and a background import for its full history. |
| Save a source library | **Implemented** | The Sources page loads persisted source accounts and shows three source cards per page. Use Previous, Next, or the page picker to jump directly to any page. | Add search/filter, optional archive, health indicators, and source settings. |
| Fetch latest content from a saved source without duplicates | **Implemented** | Fetch latest refreshes a channel or playlist, reloads the inventory and reports new links. Overlapping sources share video and transcript data. A standalone video has a single-item inventory. | Add scheduled refresh and notification preferences. |
| Delete a source with explicit confirmation | **Implemented** | Remove source requires confirmation and explains that data saved only for this source is deleted. Items saved under another source stay available. Server errors keep the source and modal available for retry. | Extend the warning text if future source-owned data categories are added. |
| Show per-source content inventory, saved transcripts, and processing status | **Implemented** | Selecting a source shows its first/latest loaded video dates and newest-first Monday-to-Sunday pages. Choose week shows at most five dated rows at once, scrolls through the rest, and jumps directly to the selected week. Older week requests earlier uploads at the end of the loaded pages and retries up to three times when needed. Automatic captions appear with timestamps and stay in `needs-review` until approval. | Add date lookup across history still on YouTube, sorting choices, richer failure details, processing history, prior-version browsing, personal notes, generated summaries, and individual statement/timestamp editing. |
| Support discovered, processing, processed, skipped, needs-review, and failed states | **Implemented** | A video's menu offers Skip video outside active processing. Skipped videos are hidden from the week by default. Show skipped reveals them, and Move to review restores one with its saved transcript. | Add a queued state and background progress/notification experience. |
| Retry failed processing | **Implemented** | Failed items can be retried through the transcript-processing flow. | Add retry explanation, attempt history, and policy/limit feedback. |
| Notify users when new content or review work arrives | **Not implemented** | No notification center or background update exists. | Add scheduled-sync results, review counts, completion/failure notices, and user preferences. |

### Transcript and processing experience

| Requirement from the shared documents | Status | Current client behavior | Remaining work |
| --- | --- | --- | --- |
| Obtain and process transcripts where permitted | **Partial** | Move to review opens the editor with a caption draft or paste field. Retry captions checks YouTube again from the open editor, keeps the video in `needs-review`, and preserves text the user entered. | Add configurable provider controls and richer failure details. |
| Summarize a video’s transcript | **Implemented** | Expanding Knowledge shows up to three key excerpts from the current transcript above the full text. Time links are shown for timed excerpts. The summary follows the current caption draft or saved transcript and updates after edits. | Improve selection for repetitive captions and support optional paraphrased summaries if needed. |
| Segment long-form content | **Partial** | Manually pasted or edited transcript text is submitted as one verbatim statement. Line breaks, blank lines, indentation, and spaces are kept in the viewer and editor. An unchanged timed transcript keeps its existing segments. | Add optional topic segmentation and explicit merge/split controls. |
| Retain source timestamps | **Partial** | Automatic YouTube caption drafts retain start/end timestamps, render readable ranges, and link to the original source moment. Approving an unchanged draft preserves those timestamps; manually pasted or edited text currently sends `null` timestamps. | Add timestamp editing/import so manually changed statements can retain or receive source moments. |
| Show safe processing results | **Implemented** | The client reports processed versus unchanged content, current version, source-statement count, and every stored statement for the current version. Newly processed text appears immediately and success is announced through a temporary toast instead of a permanent banner. | Add richer provenance, attempt history, prior-version selection, and changed-version comparison. |
| Allow transcript correction and new versions | **Implemented** | Drafts and processed transcripts reopen with their saved formatting. Unchanged text keeps existing segments and timestamps. Editing the wording or formatting creates a new version, while an exact resubmission reuses the matching version. | Present diffs, retain timestamps through edited text, and allow version selection/rollback. |
| Allow users to edit segments and extracted claims | **Not implemented** | Transcript text can be resubmitted, but there is no segment or claim editor after processing. | Add reviewed segment/claim editing with audit history and immutable source text. |

### Ask and knowledge navigation

| Requirement from the shared documents | Status | Current client behavior | Remaining work |
| --- | --- | --- | --- |
| Check the connection and choose a local Ask model | **Implemented** | Ask labels and color-codes Ollama connection and selected-model readiness, including separate Offline and Not responding states. Ask refreshes the badge automatically while the page is visible. The Local model panel refreshes the list of installed models and saves a validated selection or Source excerpts only. | Model installation and cloud settings are managed in Ollama. |
| Natural-language Ask interface | **Partial** | Ask can show local AI synthesis with citation links separately from approved excerpts. Ask shows source excerpts when synthesis is unavailable, highlights model timeouts in the affected answer, and explains missing or partial evidence. | Add semantic retrieval and streaming. |
| Resolve Ask follow-ups using chat evidence | **Partial** | Ask labels replies that reuse approved evidence from the previous turn, shows related excerpts for unsupported details, and asks for a topic when the chat has no eligible earlier evidence. | Expand beyond explicit English follow-up phrasing and the immediately preceding turn. |
| Suggest questions based on saved sources | **Implemented** | A blank Ask session displays up to four questions derived from saved source names and recent video titles. Cards identify their source, and selecting one fills the editable question box without submitting. | Use transcript topics to improve relevance when saved titles are vague. |
| Persist, resume, and delete Ask conversations | **Implemented** | The first question creates a session titled from that question. Follow-ups remain in the same context, update its position in Recent, and survive reload/restart. Selecting Recent restores every ordered turn. New chat immediately clears the page and invalidates older in-flight work so the next question creates a separate session. Each Recent row has a confirmed Delete action; deleting the open session returns Ask to a clean new chat. | Add conversation rename, search, pagination, and retention controls when required. |
| Quick/current, related knowledge, and deep analysis levels | **Partial** | Ask displays the selected source scope and labels excerpts that match only part of the question. | Add distinct model-backed answer and comparison strategies after evaluation. |
| Compare creator perspectives | **Partial** | Compare ranks approved transcript passages from selected sources, highlights relevant excerpts, and shows context per source with timestamps and transcript versions. | Add semantic comparison of agreement, differences, and positions over time. |
| Ask a question across selected saved sources | **Implemented** | The Compare dropdown has searchable checkboxes, Select all, and Clear selection. The answer cites the selected sources and reports missing transcripts or missing matches for each source. | Add optional comparison history and follow-up questions. |
| Filter repetition and surface new connections | **Partial** | Ask deduplicates repeated excerpts within a transcript version and gives multiple matching sources a chance to appear. | Identify new connections and compare contrasting claims. |
| Preserve provenance and link to source moments | **Partial** | New Ask answers show the cited video, version, and timestamps where available. Reopening a chat filters out removed or superseded evidence. | Add richer provenance inspection and verification labels. |
| Explain “Why am I seeing this?” | **Partial** | A visual control is present in the answer design. | Wire it to a retrieval explanation with matched concepts, ranking reason, and provenance. |
| Browse a structured knowledge library | **Not implemented** | There is no Knowledge route or real knowledge browser. | Add claim/concept/theme browsing, filters, source context, versions, and relationships. |
| Source-only, evidence, timeline, conflict, and decision-support modes | **Not implemented** | No real query modes or responses exist. | Add mode selection and mode-specific results once server support exists. |

### Review and user knowledge

| Requirement from the shared documents | Status | Current client behavior | Remaining work |
| --- | --- | --- | --- |
| Review pending and skipped videos by source | **Implemented** | Review shows thumbnail cards on separate To review and Skipped tabs. Choose All sources or one saved source. Approve a transcript to remove its video from the queue, skip it to move it to Skipped, or restore it to To review. | Add review reasons, priority, and decision history. |
| Central review queue | **Partial** | Review handles source video transcripts and uses their persisted workflow status. | Add creator identity, claims, conflicts, failures, and missing evidence where those workflows exist. |
| Take a source-grounded quiz by topic | **Implemented** | Choose a saved source and a topic from its approved videos, or open Take quiz from a processed video’s Sources menu or the Review approval confirmation. The shortcut preselects the source and video. Answers show supporting transcript excerpts and time links when available. | Add broader comprehension question formats. |
| Save quiz scores and use them for topic analysis | **Implemented** | Check answers submits the selected choices to the server. Quiz shows the saved result and links to its analysis. Sources shows the latest completed quiz percentage as a bold badge beside the transcript version for that source. Scores from 0–49% are red, 50–74% are orange, 75–90% are blue, and 91–100% are green. Retaking starts a separate attempt, and a failed save can be retried. | Add analysis of recurring misses across attempts. |
| Browse completed quiz analyses as an image grid and open each separately | **Implemented** | The Quiz analyses tab shows one video thumbnail card per completed topic and source. Each card opens the latest score, version-matched comparisons, attempt history, and missed questions from the latest attempt with transcript evidence. | Add visual filters as the number of topics grows. |
| Mark knowledge as already know, know/do, know/not consistently apply, new, irrelevant, disagree, explore, or remember | **Not implemented** | No user knowledge controls exist. | Add clear controls and bind them to a UserKnowledge API. |
| Keep personal notes, goals, actions, and conclusions separate from source knowledge | **Partial** | Life goals are edited within personal dimensions and stored separately from source content. | Add personal notes, actions, conclusions, and history. |
| Allow correction of creator/source classification | **Partial** | The creator profile form is editable during source setup. | Persist changes, show evidence and source of each field, and expose later editing. |

### Life, ownership, and settings

| Requirement from the shared documents | Status | Current client behavior | Remaining work |
| --- | --- | --- | --- |
| Customize Life Balance dimensions | **Implemented** | The equal-slice wheel starts with 15 dimensions. The pencil editor changes the name, slice color, and description. Creating, renaming, or deleting a shared dimension also updates Sources, Ask, and Compare. | Add dimension-specific observations and history. |
| Open saved Life dimensions as ID-linked accordion sections | **Implemented** | Clicking a numbered slice or a legend entry scrolls to and expands the matching accordion by its stable database ID. The right side of each header shows the current Order ID and a pencil for editing. The dimension name toggles its goals independently of the pencil. | Use database IDs to attach dimension-specific observations and history. |
| Set the display priority of Life dimensions | **Implemented** | Reorder under Life dimensions lets users move dimensions up or down, save their order, or cancel. The saved order controls the chart slices, legend, and accordion sections and is restored on reload. | Use dimension IDs to associate future observations independently of priority. |
| Manage goals within a Life dimension | **Implemented** | Expand a dimension to add, edit, delete, or reorder its goals. Each goal has a title, editable type and frequency, and an optional description. The twelve examples provide suggestions while accepting custom entries. The saved order follows stable goal and dimension IDs. | Add completion history and optional scheduling. |
| Track app sessions and content activity in a dashboard | **Implemented** | Tracker counts successful sign-ins that start a new app session, and shows discovered and reviewed videos, completed quizzes, daily counts, and library status. Earlier browser-tab visits are shown separately. | Add session duration or a longer reporting range if needed. |
| Reflective Life view without a universal score | **Partial** | Life shows personal dimensions as an equal-slice wheel and a dashboard with self-reported current and desired ratings. Averages cover only the rated dimensions in that check-in. | Build longer-term trends and add other types of source-attributed observations. |
| Repeat Life check-ins and compare current and desired satisfaction | **Implemented** | Life has Wheel of dimensions and Life balance dashboard tabs. The dashboard starts after the user saves reflection answers and rates at least one dimension. It displays a radar chart, a ratings table, the largest positive gaps, and changes from the previous saved check-in by dimension ID. | Add trend charts across multiple check-ins and optional reminders. |
| Recommend weekly actions from reflections and selected sources | **Partial** | The dashboard suggests steps for the largest gaps using saved goals when available. It shows the user's own improvement idea and can link relevant excerpts from approved transcripts in the selected sources. | Improve matching for personal constraints and related ideas expressed with different words. |
| Local data visibility and control | **Partial** | Sources and processing data come from the local server. A source or an individual saved transcript can be permanently removed after a specific confirmation. Encrypted snapshots can be restored from the server command line. | Add storage location/status, export, backup, restore, retention, and full-account deletion controls in Settings. |
| Markdown/JSON export and optional Google Drive backup | **Partial** | The server can write encrypted backups to a Google Drive for desktop folder and restore them for another LENS installation. The connection and key are configured in the server environment. | Add previewable export, backup status, and a restore flow in Settings. |
| Secure provider/model settings and cost controls | **Partial** | Ask lets the owner check Ollama and choose an installed local model. | Add secure configuration, provider settings, usage reporting, and budgets. |

## Implemented client surface

### Routes

| Route | Current state |
| --- | --- |
| `/login` | Shows the username and password fields. First-time users see the starter credentials, and anyone can select a saved hint question to reveal its reminder. |
| `/change-password` | Lets a signed-in owner enter the current password, a new password of 5–15 characters twice, and the optional hint question and reminder. The first sign-in opens this form before the workspace. |
| `/ask` | Searches approved transcript excerpts across all sources or selected categories. `?chat=<conversationId>` restores a saved session and its still-eligible citations. |
| `/sources` | Saved source categories and category filtering, channel sync, latest-content refresh, weekly inventory, versioned transcripts, video review and processing, quiz scores, and confirmed source deletion. |
| `/knowledge` | Not defined; sidebar navigation ultimately falls back to `/ask`. |
| `/review` | Lists pending and skipped videos by source and supports transcript approval, skip, and restore. |
| `/compare` | Ask a question across one, several, or all saved sources. Select by category fills the source selection, which can then be adjusted. |
| `/quiz` | Builds a source-only quiz from an approved video transcript. A link with `source` and `topic` parameters preselects those items when they are still eligible. |
| `/quiz/analysis` | Shows the completed quiz thumbnail grid with the latest score and attempt count for each source and topic. |
| `/quiz/analysis/:sourceKey/:videoId` | Opens one topic’s scores, version-matched comparison, attempt history, and latest missed questions with source evidence. |
| `/life` | Opens Wheel of dimensions with chart shortcuts, dimension accordions, expandable goals, and order IDs. |
| `/life/dashboard` | Starts a Life check-in or opens saved reflections, current and desired ratings, gaps, and weekly recommendations. |
| `/life/topic/:sourceKey/:videoId` | Redirects older bookmarks to the matching quiz analysis route. |
| `/tracker` | Shows sign-in sessions, discovery, review, and quiz totals with interactive daily charts, a current status breakdown, and a shortcut to Review. |
| `/settings` | Not defined. |

The root and unknown routes redirect to `/ask`. Workspace routes require a valid server session and direct signed-out users to `/login`. The rightmost header avatar opens the account menu with Change password and Sign out. Press Escape or click outside to close it.

### Working Sources flow

1. Open the add-source modal and enter a YouTube URL.
2. Analyze the URL through the local server and display available metadata.
3. Review the conservative creator/source identity draft.
4. Save a standalone video, or choose recent content or a larger history import for a channel or playlist. The saved source opens with its loaded inventory.
5. Browse three saved sources per page and use the page picker to jump directly to another group. Select a source to view its video inventory.
6. Read the first/latest loaded video dates and browse Monday-to-Sunday pages. The latest week opens first. Open Choose week to see up to five dated rows and scroll for the remaining loaded weeks.
7. Choose Older week or Newer week for adjacent pages. Beyond the oldest loaded week, LENS requests older uploads and stops at the end of the keyed uploads playlist or after up to three attempts.
8. Choose Fetch latest to discover missing recent YouTube videos, refresh the inventory, return to the newest week, and receive an added/already-current message without duplicates.
9. Use Edit profile to update the display name and saved profile notes. During source sync, LENS tries public YouTube captions and keeps any resulting draft in `needs-review`.
10. Choose Move to review on a discovered video to check for captions and open the editor. If YouTube captions cannot be loaded, choose Retry captions or paste the transcript. A successful retry fills an empty editor and shows timed captions in Knowledge while preserving any entered text.
11. Approving unchanged automatic text preserves its language and timestamps. Pasted or edited text saves as a single statement with the original plain-text formatting. A temporary toast confirms processing. The card shows the latest completed quiz percentage beside the current transcript version when a score is available for that source.
12. Expand Knowledge to see a summary of the current transcript above the full text. The transcript viewer shows caption review status, version where applicable, and links to the original source moments. Edit or approve the transcript through the existing transcript actions.
13. Choose Delete transcript from the overflow menu, review the permanent-deletion warning, and either cancel or remove all transcript versions and processing history while retaining the source and video. The summary disappears with the transcript.
14. Choose Skip video in the video actions menu to hide an irrelevant or repeated video. Select Show skipped in that week and choose Move to review to restore it. The video and transcript stay saved.
15. Choose Remove source and confirm to delete the source and data saved only there. Content linked from another source stays available.

### Working Compare experience

1. Open Compare in the sidebar, enter a question, and use the Sources dropdown to choose which saved sources to search. All saved sources are selected when the page first opens.
2. Choose Compare sources or press Enter. Shift+Enter inserts a new line.
3. Read the answer highlights, then inspect Context by source. Evidence links open the source video at the saved timestamp when available. If sources share a video, the answer identifies its memberships.

### Working Review experience

1. Open Review in the sidebar. To review opens first and includes videos with `needs-review` status.
2. Select All sources or a specific source. A video saved through more than one source appears once in All sources and appears under each linked source.
3. Select Review transcript to load the current draft or saved text. View saved timestamps, revise the text, or paste a transcript when captions are unavailable. Approve transcript processes the text and removes the video from Review. The confirmation includes Take quiz.
4. Select Skip video to move the card to Skipped. Select Move to review on that tab to restore it. Refresh reloads both queues from the server.

### Working Quiz experience

1. Open Quiz in the sidebar and select a saved source, or use Take quiz in a processed video’s Sources menu or Review approval confirmation.
2. Select a topic from the source’s videos with approved transcripts. Take quiz preselects the source and video. Skipped videos stay out of the topic list.
3. Start the quiz and choose the statement or definition that answers each question. Check answers to save the score and see the correct choices and transcript excerpts.
4. Retake the quiz to record another result for the topic. If a save fails, retry from the same attempt.
5. Open Quiz analyses to browse completed quizzes by source and video, or choose View topic analysis from a saved result.
6. Open a quiz card to see the latest score and attempt history. Best score and change since the first attempt use attempts from the latest result’s transcript version.
7. Review missed questions from the latest attempt and open the timestamped supporting excerpt when available. Use Retake quiz when the analyzed version is still the approved transcript.

### Working Life experience

1. Open Life from the sidebar. Select a chart number or legend entry to jump to that dimension and expand its goals. Select Add dimension to create one or use the pencil to edit an existing dimension’s name and color.
2. Select Reorder under Life dimensions, move higher priorities up, and select Save order. The chart, legend, and sections update together. Cancel discards the draft order.
3. Find the Order ID and edit pencil at the right of each header. The Order ID is the current position in the saved priority order. Select the dimension name to expand its description and goals. Add, change, or clear a dimension description in the pencil editor. Use Add goal to set a goal’s title, type, frequency, and optional description.
4. Use Edit to change a goal or confirm its deletion. Use Reorder goals to move goals up or down and save their priority. Each dimension keeps its own list.
5. Confirm Delete dimension in the dimension editor to remove the slice, section, and associated goals. Cancel keeps the dimension and goals.
6. Open Life balance dashboard and start a check-in. Answer any of the eight reflection prompts, enter current and desired ratings from 0 to 10 for the dimensions you want to track, and select the saved sources to use for suggestions.
7. Save to see the radar chart, ratings and changes, largest gaps, and weekly recommendations. Choose an earlier check-in from the report or start a new one. A new check-in carries forward the latest ratings and selections for editing and starts with blank answers.

### Working Tracker experience

1. Open Tracker in the sidebar. App sessions counts successful sign-ins that start a new session. The other totals show unique saved videos, unique videos with an approved transcript, and completed quiz attempts including retakes.
2. Select a total to chart that metric, choose 7 or 30 days, or expand Daily counts to read exact values by UTC date.
3. Check how many items are discovered, waiting for review, processed, skipped, processing, or failed, and open Review from the panel.

### Working Ask presentation

- Natural-language input and up to four suggestion cards from the current library. Ask reloads them on a new chat, excludes skipped videos, and links users to Sources when suggestions are unavailable for an empty library.
- Create or rename shared categories from **Life** or **Sources → Manage categories**. Select a source and use **Categories** to assign it to one or more Life dimensions. Use **Filter by category** to narrow the library. The delete confirmation explains that the dimension's goals and source assignments are removed.
- Hover over the `+N` chip to preview the other categories directly beneath it, or activate it to keep the list open. The popup can align to either edge of the chip to fit the viewport. Press Escape or click outside to dismiss it.
- In Ask, open **Source categories** and select one or more groups. A source shared by two selected groups is searched once. The latest turn's available categories are selected again when you reopen a chat.
- All-sources and category scopes on the same local retrieval path. New answers display source excerpts, versions, and source links. Partial matches show related excerpts with an explanation.
- Open **Local model** in the Ask composer to check Ollama, choose an installed model, or select **Source excerpts only**. The server remembers the choice across reloads and chats. The status badge uses red for Offline, amber for Not responding or Unavailable, green for Ready or Connected, and gray during the initial or manual check. While Ask is visible and idle, the badge refreshes every 30 seconds and when the browser tab becomes visible again. Background refresh keeps showing the previous status until the new result arrives.
- When a local model is configured, Ask shows its synthesis and verified citation links separately from the source excerpts. **Stop** cancels a pending request and keeps the current draft. A timed-out model produces an amber **Local model timed out** label above the source excerpts, including when that chat is reopened.
- Older illustrative answer cards remain visible as saved previews.
- Persistent multi-turn history. Ask handles explicit follow-ups such as “Can you explain that?” and “What about winter?” using eligible evidence from the immediately previous turn. The reply labels the use of earlier context. Standalone questions search the current source selection.
- Recent sessions loaded in most-recently-updated order; choosing one restores its full context.
- New chat clears the active session and URL immediately; late load/save responses cannot restore the previous context.
- Each Recent session has a Delete action with a permanent-deletion confirmation. Confirming removes the session and all messages; cancel leaves it unchanged.

The local server stores Ask turns and their ordering. New turns restore previously selected evidence while it is still eligible. Recent updates when a chat is saved or reopened.

## Current limitations

- Suggested questions use local source names and a sample of recent video titles. Titles that lack useful context can yield broader source-based prompts.
- Ask, Sources, Review, Compare, Quiz, Life, and Tracker are routable. Knowledge and Settings remain navigation placeholders.
- Contextual Ask handles a defined set of English follow-up patterns. It searches transcript versions cited in the previous turn within the selected sources and asks for a topic when the previous evidence is unavailable. Broader topic resolution and longer memory remain future work.
- Automatic checks wait while Ask is hidden, an answer is pending, or the model panel is open. The panel checks when opened and offers **Check connection**. The badge in the composer reflects current readiness. The timeout label on an answer reflects what happened for that saved turn. Actual generation depends on the model and available hardware. Install or remove models through Ollama on the computer running LENS.
- Compare uses its original excerpt ranking and keeps the answer for the current visit. Ask uses full-text retrieval and hides saved synthesis if any of its original evidence is no longer eligible. Local synthesis is optional and appears after validation. Semantic paraphrase matching and streaming remain future work.
- Tracker counts sign-ins from this update onward. Reloads and additional tabs keep the current session. The legacy browser-visit total is shown separately when available. Content totals cover retained data and the daily series uses UTC.
- Anyone who can open the login screen can reveal the saved hint. The hint serves as a reminder. Browser password recovery remains future work. An eight-hour session limit applies, and a server restart clears existing sessions.
- Review currently handles videos in `needs-review` and `skipped`. Newly discovered videos enter the queue when a caption draft is saved or the user chooses Move to review in Sources. Failed processing can be retried from Sources.
- Playlist import requires a working server API key. Without a usable key, channel history depends on YouTube's recent public feed and standalone video metadata falls back to public oEmbed.
- History loads in batches. A user continues through Older week. The modal does not list a channel's videos or playlists for bulk selection.
- The week picker covers saved inventory. Use Older week to load history that is still on YouTube.
- Skipping is manual per video. Show skipped applies to the current source view, and the same video shares its status across linked sources.
- Automatic retrieval depends on public YouTube captions. Videos without retrievable captions require manual text, and pasted or edited text currently saves as an untimed statement.
- The transcript editor preserves plain text and accepts up to 200,000 characters. Previously split transcripts can be replaced by pasting the original text.
- Current saved statements and basic context can be browsed, replaced as a complete transcript, or deleted. Individual statement/timestamp editing, rich provenance, attempt history, prior-version browsing, and version comparisons are not yet available. My Notes and Version History remain hidden.
- Transcript summaries select excerpts from the available text in the browser. Very short transcripts can produce a single excerpt. The summary depends on caption quality and is available after a transcript has loaded.
- A quiz covers one approved video transcript at a time. A link to an ineligible or removed video prompts the user to choose an available topic. Short or repetitive transcripts may have too few complete passages. Sources shows one whole-number percentage per video, from the latest completed attempt for the selected source and current transcript version. Quiz analysis shows all saved attempts for a topic and missed questions from the latest attempt. Recurring-miss analysis and grid filters remain future work.
- Removing a source deletes the quiz scores taken through it. Removing a transcript deletes scores linked to its versions. Both confirmations describe this behavior.
- There is no claim/concept editor, ambiguity review, novelty/contradiction display, or confidence/verification workflow.
- User knowledge states, personal notes, actions, conclusions, and external research are still pending. The Life wheel shows equal slices in the saved order. Goal frequencies are planning text. Check-ins are started manually, and the dashboard compares each rating with the preceding check-in. Recommendation excerpts depend on keyword matches in retained approved transcripts from up to 20 selected sources. Time, energy, budget, and access can be described in the reflection. Suggestions do not independently verify those constraints.
- There are no background progress updates, notification center, offline/reconnect treatment, or scheduled monitoring controls.
- The API base URL is hard-coded to `http://localhost:3000/api` instead of using environment configuration.
- Conversation rename, search, pagination beyond the 30-item Recent list, and retention controls are not implemented.
- Accessibility, keyboard coverage, and responsive behavior need a dedicated audit after the full workflows exist.

## Future enhancement order

1. **Improve source setup:** add multi-select for channel playlists or videos, a searchable source list, and provenance for reviewed profile fields.
2. **Extend YouTube archive imports:** add a background full-history option and more specific quota and history-limit feedback.
3. **Improve transcript work:** add configurable caption-provider policy, user-requested refresh, availability/retry diagnostics, timestamp-aware editing, individual segment controls, better excerpt selection for repetitive captions, and personal notes stored separately from source statements.
4. **Expose processing evidence:** add views for statements, normalized claims, provenance, attempts, versions, failures, changed-content diffs, and supported version-history actions.
5. **Extend Review:** add source identity, failed content, uncertain claims, conflicts, and missing evidence alongside the transcript queues. Add decision reasons and review history.
6. **Extend Ask retrieval:** evaluate local semantic retrieval and supported models, add streaming, and expand follow-up recognition and memory. Use transcript topics to enrich suggestions.
7. **Build Knowledge and extend Compare:** browse concepts, claims, and themes, inspect relationships, add semantic comparison, and show position changes over time.
8. **Add user judgment:** implement the full knowledge-state vocabulary and separate notes, actions, and conclusions. Extend Life goals with completion history and Quiz with more comprehension question formats.
9. **Build monitoring feedback:** background sync and processing progress, completion and failure notices, and new-content summaries.
10. **Extend Life:** chart dimension ratings across multiple check-ins, offer optional reminders, support revising or removing past check-ins, and improve recommendation matching for terms and practical constraints.
11. **Complete Settings and ownership:** server configuration, Markdown/JSON export, full-account deletion, backup status and restore, provider choice, and cost controls. Keep source deletion synchronized with future source-owned entities.
12. **Harden the experience:** accessibility, keyboard navigation, responsive QA, offline/reconnect behavior, filtering, and large-library performance.

## Verification evidence

At this reconciliation point:

- All **95 client tests** pass, including contextual reply labels, related excerpts, and the missing-topic prompt. An isolated browser verified a grounded follow-up, replay after reload, related-only evidence for a missing detail, and isolation in New chat. A browser test with an isolated Ollama fixture verified that the warning and excerpts survived a reload. An isolated browser verified recovery from Offline to Ready without opening the model panel. Previous browser verification checked the red, amber, and green badges.
- An isolated browser using an Ollama-compatible fixture verified a connection refresh, model selection, retention after reload, and synthesis with the saved model.
- An isolated browser verified the synthesis panel, timestamped citation, replay after reload, and excerpt fallback with an Ollama-compatible test fixture.
- An isolated browser verified cited results, category filtering, insufficient evidence, and the live Recent list with saved chat reopen and New chat.
- An isolated browser verified that five assigned categories show two chips and `+3`. Hover revealed the three remaining names, clicking kept them visible, and Escape closed the list without selecting the source card.
- An isolated browser verified that the category popup aligns with the `+N` chip at both 1280 px and 390 px viewport widths and stays within the viewport horizontally.
- An isolated browser verified overlapping source assignments, source filtering, a saved category-scoped answer with two distinct sources, a follow-up after reload, and selecting a category in Compare.
- An isolated browser verified both actions under the far-right avatar, returning to Tracker from Change password, and reaching login after Sign out.
- The isolated server backup and restore check confirmed that LENS data can be recovered for a new installation. Backup and recovery use the server environment and command line.
- The Angular production build passes with `NG_BUILD_CACHE_STORE=sqlite`. The Sources stylesheet produces a 230-byte budget warning.
- The initial production bundle is approximately **415.29 kB raw** and **106.64 kB estimated transfer**. Sources loads in a separate **101.15 kB** raw route bundle.
- In an isolated browser, Compare submitted two selected sources and showed timestamped excerpts. Selecting all included a third source with a clear no-match message. The local Compare route preserved the sign-in gate.
- Browser verification covers initial sign-in, changing the starter password, the question and hint, sign-out, and reopening saved data with the new password.
- An isolated browser preview verified the empty state, all eight prompts, saving and reloading two check-ins, changes between check-ins, earlier history, navigation back to the wheel, and a selected source's versioned and timestamped excerpt.
- The browser verified that the starter description appeared below the expanded header, was prefilled in the pencil editor, and was absent from the chart and the collapsed accordion.
- The browser created, edited, reordered, and deleted goals on a temporary Life database. Reload preserved the order, and a different dimension kept its own list.
- The browser moved a dimension to the first position and verified that the chart, legend, and accordion order matched after reload. The test used a temporary database copy.
- The browser verified that a chart number scrolled to and focused the matching accordion, a legend entry opened its own goals, and the pencil opened the editor. In the reordered list, dimension 2 displayed Order ID 1.
- The browser verified the 15-slice wheel, a new slice appearing, a rename and color change persisting after reload, and cancellation and confirmation of deletion on temporary data.
- An isolated browser showed the first sign-in and the separate prior-visit total. Reloading and opening a second tab kept the session count at one. Signing out and back in raised the chart and total to two.
- The local browser loaded the saved topic thumbnail in Quiz, opened its **80%** analysis, and verified attempt history, back navigation, an old Life bookmark redirect, retake preselection, and the separate Life wheel.
- The local browser showed the bold blue **Quiz score 80%** badge beside **Version 8** on a video with a saved result. The four badge text and background pairs have contrast ratios above 5:1.
- The local browser followed Take quiz from the processed video’s Sources menu, verified both preselected fields, and started the five-question quiz.
- The local browser opened Quiz from the sidebar, displayed six topics for the selected source, and completed a five-question quiz with a score and five transcript excerpts.
- Retesting the reported “Feelings are temporary” question in the browser showed three standalone recommendations and preserved the cited feedback after submission.
- The local browser showed four suggestions from the saved library, including a relationships question. Selecting it filled the question box without submitting it.
- The local browser opened Review from the sidebar, showed two pending thumbnails, filtered by source, opened the transcript dialog, and showed an empty Skipped tab independently.
- The local browser confirmed that Skip video is available in the menu of a processed video. The hide and restore flow was tested with a fixture.
- In the local browser, a source with 61 loaded weeks showed exactly five rows in the picker. Scrolling allowed a direct jump to week 7.
- The Sources page stylesheet is below the configured 12 kB warning threshold; the maximum style error limit remains 16 kB.
- Tests cover conversation API calls including deletion, Recent loading, active-session restoration, turn saving, Recent reordering, deletion state cleanup, and rejection of stale load/save responses after New chat, plus Sources interactions including inventory loading, automatic transcript preloading, review-state retention, timestamp-preserving approval, manual transcript fallback, compact knowledge-card behavior, timestamp links, latest-content refresh, newest-first weekly grouping, first/latest date boundaries, lazy older-week success after retry, three-attempt failure, navigation among loaded weeks after a later fetch failure, status actions, processing toasts, transcript deletion cleanup, source deletion confirmation/cancellation, and successful removal.

## Change history

| Date | Change recorded | Requirement/limitation impact | Verification |
| --- | --- | --- | --- |
| 23 December 2026 | Added contextual Ask reply labels, related excerpts, and a prompt when a follow-up has no eligible earlier evidence. | Context covers supported English phrasing and one earlier turn. | All 95 client tests, the production build, and isolated browser verification passed. |
| 23 December 2026 | Added an amber timeout warning above the affected answer’s source excerpts. | The warning records the outcome of that turn. The composer badge continues to reflect readiness. | All 94 client tests, the production build, and isolated browser replay passed. |
| 23 December 2026 | Added automatic model-status refresh while Ask is visible and idle. | Refresh pauses while the picker is open, the tab is hidden, or an answer is pending. | All 93 client tests, the production build, and isolated browser recovery verification passed. |
| 23 December 2026 | Color-coded and labeled the Ask model badge for offline, timeout, ready, and other connection states. | The badge reflects the last connection check. | All 92 client tests, the production build, and isolated browser verification passed. |
| 23 December 2026 | Added the Local model picker and connection check to Ask. | A compatible Ollama installation on the LENS server host supplies the models. | All 91 client tests, the production build, and isolated browser verification passed. |
| 23 December 2026 | Displayed optional local synthesis with citation links, source excerpts, fallback messages, and a Stop control. | Synthesis needs a configured local model and displays only after validation. | All 90 client tests, the production build, and isolated browser checks passed. |
| 23 December 2026 | Replaced new Ask preview answers with local cited transcript results and updated Recent when a turn is saved. | Answers are extractive and questions are searched independently. Local model synthesis and semantic retrieval are future work. | All 88 client tests, the production build, and isolated browser checks passed. |
| 23 December 2026 | Added Retry captions to the Sources editor for pending videos without a draft and preserved manually entered text on retry. | Caption access still depends on YouTube. Manual paste remains available. | All 87 client tests and the production build passed. |
| 23 December 2026 | Anchored the category popup directly beneath the `+N` chip and aligned it to the chip edge with room in the viewport. | Category overflow keeps its existing hover and activation controls. | All 86 client tests and the production build passed. Browser measurements verified placement at 1280 px and 390 px. |
| 23 December 2026 | Limited source cards to two category chips and added `+N` overflow with hover and click or keyboard activation. | Category filtering and assignments continue to use every assigned dimension. | All 86 client tests and the production build passed. Verified hover, click, and Escape in an isolated browser. |
| 23 December 2026 | Made Move to review open the transcript editor with the fetched draft or an empty paste field when retrieval fails. | Approval is still required. Edited or pasted text saves as a single untimed source statement. | All 85 client tests and the production build passed. |
| 23 December 2026 | Shared the Life dimension list across Sources, Ask, and Compare and clarified the deletion confirmations in Life and Sources. | Assign sources to a dimension before using it to scope a question. Ungrouped Ask still uses mock answers. | All 84 client tests and the production build passed. The shared workflow passed an isolated API check. |
| 23 December 2026 | Added source category management, overlapping assignments, filtering, category-scoped Ask, and category selection in Compare. | Category-scoped answers use keyword-ranked evidence. Ungrouped Ask still uses mock answers. | All 84 client tests, the production build, and an isolated browser check passed. |
| 24 November 2026 | Reconciled all five shared LENS documents with the current Angular client; documented the application shell, mock Ask experience, Sources integration, inventory states, transcript submission, retry, and content-version feedback. Added the mandatory documentation-maintenance rule. | Requirements are now classified as Implemented, Partial, or Not implemented. Ask retrieval, remaining product routes, automatic transcripts, persisted creator edits, review, user knowledge, Life, settings, and ownership controls remain future work. | All 28 client tests and the Angular production build passed. Documentation consistency check passed. |
| 24 November 2026 | Added a Remove source action and confirmation modal. Cancel/close preserves the source; confirmation calls the deletion API, removes the source from the library, and clears selected content state. Failed deletion leaves the source visible and shows a retryable error. | Confirmed source deletion is implemented. Export, backup, full-account deletion, and deletion coverage for future knowledge entities remain future work. | All 32 client tests passed; the production build and documentation consistency checks passed. |
| 24 November 2026 | Added Fetch latest beside the selected source controls. It refreshes the saved source, reloads its inventory and count, blocks overlapping refreshes, and reports new-content or already-current outcomes. | Manual latest-content refresh is implemented for saved YouTube channels. Scheduled refresh and non-channel source support remain future work. | All 35 client tests passed; server deduplication coverage and the Angular production build passed. |
| 24 November 2026 | Replaced the illustrative Recent list with locally persisted Ask sessions. The first question creates a session, follow-ups append to the same context, selecting Recent restores the full conversation, and New chat starts a separate context on the next question. | Ask session persistence is implemented. The answer payload remains mock data; retrieval, grounded synthesis, and conversation management controls remain future work. | All 41 client tests, all 36 server tests, and the Angular production build passed. |
| 24 November 2026 | Added a Delete control to every Recent session with a confirmation dialog. Confirming removes the complete saved conversation; deleting the open session returns to a blank Ask page. New chat now hard-resets the Ask URL and ignores late load/save responses so the prior context cannot reappear. | Conversation deletion and reliable New chat isolation are implemented. Rename, search, pagination, retention controls, and grounded answer retrieval remain future work. | All 42 client tests, all 36 server tests, and the Angular production build passed. |
| 24 November 2026 | Added saved transcript display to the selected source inventory. Each processed video now shows its current version's verbatim statements, optional timestamp ranges, and context in a contained panel; newly processed text appears immediately. | Current saved transcripts are browsable. Prior versions, attempt history, richer provenance, and statement editing remain future work. | All 42 client tests, all 36 server tests, and the Angular production build passed. |
| 24 November 2026 | Changed saved transcripts to a closed accordion bar with View transcript / summary, Modify, and Delete controls. Modify preloads the current text; Delete requires confirmation, clears every saved version and processing record, and leaves the video ready for a replacement transcript. | Transcript viewing, whole-transcript replacement, and per-video deletion are implemented. Individual segment/timestamp editing and version-history browsing remain future work. | All 44 client tests and all 36 server tests passed; the Angular production build passed within the configured stylesheet budget. |
| 24 November 2026 | Redesigned video inventory as compact knowledge cards with thumbnails, separated hashtag chips, one metadata row, supported actions in an overflow menu, temporary processing toasts, and an expandable Transcript knowledge tab. Added first/latest dates and newest-first weekly pages; Older week loads a missing page through up to three live YouTube refreshes before displaying an error. | Source statements remain distinct from future personal notes. Summary, My Notes, and Version History stay hidden until backed by real APIs. YouTube's recent public feed may not return archive weeks, so durable continuation paging remains future work. | All 47 client tests passed, including weekly ordering and retry cases; the Angular production build passed at 423.55 kB raw with the Sources stylesheet below its 12 kB warning budget. |
| 24 November 2026 | Fixed weekly navigation after an unavailable third week: a failed next-page fetch now disables remote loading only at the oldest loaded page, while the first and second loaded weeks remain navigable in both directions. | Loaded page access is reliable after the three-attempt error. The public-feed archive limitation remains unchanged. | All 48 client tests passed, including the two-loaded-weeks regression; the Angular production build passed at 423.68 kB raw without warnings. |
| 1 December 2026 | Added the automatic transcript review flow. Public YouTube captions are displayed as timestamped draft statements, preload into Review transcript, and keep the video in `needs-review` until approval; unchanged approval preserves language/timestamps, while edits and manual fallback save reviewed text. | Automatic acquisition is limited to public caption tracks. Provider controls, explicit refresh/retry diagnostics, speech-to-text, and timestamp-aware editing remain future work. | All 50 client tests and all 39 server tests passed; the Angular production build passed at 424.87 kB raw without warnings. |
| 21 December 2026 | Displayed richer YouTube source details when available and connected Older week to earlier channel uploads. Loaded weeks remain available when the archive ends. | Unkeyed history depends on the public Atom feed, and very large archives can exceed the keyed scan limit. | All 50 client tests and the Angular production build passed. |
| 21 December 2026 | Connected confirmed channel, playlist and video imports to saved inventories, enabled real recent/history choices and editable saved profiles, and updated deletion copy for shared videos. | Playlist import needs the server key. History imports continue in batches and bulk selection is pending. | All 52 client tests and the Angular production build passed. |
| 21 December 2026 | Replaced the source carousel with three-card pages and a direct page picker. Moved week controls above the video list and added direct jumps by week date. | The week picker lists loaded weeks. Older week continues archive retrieval. | All 53 client tests and the Angular production build passed. |
| 21 December 2026 | Replaced the native week dropdown with a picker that shows five dated rows at most, scrolls through the rest, and closes on selection. | The picker shows loaded weeks. Older week continues archive retrieval. | All 53 client tests and the production build passed. The local browser showed five of 61 weeks and jumped to week 7. |
| 21 December 2026 | Move to review now checks YouTube captions and opens any returned transcript as a timestamped draft for approval. Missing or failed captions leave the manual transcript action available. | Automatic retrieval requires retrievable public captions. | All 53 client tests and the production build passed. |
| 21 December 2026 | Added a video menu shortcut to YouTube's watch-page summary feature. | Summary availability is controlled by YouTube. The Data API has no documented summary endpoint. | All 53 client tests and the production build passed. The local browser verified the selected video's link. |
| 21 December 2026 | Saved pasted and edited transcript text as one verbatim statement and retained formatting when reopening it. Unchanged timed segments keep their timestamps. | The editor supports plain text up to 200,000 characters. | All 53 client tests and the production build passed. |
| 21 December 2026 | Replaced the YouTube shortcut with an in-card editor for pasted summaries. Users can save, edit, or remove the text and read it in the Summary tab. | Automatic import requires a supported YouTube endpoint. | All 54 client tests and the production build passed. Verified the editor in the local browser. |
| 21 December 2026 | Replaced the pasted-summary editor and tab with up to three excerpts generated automatically in the transcript accordion. Transcript edits refresh the summary. | Summaries use excerpts and rely on available transcript text. | All 55 client tests and the production build passed. Verified summary and full transcript together in the local browser. |
| 21 December 2026 | Added Skip video to the card menu, hid skipped cards by default, and added Show skipped and Move to review for recovery. | Skipping is manual and is unavailable during active processing. | All 56 client tests and the production build passed. The local browser showed the action on a processed video. |
| 21 December 2026 | Added Review with separate To review and Skipped tabs, source filters, video thumbnails, transcript approval, skip, and restore. | The queues cover video transcripts. Broader review items and decision history remain future work. | All 59 client tests and the production build passed. The local browser verified source filtering, thumbnails, and the transcript dialog. |
| 21 December 2026 | Replaced fixed Ask suggestion cards with up to four source-based questions that fill the question box on selection. | Suggestions use source metadata. Ask answers still use mock data. | All 61 client tests and the production build passed. Verified the questions and selection in the local browser. |
| 21 December 2026 | Added Quiz to the sidebar with source and topic selection, multiple-choice questions, a score, and answer evidence drawn from the approved transcript. | Each attempt covers one video transcript. Scores are local to the current attempt. | All 64 client tests, the production build, and a full local browser quiz passed. |
| 21 December 2026 | Replaced fill-in-the-blank choices with standalone statements and descriptions so users can choose by meaning. | Short transcripts may have fewer suitable choices. | All 64 client tests, the production build, and the reported question’s browser check passed. |
| 21 December 2026 | Added Take quiz to the Sources menu for processed videos and the Review approval confirmation. Quiz preselects the linked source and video. | The video must still have an approved transcript. Start quiz begins the selected attempt. | All 65 client tests and the production build passed. The local browser followed the Sources shortcut and started the correct quiz. |
| 22 December 2026 | Check answers now saves the attempt through the server and shows the persisted score. Retakes start a separate attempt, and removal warnings cover affected quiz scores. | Quiz shows the current result. Topic history and Life analytics remain future work. | All 66 client tests and the production build passed. |
| 22 December 2026 | Sources video cards show the latest completed quiz percentage beside the transcript version. | The card shows a score only for the selected source and current transcript version. Quiz history and Life analytics remain future work. | All 66 client tests and the production build passed. The local browser confirmed the saved 80% score and the unscored card. |
| 22 December 2026 | Styled the Sources quiz percentage as a bold red, orange, blue, or green badge based on the displayed score. | The badge reflects the latest completed score for the current transcript version. Quiz history remains future work. | All 66 client tests and the production build passed. The browser confirmed the bold blue badge on a saved 80% score. |
| 22 December 2026 | Added the Life thumbnail grid and a separate page for each topic’s quiz analysis. | Life currently covers quiz progress, with missed-question analysis for the latest attempt. Other reflective timelines remain future work. | All 69 client tests and the production build passed. The local browser verified the saved thumbnail, 80% topic analysis, and Retake quiz navigation. |
| 22 December 2026 | Added Tracker to the sidebar with totals, switchable daily charts, and current library status. | Sessions reflect browser visits starting with this release. Tracked content totals reflect retained data. | All 73 client tests and the production build passed. The browser verified chart filters and an unchanged session total after reload. |
| 22 December 2026 | Added the Life Balance donut chart and the ability to add, rename, recolor, and delete dimensions. | Slices are equal and follow creation order. Dimension observations and scoring remain future work. | All 76 client tests and the production build passed. The browser verified chart updates, persistence after reload, and delete confirmation and cancellation. |
| 22 December 2026 | Added an accordion below Life Balance for each saved dimension, keyed by its database ID. | Sections show the ID and editor. Dimension-specific observations remain future work. | All 76 client tests and the production build passed. The browser verified the unique IDs and accordion behavior. |
| 22 December 2026 | Added saved priority ordering for Life Balance slices, legend entries, and dimension accordions. | Priority affects display order. Slices remain equal in size. | All 78 client tests and the production build passed. The browser verified that the saved order survived reload. |
| 22 December 2026 | Added custom goals and saved goal order within each Life dimension accordion. | Frequency is planning text. Completion tracking and scheduling are future work. | All 80 client tests, the production build, and the browser workflow passed. |
| 22 December 2026 | Moved the Dimension ID and Edit dimension to the right of the accordion header. | The dimension name expands one goals panel at a time. | All 80 client tests and the production build passed. The browser verified collapsed editing and keyboard expansion. |
| 22 December 2026 | Connected the chart numbers and legend entries to their accordions, reserved editing for pencils, and displayed saved priority positions as Order IDs. | Chart numbers appear when the chart has up to 24 dimensions. The legend provides navigation for every dimension. | All 80 client tests and the production build passed. The browser verified scrolling, expansion, priority labels, and editing. |
| 22 December 2026 | Added Life dimension descriptions below expanded headers and made them editable through the pencil. | Custom dimensions start with a blank description. The chart and legend show names and numbers. | All 80 client tests and the production build passed. The browser verified placement and editor prefill. |
| 22 December 2026 | Added Wheel of dimensions and Life balance dashboard tabs with reflection check-ins, satisfaction ratings, gaps, history, and weekly recommendations. | Check-ins are started manually. Suggestions link to approved excerpts when matching text is available. | All 82 client tests and the production build passed. An isolated browser check verified saving, reload, historical comparison, and tab navigation. |
| 22 December 2026 | Documented recovery of LENS data from an encrypted Google Drive snapshot on another installation. | Setup and recovery use the server command line. Backup controls in Settings remain future work. | The isolated backup and restore commands recovered the saved test data. |
| 22 December 2026 | Moved the completed quiz grid and topic analyses from Life into Quiz, linked saved results to their analysis, and redirected existing bookmarks. | Grid filters and analysis across repeated misses remain future work. | All 83 client tests and the production build passed. The local browser verified the saved analysis, redirect, and retake. |
| 22 December 2026 | Added the password screen, revealable hint, private route guard, and Sign out. | The owner sets the password and hint locally. Account sign-in reporting and optional inactivity locking remain future work. | All 83 client tests and the build passed. An isolated browser verified the sign-in and sign-out flow. |
| 22 December 2026 | Added starter admin sign-in, the Change password page, and a clickable personal hint question. | The first sign-in requires changing the starter password. The hint serves as a reminder. | All 83 client tests and the build passed. The browser verified changing the password, revealing the saved hint, and re-entering the workspace. |
| 22 December 2026 | Set the new and confirmation password fields to accept 5–15 characters. | Current-password and sign-in fields still accept existing passwords. | All 83 client tests and the production build passed. |
| 22 December 2026 | Added Compare with a searchable source dropdown, selected-source questions, and timestamped context grouped by source. | Compare uses matching transcript excerpts. Conversations and semantic comparison remain future work. | All 84 client tests, the production build, and the isolated browser workflows for a subset and all sources passed. |
| 22 December 2026 | Updated Tracker’s App sessions card and chart to use sign-ins. | Earlier browser visits are shown separately. The session count starts with new logins. | All 82 client tests and the production build passed. The browser verified reload, an extra tab, and a fresh login. |
| 22 December 2026 | Moved Change password and Sign out into the header’s rightmost avatar menu. | The avatar represents the app’s single local owner. | All 83 client tests and the production build passed. The browser verified both account actions. |

## Source documents reconciled

- `LENS_Product_Concept_and_V1_Specification.docx`
- `LENS_Technical_Architecture_V1_final.docx`
- `LENS_Development_Prompts_and_Checkpoint.docx`
- `LENS_Implementation_Progress_Tracker_2026-08-30.docx`
- `LENS_Implementation_Tracker_2026-08-31.docx`

The early architecture proposed possible React choices. The implemented client is Angular 22 with standalone components and Tailwind CSS 4. This document records the implemented stack while retaining the product requirements and interaction goals that still apply.
