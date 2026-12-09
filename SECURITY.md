# Security

Offivelle Bots runs AI agents on your own computer and lets them use your accounts with your
approval. A mistake here can cost someone their files or their accounts, so security reports
come first.

## Reporting a problem

Please report it privately, not in a public issue:

1. Open this repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Say what you found, how to make it happen, and what an attacker could do with it.

Only the maintainers can read such a report. We read every one, answer as soon as we can, and
tell you what we found and when a fix ships. If you want, the release notes thank you by name.

Please give us a fair chance to fix it before you publish details.

## What counts

Anything that lets someone, or something an agent reads, do what the owner did not allow:

- An agent acting without the approval the app promises (sending, paying, publishing, deleting,
  leaving its folder).
- Text from outside (an email, a web page, a message, a file) steering an agent past those checks.
- A Library tool, program or skill getting out of its safety box, or running code before it is boxed.
- Reaching the app from another device or website without the owner's sign-in.
- The app reading, storing or sending sign-in files, tokens, keys or passwords.
- An update or a Library item accepted without a valid signature or fingerprint.

## What we already know

- **Windows has no safety box yet.** Tools and programs that need the box are shown as
  unavailable there instead of running without it.
- **An owner can give a tool full access.** That is their choice and the app warns first; it is
  not a vulnerability by itself.
- **Agents run with the owner's own AI plan.** What the AI provider does with a conversation is
  covered by that provider's terms, not by this app.

## Versions

Fixes go into the newest release. The app updates itself, so please check that you are on the
newest version before reporting.

More about how the app protects you: <https://offivelle.com/security.html>
