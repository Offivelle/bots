# Connectors: email setup guide (IMAP / SMTP / app passwords)

_Omar, Tech Lead · 2026-10-06 · task-e8da2c · research only, no accounts used._

Every fact below links to an official page, or is marked **UNVERIFIED**.
"Verified" means I read the official page on 2026-10-06.

## Summary

| Provider | IMAP | SMTP | App password works in 2026? | Verified |
|---|---|---|---|---|
| Gmail (personal) | imap.gmail.com : 993, SSL/TLS | smtp.gmail.com : 465 SSL/TLS or 587 STARTTLS | **Yes**, needs 2-Step Verification. Google prefers OAuth ("Sign in with Google") | Yes |
| Google Workspace (work Gmail) | same as Gmail | same as Gmail | **Maybe.** Password-only sign-in ended; OAuth required. App passwords only if the admin allows them | Partly |
| iCloud Mail | imap.mail.me.com : 993, SSL/TLS | smtp.mail.me.com : 587, STARTTLS | **Yes** (app-specific password), needs two-factor auth | Yes |
| Outlook.com / Hotmail / Live (personal) | outlook.office365.com : 993, SSL/TLS | smtp-mail.outlook.com : 587, STARTTLS | **No.** Basic auth (incl. app passwords) ended 16 Sep 2024. OAuth2 only | Yes |
| Microsoft 365 (work/school) | outlook.office365.com : 993, SSL/TLS | smtp.office365.com : 587, STARTTLS | **No for IMAP** (basic auth off in all tenants). SMTP basic auth still possible until admins lose it; off by default end of Dec 2026. Use OAuth2 | Yes (timeline partly) |
| Yahoo Mail | imap.mail.yahoo.com : 993, SSL/TLS | smtp.mail.yahoo.com : 465 or 587, SSL | **Yes** | Yes |
| Fastmail | imap.fastmail.com : 993, SSL/TLS | smtp.fastmail.com : 465 SSL/TLS or 587 STARTTLS | **Yes — required.** Normal password never works | Yes |
| Proton Mail (Bridge) | 127.0.0.1 : 1143 (local Bridge) | 127.0.0.1 : 1025 (local Bridge) | **No app password.** Bridge makes its own password. Paid plan only | Ports yes; host and TLS mode UNVERIFIED |
| Zoho Mail (personal) | imap.zoho.com : 993, SSL | smtp.zoho.com : 465 SSL or 587 TLS | **Yes** (application-specific password). Not on the free plan: no IMAP | Yes (US hosts) |
| Zoho Mail (own domain) | imappro.zoho.com : 993, SSL | smtppro.zoho.com : 465 SSL or 587 TLS | **Yes** | Yes (US hosts) |
| Any other provider | usually port 993 SSL/TLS | usually 465 SSL/TLS or 587 STARTTLS | Ask the provider | Standards only |

**The short version for the product:**
- App passwords work for Gmail, iCloud, Yahoo, Fastmail and Zoho.
- Microsoft (personal and work) needs OAuth2. There is no app-password path for reading mail.
- Proton needs the Bridge app running on the owner's computer, on a paid plan.

---

## 1. Gmail (personal Google account)

