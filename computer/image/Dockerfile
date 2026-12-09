# The bot's computer: a small Linux machine with a screen and one real browser.
#
# What is inside, and under which licence, is listed in NOTICE.md next to this file.
# Offivelle Bots starts one of these per bot (apps/daemon/src/computer/), with nothing of the
# owner's computer in it: no files, no logins. Two doors lead in, both published on the owner's
# 127.0.0.1 only:
#   6080  the screen, to watch (and to take over) in a browser tab      (noVNC over websockify)
#   8931  the browser's controls for the bot                            (Playwright MCP)
# Both answer only to who brings the key made for this start (door.mjs, BOX_KEY).
#
# Releases pin this base image and the browser tool by digest and version.
# The official Node.js image on Debian bookworm: the browser tool needs Node 20 or newer, and
# Debian's own package is Node 18 (found in the first real build, 2026-11-29).
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    DISPLAY=:1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      xvfb openbox x11vnc novnc websockify \
      chromium fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
      ca-certificates dumb-init \
 && rm -rf /var/lib/apt/lists/*

# The browser's controls (Microsoft's Playwright MCP, Apache-2.0), the version the app is tested with.
ARG PLAYWRIGHT_MCP=0.0.83
RUN npm install --global --ignore-scripts --no-audit --no-fund "@playwright/mcp@${PLAYWRIGHT_MCP}" \
 && npm cache clean --force

# An ordinary user: nothing in here runs as root.
# (The Node image's own ordinary user, uid 1000, renamed.)
RUN usermod --login bot --home /home/bot --move-home --shell /bin/sh node \
 && groupmod --new-name bot node \
 && mkdir -p /home/bot/profile /home/bot/files \
 && chown -R bot:bot /home/bot
COPY --chown=bot:bot start.sh door.mjs /home/bot/
RUN chmod 0755 /home/bot/start.sh

USER bot
WORKDIR /home/bot/files
EXPOSE 6080 8931
ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["/home/bot/start.sh"]
