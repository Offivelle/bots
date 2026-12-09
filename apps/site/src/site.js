// Offivelle Bots' website: show the download that fits the visitor's device. Everything happens in
// the visitor's browser — nothing is sent anywhere, no cookies. Without this script every choice
// stays visible, so the page still works.

/** mac | windows | linux | phone | other */
function systemOf() {
  const ua = navigator.userAgent;
  // iPads say "Macintosh" but have a touch screen.
  if (/iPhone|iPod|Android/.test(ua) || (/Macintosh|iPad/.test(ua) && navigator.maxTouchPoints > 1))
    return 'phone';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Windows/.test(ua)) return 'windows';
  if (/Linux|X11|CrOS/.test(ua)) return 'linux';
  return 'other';
}

/** The graphics card's name: "Apple M…"/"Apple GPU" on Apple silicon, Intel/AMD on Intel Macs. */
function chipFromGraphics() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return undefined;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    if (/Apple (M\d|GPU)/i.test(name)) return 'arm';
    if (/Intel|AMD|Radeon|NVIDIA/i.test(name)) return 'x86';
  } catch {
    // no WebGL: unknown
  }
  return undefined;
}

/** arm | x86 | undefined (unknown) */
async function macChip() {
  try {
    const data = navigator.userAgentData;
    if (data?.getHighEntropyValues) {
      const { architecture } = await data.getHighEntropyValues(['architecture']);
      if (architecture === 'arm' || architecture === 'x86') return architecture;
    }
  } catch {
    // not available
  }
  return chipFromGraphics();
}

/** Whether there is a download for this system yet (the page's head says which exist). */
function ready(system) {
  const listed = document.querySelector('meta[name="offivelle-systems"]')?.getAttribute('content') ?? 'mac';
  return listed.split(' ').includes(system);
}

/** Marks the card that fits this computer: first in its row, the gold button, a line above it. */
function markMine(mine, words) {
  mine.parentElement.prepend(mine);
  for (const card of mine.parentElement.querySelectorAll('.download')) {
    card.querySelector('.btn')?.classList.toggle('gold', card === mine);
    card.classList.toggle('mine', card === mine);
  }
  const note = document.createElement('p');
  note.className = 'this-mac';
  note.textContent = words;
  mine.prepend(note);
}

async function fitDownloads() {
  const system = systemOf();
  for (const note of document.querySelectorAll('[data-for]'))
    note.hidden = note.getAttribute('data-for') !== system;
  // The visitor's own system first; the others stay below it.
  const own = document.querySelector(`.system[data-system="${system}"]`);
  if (own) {
    own.parentElement.prepend(own);
    own.classList.add('own');
  }
  if (system !== 'mac' && system !== 'linux') return;
  // Which processor: Apple silicon or Intel on a Mac, ARM or Intel/AMD on Linux.
  const chip = await macChip();
  const mine = chip && own?.querySelector(`.download[data-arch="${chip}"]`);
  if (mine && system === 'mac') markMine(mine, 'This is your Mac');
}

/** The hero button says what fits this visitor. */
function fitHeroButtons() {
  const system = systemOf();
  const labels = {
    windows: ready('windows') ? 'Download for Windows — free' : 'Windows is coming — see options',
    linux: ready('linux') ? 'Download for Ubuntu — free' : 'Ubuntu is coming — see options',
    phone: 'Get it for your computer',
  };
  const label = labels[system];
  if (!label) return;
  for (const b of document.querySelectorAll('[data-cta]')) b.textContent = label;
}

function copyButtons() {
  for (const button of document.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', async () => {
      const text = button.parentElement.querySelector('[data-command]')?.textContent?.trim() ?? '';
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = 'Copied';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(button.parentElement.querySelector('[data-command]'));
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
        button.textContent = 'Press ⌘C';
      }
      setTimeout(() => {
        button.textContent = 'Copy';
      }, 2000);
    });
  }
  for (const button of document.querySelectorAll('[data-share]')) {
    button.addEventListener('click', async () => {
      const url = document.querySelector('[data-link]')?.textContent?.trim() ?? location.href;
      try {
        if (navigator.share) await navigator.share({ title: 'Offivelle Bots', url });
        else {
          await navigator.clipboard.writeText(url);
          button.textContent = 'Link copied';
        }
      } catch {
        // the visitor closed the share sheet
      }
    });
  }
}

fitHeroButtons();
copyButtons();
void fitDownloads();
