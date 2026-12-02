# Security policy

Report a vulnerability privately through [GitHub security advisories](https://github.com/osslabz/exhumail/security/advisories/new). Do not open a public issue.

Do not attach real mail to a report. Use a synthetic message that shows the problem.

## In scope

- The HTML sanitizer and the message frame that renders mail.
- The content security policies of the hosted and single-file builds.
- Anything that sends data off the machine, other than loading the app and the remote images a user opts into per message.
- Anything that writes to the source files.
