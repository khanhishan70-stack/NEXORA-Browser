# NEXORA Browser — THE WEB, REIMAGINED.

A modern desktop browsing experience designed for speed, productivity, customization, and AI-powered workflows.

🌐 **Live website:** https://khanhishan70-stack.github.io/NEXORA-Browser/

## ⬇️ Download NEXORA here

**Latest: v1.2.6 — Windows x64 (327 MB, portable ZIP)**

👉 **[Download NEXORA Browser v1.2.6](https://github.com/khanhishan70-stack/NEXORA-Browser/releases/tag/v1.2.6)**

Or pick any version: **[All releases](https://github.com/khanhishan70-stack/NEXORA-Browser/releases)**

1. Extract the ZIP anywhere
2. Open the `NEXORA Browser` folder
3. Double-click **launch.bat**
4. Done — browse. Updates announce themselves inside the browser.

> Download NEXORA only from the official links above. Never trust third-party installers.

**Already on v1.2.5 or older?** Keep NEXORA open and wait for the update popup (it checks on every launch), then click **Download update** → **Restart to update**. NEXORA closes, installs the new files and opens again by itself. Your tabs, history, accounts, `.env` keys and chats stay untouched. See [RELEASE_NOTES_v1.2.6.md](RELEASE_NOTES_v1.2.6.md) for the full list.

## ✨ What's new in v1.2.6

- 🎨 **Coloured Settings sections** — every section has its own highlight colour, so settings are easy to find. Quick-jump chips match.
- 💬 **LeetCode Assistant answers look right** — tables, lists, headings and code blocks render cleanly in the Chat tab and floating window.
- ⚡ **LeetCode Assistant replies no longer stop** — timeouts, rate-limit retries, larger answers, a continuation step and an auto-restart for the local chat helper.
- 🧹 **Cleanup** — removed the NEXORA Account cloud sign-in (local Account Manager stays) and the 3D experience effect.
- 🔄 **Updates refresh AI backend helpers** — updated installs get the same LeetCode chat helper as a fresh download.

## ✨ What's inside

- 🗂️ Vertical tabs + Stage Manager-style live preview fan
- ✨ ESTA AI assistant side panel (summaries, code help, offline chat)
- 🕓 Full-page history with password lock
- 🎥 1-click camera / mic / screen-share for calls
- ▶️ YouTube saver (360p → 4K + MP3), ⬇️ download manager, 📄 pic-to-PDF
- 🛡️ Ad & tracker shields + AI phishing checks
- 🧰 Toolbox rail: translator, volume boost, voice, Pomodoro, LeetCode tutor, video editor
- 🔄 Chrome-style auto-updates with one-click install

![NEXORA home](website/assets/screenshots/nexora-home.png)
![ESTA assistant](website/assets/screenshots/nexora-esta.png)
![YouTube saver](website/assets/screenshots/nexora-yt.png)

## 🖥️ Requirements

- Windows 10/11, 64-bit
- No Python and no API key needed for the bundled AI backend.

## 🛠️ Run from source (developers)

```bat
open-browser.bat
```

Needs Node.js + the `electron/` dependencies (`npm install` inside `electron/`), and Python 3.13 with the backend requirements for AI features (see `ai UI Design/backend/requirements.txt`).

## 🔒 Security

Found a vulnerability? Open a GitHub issue marked **security** and we'll respond fast. Never commit API keys or personal data — use `.env` files (see `.env.example` templates).
