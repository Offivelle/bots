---
name: page-check
description: Check a web page you made before telling the owner it is ready. Use after writing or changing any HTML page, landing page or small website, and before saying "done".
---

# Page check

A page is not ready because its files exist. Go through this list and fix what fails.
Report honestly what you could not check.

## It opens and holds together

- Every file the page names exists: style sheets, scripts, pictures, the other pages.
  Check each `href` and `src` against the files in the folder.
- Links between pages go both ways where a visitor would expect it (home ↔ menu ↔ contact).
- No placeholder text is left: "Lorem ipsum", "TODO", "Your text here", "example.com".

## A visitor understands it

- The headline says what this is and for whom, in the visitor's words.
- The one thing you want them to do (order, write, call) is visible without scrolling far.
- Prices, opening hours, addresses and names are real, taken from what the owner gave you.
  If you had to invent any, list them for the owner as invented.

## It works on a phone and for everyone

- The page has `<meta name="viewport" content="width=device-width, initial-scale=1">`.
- Text is at least 16px; nothing needs sideways scrolling at 360px width.
- Every picture has an `alt` text that says what it shows (or `alt=""` if it is decoration).
- Text and background differ clearly (dark on light or light on dark, not grey on grey).
- Every form field has a visible label.

## Forms and anything that sends

- Say plainly whether a form really sends anything. A form with no place to send to is a
  picture of a form: tell the owner what is still needed to make it work.
- Never put a key, password or private address into a page.

## Tell the owner

In a few plain sentences: what the page is, where the files are, what you invented,
what does not work yet, and what you could not check (for example: "I have not looked
at it in a browser").
