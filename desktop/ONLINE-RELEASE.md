# Windows Portable 0.7.8

The installed Windows app opens https://reylumi.com/pos/portable and has two update paths.

- POS code and interface revisions download automatically in the background. A complete native offline generation is verified by byte count, SHA256 and deployment identity before atomic publication. The loaded page changes only when the checkout is empty, no business operation or dialog is active, and the user is idle. Offline, failed downloads and partial generations retain the current working version.
- The Windows app update button discovers, downloads, verifies and launches the newer installer, then reopens the app. It preserves the Windows profile and saved tickets. Pending synchronization or an operation that cannot safely save blocks installation with a retry message. Discovery alone never installs a binary. Windows elevation prompts remain under Windows control.

The existing Online distribution channel and its signing policy are unchanged. Build with npm run dist:online. Installers remain versioned GitHub release assets. Production WINDOWS_POS_DOWNLOAD_URL, WINDOWS_POS_DOWNLOAD_VERSION, WINDOWS_POS_DOWNLOAD_SHA512 and WINDOWS_POS_DOWNLOAD_SIZE select the published installer and feed.

Version 0.7.8 adds the native prepareUpdate bridge used for automatic POS generations. Earlier hosts remain usable with the new web UI and can upgrade through the existing Windows app update button.
