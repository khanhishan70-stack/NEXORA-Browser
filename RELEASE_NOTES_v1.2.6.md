# NEXORA Browser v1.2.6

Released 2026-12-17 · Windows 10/11, 64-bit · Portable ZIP, no Python and no API key needed.

## What's new

- 🎨 **Coloured Settings sections.** Every section in Settings now has its own highlight colour, so you can find a setting at a glance. The quick-jump chips on the Settings page use the same colours.
- 💬 **LeetCode Assistant answers look right.** Chat answers now render Markdown tables, HTML tables, lists, headings and code blocks correctly. Tables scroll sideways instead of squeezing text into broken columns.
- ⚡ **LeetCode Assistant replies no longer stop in the middle.** The Groq chat helper now has timeouts, retries for rate limits and network errors, a larger answer limit, a continuation step for long answers, and a watchdog that restarts it if it stops. The Ask button locks while a reply is on the way, so double-sends cannot happen.
- 🧹 **Removed the NEXORA Account cloud sign-in.** The local Account Manager (saved logins and passwords) is still there.
- 🧹 **Removed the 3D experience effect** and its Visual Effects setting.
- 🔄 **Updates refresh the AI backend helpers too.** After an in-app update, NEXORA syncs its LeetCode chat helper into the AI backend on the next launch, so updated installs get the same fixes as a fresh download.

## Updating from v1.2.5 or older

1. Open NEXORA Browser and wait for the update popup. It checks again on every launch.
2. Click **Download update**, then click **Restart to update**.
3. NEXORA closes, installs the new files and opens again by itself.

Your tabs, history, accounts, `.env` keys, vault and chats stay untouched.

## Install (new users)

1. Download `NEXORA_Browser_v1.2.6_20261217_0227.zip` from the releases page.
2. Extract it and open the `NEXORA Browser` folder.
3. Double-click `launch.bat`.
