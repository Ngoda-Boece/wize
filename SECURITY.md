# Security

Wize handles accounts and conversations, so access control bugs matter most: reading or writing another user's data, bypassing row-level security, getting a server key or a raw provider error into the browser, or an XSS through rendered Markdown.

Please report privately: **Security › Report a vulnerability** on this repository, not in a public issue.

A known and documented limit (see README › Limits): a user can insert fake assistant messages into their **own** conversations through the Supabase API.
