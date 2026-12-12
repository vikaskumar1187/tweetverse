# Tweetverse 1.7.7

A Chrome reading feed for useful posts and threads from the people you follow.

## Install

1. Extract the ZIP, visit `chrome://extensions`, and enable **Developer mode**.
2. Choose **Load unpacked** and select the `tweetverse` folder.
3. Pin Tweetverse, then choose **Open shelf**. Add people by X handle and select **Refresh inbox**.

## Everyday use

| View | Use it for |
| --- | --- |
| Inbox | Manually refresh recent posts by selected accounts. Like a post to put it in My Feed or Skip it to clear the inbox. |
| My Feed | Search posts and notes, filter by author or topic, open the reader, or export the filtered collection. |
| X Bookmarks | Refresh the bookmarks currently rendered on your signed-in X page. Save and Ignore work here too. Use Show skipped and archived to review hidden items again. |
| Skipped and Archive | Recover skipped or archived content. |

Open any individual X post and use the extension popup to save it with the replies or continuations you select. In the shelf reader, **Load visible continuations** collects later rendered posts by the same author as suggestions. Their exact reply relationships are unavailable to this browser capture, so choose the continuations manually through the popup when exact grouping matters.

## Refresh without setup

Open Inbox, leave Source on **Browser**, and click **Refresh inbox**. Grant X site access when prompted. Tweetverse uses the selected account, category, date range, and maximum to collect posts as it scrolls through the timeline. The browser reader stops at your limit, repeated empty batches, or its per-account scroll cap. X may require sign-in. This works without a companion or app token and is limited to what X renders.

The Inbox range also filters the posts already collected. Selecting a longer range does not guarantee that X serves older posts. **See X API setup** explains the optional advanced history requirements.

**Refresh results** shows what each account returned. If X asks for sign-in, use **Sign in to X**, then **Retry failed sources**. Successful sources and previously collected posts are retained. Advanced setup is shown when using the X API refresh or opening X name search. Review X API access and billing before using these options.

## Advanced X API and Series Studio

From the extracted extension directory, run the bundled companion with Node.js 22.13 or newer:

```sh
node companion/server.mjs
```

The companion listens on `127.0.0.1:43127`. It creates its SQLite database at `companion/tweetverse.sqlite` by default. Set `TWEETVERSE_DB` to an absolute path outside the extracted folder if you want a legacy draft database or API cache to carry across updates. Series Studio works without starting the companion.

- **Find accounts.** Use **Search saved** to filter saved handles or **Use handle** to add an exact @handle locally. **Search X API** is a separate opt-in for discovery by name and uses the companion.
- **Optional X API refresh.** Select **X API** as the Inbox source for deeper retrieval. Set `X_APP_BEARER_TOKEN` privately in the companion environment before starting it. Use the app-only bearer token for an X developer app with timeline access and billing configured. X API reads may incur charges. The token stays in the companion process. Choose an Inbox category to refresh only its accounts, or All categories for the combined inbox. Starter accounts are added once: Alex Xu and Arpit Bhayani in System Design, @golang in Go, and Karpathy in AI. In Inbox, choose a person, a category, or both. Fetch public posts supports the latest available posts or a 7-, 30-, 90-, or 365-day window, with a limit of 1–500 posts per account (15 by default, with 30/50/100 presets and a custom option). Results are newest first and subject to X timeline coverage. The companion caches each account/range/limit separately for two minutes. Use Advanced X API setup → Check connection to distinguish a stopped companion from a missing credential.
- **Series.** Filter posts, choose **Add filtered posts** in Series Studio or add individual posts, enter a title and an optional day count, then preview. The day count describes the series. Use the date filter to choose dated posts already in your collection. Reorder entries, add notes, and select replies individually. Each source links to its conversation on X. Save a draft, then open **Saved drafts** to edit, export, or delete it.
- **Personal data.** X Bookmarks still uses your signed-in browser session. Account lists, review choices, saved posts and Series Studio drafts stay in browser extension storage. The optional companion database holds temporary API results and any legacy drafts. Personal login and sync are future work.

## Architecture

