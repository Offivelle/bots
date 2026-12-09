# What is inside the bot's computer

The image is built from this folder's `Dockerfile`. Everything in it is free software, taken
unchanged from Debian 12 ("bookworm") and from npm. Nothing in it was written by Offivelle
except `start.sh`.

| Part | What it is for | Licence | From |
|---|---|---|---|
| Debian base system | the operating system | various free licences (see `/usr/share/doc/*/copyright` in the image) | debian.org |
| Xvfb (X.Org) | the screen that nobody has to plug in | MIT/X11 | Debian `xvfb` |
| Openbox | puts windows on that screen | GPL-2.0-or-later | Debian `openbox` |
| x11vnc | shares the screen | GPL-2.0-or-later | Debian `x11vnc` |
| noVNC | shows the screen in a browser tab | MPL-2.0 | Debian `novnc` |
| websockify | carries the screen to that tab | LGPL-3.0 | Debian `websockify` |
| Chromium | the browser the bot uses | BSD-3-Clause and others | Debian `chromium` |
| Noto and Liberation fonts | text in every language | OFL-1.1 | Debian `fonts-noto-*`, `fonts-liberation` |
| Node.js 22, npm | run the browser's controls | MIT, Artistic-2.0 | the official `node:22-bookworm-slim` image (nodejs.org) |
| Playwright MCP | the browser's controls for the bot | Apache-2.0 | npm `@playwright/mcp` |
| dumb-init | starts and stops the parts cleanly | MIT | Debian `dumb-init` |

The GPL and LGPL parts are separate programs that are only started, not changed or linked into
anything of Offivelle's. Their source code is Debian's: `apt-get source <package>` inside the
image's Debian release, or https://sources.debian.org.
