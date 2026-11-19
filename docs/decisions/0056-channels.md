# 0056 — Channels: core sends plugins' messages to the team's chats, plugins write them

**Status: Accepted** (19 November 2026). Built in batch FO6a (`shade/features/channels/README.md`), with the forms
plugin as its first user. Amends [0049](0049-what-belongs-in-core.md) point 9.6 (notify's per-person ways are renamed
notification methods, so "channel" means only this part). Written in the short shape (index, "How records change");
build detail goes to the part's README. Changes: [history](history/0056.md).

## Context
The forms plugin's next batch (FO6, plan shade-workspace: plans/forms-next-2026-11-17.md) tells the team in a chat
that a form was sent, with a link and never the answers. Slack, Discord and Matrix were asked for, and a generic
webhook. The first proposal put the chats into core's webhooks as message formats. Dimitri turned that down on 19
November 2026: what a message looks like must not be tied to core's webhooks, since plugins such as commerce will
want their own, richer messages (an order with its lines and its total). He split transport from format: core owns
the chats, a plugin owns its message.

"Channel" already named notify's per-person ways (email now, SMS and WhatsApp later, decision 0049 point 9.6).
Slack, Discord and Matrix call their rooms channels, and admins will say it that way. So the new part takes the plain
name, and notify's ways become notification methods.

## What it decides
1. **A foundation part, Channels.** An admin adds the team's chats on Settings, Channels: a Slack channel or a
   Discord channel (by its incoming webhook's address), a Matrix room (its server, the room's id and a bot account's
   access token) or a generic webhook. Admins only (`plugins.manage`): where plugins' messages go is theirs to decide,
   as for webhooks (0010 point 20). Always on: a site with no channel sends nothing.
2. **Plugins declare their kinds of message.** A plugin lists the kinds it sends in its `channels` capability, each
   with what it is about, and each is a line of the consent. An admin ticks which kinds a channel takes, as a webhook
   address picks its events; a plugin never names a channel, and a kind no channel takes goes nowhere. Trusted
   plugins only.
3. **The plugin writes the message, core draws it.** A message is plain text in parts: a title, an optional text,
   short fields, sections, one link and a status. Core draws it in each chat's own syntax (Slack blocks, Discord
   embeds, Matrix HTML) and escapes every part there, so a visitor's words never become markup, a mention or a link.
   A generic webhook gets the structure itself as JSON, signed as webhooks are (Standard Webhooks).
4. **Two layouts.** `compact` is the title and the link on one line; `detailed`, the default, shows every part, with
   the status as a colour where the chat has one. A plugin picks one, or fills the parts it needs.
5. **Sent with the change, delivered on the queue.** A message is written in the transaction of the change it is
   about, so it exists exactly when the change commits, and is sent by the worker. Each try goes through the kernel's
   way out: https only, public addresses only, the address pinned, no redirects, a breaker per host (0019 point 13).
   Six tries over about half an hour; a failed one is in the error log and its channel's log, where an admin sends it
   again. An admin can send a test message.
6. **Secrets stay sealed.** A Slack or Discord address is a secret (whoever has it can post), as is a Matrix token;
   both are sealed with the vault, never shown again, and kept when a change leaves them out. A generic webhook's
   signing secret is shown once. All are sealed again when APP_SECRET is rotated (0003 point 12).
7. **What it keeps.** The log keeps each message as the plugin sent it, purged after 30 days by default; a person's
   export finds the messages that name their address, and erasing them removes those (0018). A plugin should still
   send links, not personal data: the forms plugin sends the form's title, when, and a link to the inbox, never the
   answers.
8. **Experimental in the SDK** until a second, different plugin uses it (0009 point 6): commerce's order messages are
   the second user, later.

## Rejected alternatives
- **Message formats in core's webhooks**: ties a message's look to webhooks' events, and plugins could not send a
  richer message of their own (Dimitri, 19 November 2026).
- **Each plugin sends to the chats itself**: every plugin would keep its own chat settings and secrets, and Matrix
  servers and webhooks are any host, which a plugin's `network` capability does not allow.
- **Each plugin's settings pick its channels**: the admin would set the same chat in every plugin; one screen with
  kinds per channel is the webhooks' model and easier to audit.
- **Calling them team chats, keeping "channels" for notify**: Slack, Discord and Matrix say channel; notify's ways are
  better named for what they are.

## Threat model
| Threat | Answer | Test |
|---|---|---|
| A visitor's words become a mention (`@everyone`, `<!channel>`), markup or a link in the chat | Every part is escaped for its chat; Discord's mentions are parsed for nobody | `channels.test.ts`, "drawn for its chat and escaped" |
| A plugin posts to a chat no admin chose for it | Plugins name kinds, never channels; only kinds it declares | `channels.test.ts`, "sends a plugin's message" |
| A channel's address points into the server's own network | The kernel's way out refuses private addresses | `channels.test.ts`, "never sends into the server's own network" |
| A Slack or Discord address, or a Matrix token, leaks from the screen or the API | Sealed with the vault, never in an answer | `channels.test.ts`, "keeps each chat's secret sealed" |
| A message sent for a change that rolled back | Written in the change's transaction | `channels.test.ts`, "sends a plugin's message" |
| An editor redirects messages | `plugins.manage` only, audited | `channels.test.ts`, "keeps channels to admins" |

## Revisit when
- A second, different plugin sends messages (commerce's orders): the SDK part leaves experimental.
- A chat needs more than a webhook address or a token (OAuth apps, threads, replies from the chat).