- `x-reader.mjs` contains the X DOM adapter and browser refresh. Selector changes live here.
- `catalog.mjs` defines canonical X URLs, search, record merging, and storage helpers.
- `feed.mjs` manages source membership and review state. Writes serialize across extension pages via one Web Lock.
- `capture.mjs` and `shelf.mjs` implement the extension popup and reading workspace.

Records from the prototype keep their IDs and remain readable. The release uses native Chrome Manifest V3 and JavaScript modules with no external runtime packages or model integration. Advanced public refresh uses the bundled Node.js companion.

## Tests

From the extension directory, run `node --test tests/*.test.mjs` with Node.js 22 or newer. The suite covers the manifest, source normalization, thread ordering, concurrent writes, review state, and compatibility with prototype records. The assignment demo doubles as a signed-in Chrome acceptance check.

## Next releases

1. Add editorial account discovery by named technology, with editable account suggestions and their public source links.
2. Add optional LLM relevance ranking after the manual review loop, followed by linked summaries and learning roadmaps.
3. Add private backup and web sync, then blog drafting and explicit publishing.

## Assignment demo

Add a technical account, refresh the inbox, Like one useful post, Skip another, and show the result in My Feed and Skipped. Refresh X Bookmarks, then open a saved thread in the reader. End by showing that tags and notes make the feed searchable. Aim for 60–90 seconds.

## Firefox desktop

The Firefox package targets Firefox 140 or newer on macOS, Windows and Linux. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the Firefox ZIP. This unsigned development build is removed when Firefox restarts. A persistent release requires Mozilla signing.

The Firefox package uses the same feed and storage code as Chrome. Firefox for Android and Firefox for iOS are outside this desktop build.

## Find by topic and organize the inbox

- Open **Find by topic**, type a topic, and choose **Posts and threads**, **Threads**, or **Posts**. This searches text, tags, and notes already in Tweetverse. Results matched inside a collected thread show an excerpt. Ignored and archived items remain available through their own views.
- In **Organize**, select **Account categories** or **Post topics**. Create, rename, or delete branches with up to eight levels. Assign multiple categories to an account using commas, with a full path such as `Go → Concurrency` for a subcategory.
- On a post, open **Topics and note** to add an existing topic from the dropdown or create a new topic under an optional parent. New topics are reusable across posts in this browser. To build a draft, filter by topic and choose **Build reading series**. Arrange the posts, add day labels and notes, then preview, save, or export Markdown.
- In **Inbox**, a parent category includes accounts assigned to its children. A subcategory refresh includes its accounts and accounts in its descendants. Latest visible refresh uses X in your browser. Local topic search and tagging work independently.

## Test the build

1. Install it in a test browser profile. Open **Find by topic**, save a link using the sidebar, and confirm topic search can find that saved item.
2. Add the saved link to Series Studio. Enter a title, add a note, and preview. Save, reopen, edit, and delete a disposable draft without starting the companion. These steps require no X credential.
3. With a separately configured app credential, test account lookup and Inbox refresh. Use a test X account for bookmarks and browser capture when checking those paths.

The app credential belongs in the companion's environment. Access to the companion is local to this machine. The browser profile controls access to local drafts. On POSIX the companion restricts the legacy database file to its owner. The archive excludes local databases, exports, and environment files. Exported notes and bookmark records can contain private material if you choose to include them.

## Rich posts
Refresh existing accounts to enrich older text-only cards. Inbox and the reader show links, avatars, images and video previews when X exposes them. Show more opens the reader and tries the original post for fuller text. View on X is available for the original, unavailable media and video playback.

## Extension-only workflows

Use **Use handle** for a known X handle, and **Search by name** for the optional X API lookup. You can organize accounts and previously collected posts, and create, save, edit, or export Series Studio drafts without X sign-in or a companion. Drafts are saved in local browser storage for this extension. Use **Saved drafts → Import old companion drafts** once to copy drafts from a previous companion database. It does not overwrite local copies or delete the originals.

Live refresh depends on what X displays in your browser. The companion is used for X API account discovery and historical fetching, or to import legacy drafts.
