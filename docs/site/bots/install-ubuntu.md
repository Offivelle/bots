# Install Offivelle Bots on Ubuntu

How to install Offivelle Bots on Ubuntu (and what to use on other Linux desktops).

## What you need

- Ubuntu 24.04 or later.
- Other Linux desktops: use the AppImage (below).
- There are files for normal PCs (Intel or AMD processor) and for ARM computers.

## Install the .deb (recommended)

The `.deb` file is the recommended download for Ubuntu.

1. Open the [Download](/download.html) page and press **Download** under "Ubuntu (.deb)". ARM computers have their own link.
2. Open the downloaded file and choose **Install**.

Or in a terminal (the text window), from the folder where the file is:

```sh
sudo apt install ./Offivelle-Bots-linux-amd64.deb
```

The `.deb` also installs bubblewrap, a small program that makes the safety box for extra tools from the Library.

## Use the AppImage instead

An AppImage is one file that runs as it is. It suits other Linux desktops.

On Ubuntu 24.04 and later an AppImage needs a system library (FUSE 2) that Ubuntu no longer installs by itself. If the AppImage does not open, run this first:

```sh
sudo apt install libfuse2t64
```

Then make the file runnable (right-click, Properties, "Allow executing as a program") and open it.

## The safety box

Extra tools from the Library run only inside a closed box, so they cannot read your logins or change files you did not choose. If the box is missing or blocked, the Library says so at the top, and those tools stay off. The fixes are on [Help](/help.html): look for "The Library says this computer has no safety box".

## Closing the window

Closing the window does not stop your team. The app keeps running and has an icon near the clock. The first time you close the window, a notification says so. To quit, use **Quit** in the icon's menu.

## Next

The [first-run setup](first-run-setup.html) opens the first time. It has eight steps.