**(a) Servers** — from Google's developer page [IMAP, POP, and SMTP](https://developers.google.com/workspace/gmail/imap/imap-smtp):
- IMAP: `imap.gmail.com`, port 993, SSL required.
- SMTP: `smtp.gmail.com`, port 465 (SSL) or 587 (STARTTLS).
- Username: the full Gmail address.
- Gmail supports the SASL XOAUTH2 method for OAuth sign-in (same page).
- IMAP is always on since January 2025. There is no switch to turn it on any more. ([Gmail help: add Gmail to another email client](https://support.google.com/mail/answer/7126229?hl=en))

**(b) App password: yes, with limits** — [Sign in with app passwords](https://support.google.com/accounts/answer/185833?hl=en)
- Needs 2-Step Verification turned on.
- Not available if: 2-Step Verification uses only security keys; the account is a work, school or other organization account; or the account has Advanced Protection.
- Google says app passwords "aren't recommended and are unnecessary in most cases". It prefers "Sign in with Google".
- Google revokes all app passwords when the account password changes.

Steps:
1. Turn on 2-Step Verification.
2. Open https://myaccount.google.com/apppasswords (sign in if asked).
3. Enter a name for the app, create the password.
4. Copy the 16-character password. Use it in place of the normal password for IMAP and SMTP.

**(c) Status:** Gmail no longer accepts the normal Google password from third-party apps. Use OAuth or an app password. ([Gmail help 7126229](https://support.google.com/mail/answer/7126229?hl=en))

## 2. Google Workspace (work Gmail)

- Same servers as Gmail.
- Since 1 May 2025, Workspace accounts no longer allow apps that sign in with only a username and password. OAuth is required. ([Control access to less secure apps](https://knowledge.workspace.google.com/admin/apps/control-access-to-less-secure-apps))
- The same page says devices using SMTP, IMAP or POP can "use OAuth or create an app password". So app passwords can still work.
- But Google's app password page says the option is missing when "you're logged into a work, school, or another organization account". ([185833](https://support.google.com/accounts/answer/185833?hl=en))
- **UNVERIFIED:** exactly which admin setting decides this. Treat Workspace as "OAuth first; app password only if your admin allows it".

## 3. iCloud Mail

**(a) Servers** — [iCloud Mail server settings for other email client apps](https://support.apple.com/en-us/102525)
- IMAP: `imap.mail.me.com`, port 993, SSL required ("if you see an error… try TLS").
- Username for IMAP: the name part of the address (e.g. `johnappleseed`). Try the full address if that fails.
- SMTP: `smtp.mail.me.com`, port 587, SSL required ("try TLS or STARTTLS instead" if it fails), authentication required.
- Username for SMTP: the full address (e.g. `johnappleseed@icloud.com`).
- iCloud Mail has no POP.
- Note: Apple writes "SSL" for port 587. In practice port 587 means STARTTLS. Our client should try STARTTLS on 587. (This is my reading, based on Apple's own fallback note.)

**(b) App-specific password: yes** — [Sign in to apps with your Apple Account using app-specific passwords](https://support.apple.com/en-us/102654)
- Needs two-factor authentication on the Apple Account.
- Up to 25 active app-specific passwords.

Steps:
1. Sign in at https://account.apple.com.
2. In **Sign-In and Security**, select **App-Specific Passwords**.
3. Select **Generate an app-specific password** and follow the steps.
4. Use the same password for IMAP and SMTP.

**(c)** No retirement announced (none found on Apple's pages).

## 4. Outlook.com, Hotmail, Live (personal Microsoft account)

**(a) Servers** — [POP, IMAP, and SMTP settings for Outlook.com](https://support.microsoft.com/office/pop-imap-and-smtp-settings-8361e398-8af4-4e97-b147-6c6c4ac95353)
- IMAP: `outlook.office365.com`, port 993, SSL/TLS, OAuth2/Modern Auth.
- SMTP: `smtp-mail.outlook.com`, port 587, STARTTLS, OAuth2/Modern Auth.
- "Outlook.com requires the use of Modern Auth / OAuth2."
- POP and IMAP are off by default. Turn on in Outlook.com: Settings → Mail → Forwarding and IMAP.

**(b) App password: no, not for mail.**
- Microsoft: from **16 September 2024**, "Basic Authentication no longer available to access any Outlook account". ([Modern Authentication methods now needed…](https://support.microsoft.com/en-us/office/modern-authentication-methods-now-needed-to-continue-syncing-outlook-email-in-non-microsoft-email-apps-c5d65390-9676-4763-b41f-d7986499a90d))
- An app password is a form of basic auth. Microsoft Learn says the end of basic auth "also prevents the use of app passwords with apps that don't support two-step verification". ([Deprecation of Basic authentication in Exchange Online](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online)) — that page is about Exchange Online, but Outlook.com runs on the same rule since Sep 2024.
- Supporting, not official: a Microsoft Q&A answer (Sep 2024) says app passwords no longer work for Outlook.com SMTP. ([Q&A thread](https://learn.microsoft.com/en-us/answers/questions/bb288a34-fa3a-4308-9aad-04579d55e556/app-passwords-following-basic-authentication-being?forum=outlook_com-all))
- **Conflict to know about:** the Outlook.com settings page still has an old line saying "you may need an app password". It also says OAuth2 is required. Trust the OAuth2 rule.
- Microsoft account app passwords still exist for other old apps and devices ([Using app passwords…](https://support.microsoft.com/en-us/account-billing/using-app-passwords-with-apps-that-don-t-support-two-step-verification-5896ed9b-4263-e681-128a-a6f2979a7944)). Do not tell owners to use them for email.

**(c) Alternative:** OAuth2 with SASL XOAUTH2. Microsoft confirms OAuth2 for IMAP, POP and SMTP works for "both Microsoft 365 … and Outlook.com users". Scopes: `https://outlook.office.com/IMAP.AccessAsUser.All` and `https://outlook.office.com/SMTP.Send`, plus `offline_access`. The app must be registered with Microsoft Entra. ([Authenticate an IMAP, POP or SMTP connection using OAuth](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth))

## 5. Microsoft 365 / Exchange Online (work or school)

**(a) Servers**
- IMAP: `outlook.office365.com`, 993, SSL/TLS (same settings page as Outlook.com, linked from the OAuth page above).
- SMTP: `smtp.office365.com`, port 587 (recommended), STARTTLS with TLS 1.2 or 1.3. Port 465 is not supported for this. ([Set up a device or app to send email using Microsoft 365](https://learn.microsoft.com/en-us/exchange/mail-flow-best-practices/how-to-set-up-a-multifunction-device-or-application-to-send-email-using-microsoft-365-or-office-365))
- SMTP AUTH is off for organizations created after January 2020. An admin can turn it on per mailbox. With "security defaults" on, it is off. ([Enable or disable SMTP AUTH in Exchange Online](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission))

**(b) App password: no for IMAP; do not rely on it for SMTP.**
- "Basic authentication is now disabled in all tenants" for IMAP, POP, EWS, EAS and more. No one can re-enable it. ([Deprecation of Basic authentication](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online), updated July 2026)
- SMTP AUTH with basic auth is still available today but is being retired. The same page points to Microsoft's updated timeline: [Updated Exchange Online SMTP AUTH Basic Authentication Deprecation Timeline](https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835).
- **Partly UNVERIFIED:** that blog page did not load for me. Search results quoting it say: unchanged until December 2026; **off by default for existing tenants at the end of December 2026** (admins can turn it back on); unavailable by default for new tenants after that; a final removal date to be announced in the second half of 2027.
- Work-account app passwords exist ([Create app passwords for your work or school account](https://support.microsoft.com/account-billing/create-app-passwords-for-your-work-or-school-account-d8bc744a-ce3f-4d4d-89c9-eb38ab9d4137)), but they are basic auth, so they will not work for IMAP.

**(c) Alternative:** OAuth2 (same scopes and page as Outlook.com). The org's admin may need to consent to the app. Microsoft Graph `sendMail` is another option for sending.

## 6. Yahoo Mail

**(a) Servers** — [IMAP server settings for Yahoo Mail](https://help.yahoo.com/kb/SLN4075.html)
- IMAP: `imap.mail.yahoo.com`, port 993, SSL required.
- SMTP: `smtp.mail.yahoo.com`, port 465 or 587, SSL required, authentication required.
- Username: the full email address. Password: an app password.

**(b) App password: yes** — [Generate and manage 3rd-party app passwords](https://help.yahoo.com/kb/sln15241.html)
1. Sign in to the Yahoo **Account Security** page.
2. Under **External connections**, click **Create app password**.
3. Enter the app's name.
4. Click **Generate password**, copy it, click **Done**.

Notes from the same page:
- Use a browser you have used to sign in to Yahoo for several days in a row. Avoid Incognito.
- App passwords stay active after a password change. Delete them to revoke.
- **UNVERIFIED:** whether 2-step verification is required first. The official page does not say.

**(c)** No retirement found.

## 7. Fastmail

**(a) Servers**
- IMAP: `imap.fastmail.com`, 993, SSL/TLS.
- SMTP: `smtp.fastmail.com`, 465 (SSL/TLS) or 587 (STARTTLS).
- Username: the full Fastmail address.
- Source: [Fastmail: IMAP, POP, and SMTP](https://www.fastmail.help/hc/en-us/articles/1500000279921) and [Fastmail: server names and ports](https://www.fastmail.help/hc/en-us/articles/1500000278342) (the second page lists only 465, with "SSL/TLS, not STARTTLS"; use 465 as the safe default).
- If ports are blocked: `imaps-proxy.fastmail.com` and `smtps-proxy.fastmail.com` accept other ports (same page).

**(b) App password: yes, and required** — [Fastmail: App passwords](https://www.fastmail.help/hc/en-us/articles/360058752854)
- "All connections over IMAP, POP, and SMTP need their own app password." The normal password fails.

Steps:
1. Fastmail web → **Settings → Privacy & Security**.
2. **Connected apps & API tokens** → **Manage app passwords and access**.
3. **New app password**, pick a name.
4. Choose access: **Mail, Contacts & Calendars** (IMAP/POP/SMTP, CardDAV, CalDAV).
5. **Generate password**.

**(c)** No retirement.

## 8. Proton Mail (via Proton Mail Bridge)

**(a) Servers** — Proton has no public IMAP/SMTP server for normal mail. The **Bridge** app runs on the owner's computer and serves IMAP and SMTP locally.
- Bridge needs a **paid** Proton Mail plan. Runs on macOS, Windows, Linux. No POP. ([IMAP, SMTP, and POP3 setup](https://proton.me/support/imap-smtp-and-pop3-setup))
- Default ports: **IMAP 1143, SMTP 1025**. Change in Bridge: Settings → Advanced settings → Default ports → Change. ([Port already occupied error](https://proton.me/support/port-already-occupied-error))
- Host `127.0.0.1`: **UNVERIFIED** on an official page I could read. Bridge shows the exact host, ports and security mode under **Mailbox details**. ([Bridge with Thunderbird](https://proton.me/support/protonmail-bridge-clients-windows-thunderbird))
- Security mode: **UNVERIFIED.** Community posts say STARTTLS by default with an SSL option in newer Bridge versions. Read it from Mailbox details.
- Bridge uses a self-signed local certificate. Clients must trust it by hand (Thunderbird guide above). Our client must handle this.

**(b) App password: not used.** Use the password shown in Bridge **Mailbox details**, not the Proton account password (Thunderbird guide above).

**(c)** Business plans can also use SMTP submission for apps and devices (mentioned on the setup page). Host, port and token steps: **UNVERIFIED.**

## 9. Zoho Mail

**(a) Servers** — [Zoho Mail: Access via IMAP](https://www.zoho.com/mail/help/imap-access.html)
- Personal accounts: IMAP `imap.zoho.com` 993 SSL; SMTP `smtp.zoho.com` 465 SSL or 587 TLS.
- Own-domain (organization) accounts: IMAP `imappro.zoho.com` 993 SSL; SMTP `smtppro.zoho.com` 465 SSL or 587 TLS.
- Turn on IMAP: Settings → Mail Accounts → primary address → **IMAP Access** checkbox.
- Hosts depend on the data center. Zoho says the exact values are in the account under **Server Configuration Details**.
- **UNVERIFIED:** non-US hosts (e.g. `imap.zoho.eu`, `imappro.zoho.eu`). These come from Zoho community posts, not help pages.
- The **Forever Free** plan has no IMAP/POP/ActiveSync. ([Zoho Mail pricing](https://www.zoho.com/mail/zohomail-pricing.html)) Which paid plans include IMAP: **UNVERIFIED** (pricing page was unclear when read).

**(b) Application-specific password: yes** — [Zoho Accounts: Application Specific Passwords](https://help.zoho.com/portal/en/kb/articles/mfa-application-specific-passwords)
- Required when MFA is on. Zoho recommends them even without MFA. Also needed for SAML or Google/Facebook sign-in accounts (IMAP help page above).
1. Sign in to Zoho Accounts.
2. Click **Security**.
3. **Application Specific Passwords** → **Generate New Password**.
4. Enter an app name, click **Generate**.
5. Copy it now; it is not shown again.

**(c)** No retirement found.

## 10. Any other provider

1. Look for the provider's own help page "IMAP settings" or "email client setup". Use only that page.
2. Common defaults (standard, not a promise): IMAP on **993** with TLS from the start; sending on **465** (TLS from the start) or **587** (STARTTLS). The standard recommends implicit TLS and says clients should support both 465 and 587. ([RFC 8314](https://www.rfc-editor.org/rfc/rfc8314))
3. Some domains publish their servers in DNS SRV records (`_imaps._tcp`, `_submission._tcp`). ([RFC 6186](https://www.rfc-editor.org/rfc/rfc6186)) The connector can try these as a hint, then ask the owner to confirm.
4. If the provider offers app passwords, use one. Never store the main account password if an app password or OAuth exists.
5. Never connect without TLS.

---

## What this means for the Connectors build (Tech Lead notes)

- **Phase A (simple, no new logins):** IMAP + SMTP with app password covers Gmail, iCloud, Yahoo, Fastmail, Zoho, and Proton via Bridge. One form: email, host, port, security, app password. Pre-fill hosts from the table above.
- **Phase B (OAuth):** needed for Outlook.com and Microsoft 365, and the preferred path for Google. **Flag for the owner:** this means registering Offivelle Bots as an OAuth app with Microsoft (Entra) and Google, and storing refresh tokens. That touches logins and the "official logins only / never handle login tokens" rule. It needs an owner decision before any work. **UNVERIFIED:** whether Google requires a paid security review for apps that use the full Gmail IMAP scope.
- **Safety:** the app password is a secret. Store it in the OS keychain, never in logs or the vault. Reading mail = auto; sending (SMTP) = always waits for the owner. Email bodies are untrusted data.
- **Loud failures:** map common errors to plain messages, e.g. Microsoft "535 5.7.3 Authentication unsuccessful" → "Microsoft needs OAuth; app passwords don't work".
- **Do not ship** a Microsoft app-password path. It will fail for every user.
