#!/bin/sh
# Starts the bot's computer: a screen, a window manager, the way to watch it, and the browser's
# controls. If any part stops, the whole machine stops (Offivelle Bots starts a fresh one).
set -eu

SCREEN="${SCREEN_SIZE:-1280x800}"

# The machine's own door first (door.mjs): the screen and the controls below listen inside the
# machine only, and the door lets in only who brings this start's key.
node /home/bot/door.mjs &

Xvfb :1 -screen 0 "${SCREEN}x24" -nolisten tcp &
# Wait for the screen.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -e /tmp/.X11-unix/X1 ] && break
  sleep 0.3
done
openbox &

# The screen is shared without a password of its own, and only inside this machine: the one way
# to it from outside is the machine's door (port 6080), which asks for the key.
x11vnc -display :1 -forever -shared -nopw -localhost -rfbport 5900 -quiet -bg -o /tmp/x11vnc.log
websockify --web /usr/share/novnc 127.0.0.1:6081 localhost:5900 >/tmp/websockify.log 2>&1 &

# The browser itself, with a window the owner can see. --no-sandbox: this whole machine is the
# box (the browser's own sandbox needs rights a container does not give an ordinary user).
exec npx --no-install @playwright/mcp \
  --browser chromium \
  --executable-path /usr/bin/chromium \
  --no-sandbox \
  --host 127.0.0.1 \
  --port 8932 \
  --allowed-hosts "127.0.0.1:8932,localhost:8932" \
  --user-data-dir /home/bot/profile \
  --output-dir /home/bot/files \
  --viewport-size "$(echo "${SCREEN}" | tr x ,)" \
  --shared-browser-context
