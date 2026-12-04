import type { ChannelMessage } from '../shared/channels.ts'

/*
 * A module's message drawn in each chat's own syntax (decision 0013). The module gives plain text in parts; every part
 * is escaped here for the chat it goes to, so a visitor's words can never become markup, a mention or a link. Two
 * layouts: `compact` (the title and the link on one line) and `detailed` (the default: title, text, fields, sections
 * and link, with the status as a colour where the chat has one).
 */

type Field = { label: string, value: string }

/** The status colours (Discord takes a number, Slack a hex string). */
const COLOURS = { info: '#2563eb', success: '#16a34a', warning: '#d97706', danger: '#dc2626' } as const

const compact = (message: ChannelMessage) => message.layout === 'compact'
const allFields = (message: ChannelMessage): Field[] => message.fields ?? []

// Slack's mrkdwn: only &, < and > are special (https://api.slack.com/reference/surfaces/formatting#escaping).
const slackText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const slackLink = (link: NonNullable<ChannelMessage['link']>) => `<${link.url.replace(/[<>|]/g, encodeURIComponent)}|${slackText(link.label).replace(/\|/g, '/')}>`
const slackFields = (fields: Field[]) => fields.length ? [{ type: 'section', fields: fields.map(field => ({ type: 'mrkdwn', text: `*${slackText(field.label)}*\n${slackText(field.value)}` })) }] : []

/** Slack's incoming webhook body: blocks, in an attachment for the status colour; `text` is the notification's words. */
export function slackBody(message: ChannelMessage): object {
  // The notification's words: mrkdwn too, so escaped as every other part.
  const fallback = slackText(message.link ? `${message.title}: ${message.link.url}` : message.title)
  if (compact(message)) {
    return { text: fallback, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `*${slackText(message.title)}*${message.link ? ` · ${slackLink(message.link)}` : ''}` } }] }
  }
  const blocks: object[] = [{ type: 'header', text: { type: 'plain_text', text: message.title.slice(0, 150) } }]
  if (message.text) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: slackText(message.text) } })
  blocks.push(...slackFields(allFields(message)))
  for (const section of message.sections ?? []) {
    blocks.push({ type: 'divider' })
    const words = [section.title ? `*${slackText(section.title)}*` : '', section.text ? slackText(section.text) : ''].filter(Boolean).join('\n')
    if (words) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: words } })
    blocks.push(...slackFields(section.fields ?? []))
  }
  if (message.link) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: slackLink(message.link) } })
  return message.status ? { text: fallback, attachments: [{ color: COLOURS[message.status], blocks }] } : { text: fallback, blocks }
}

// Discord's markdown: escape its marks, and never ping anyone (`allowed_mentions` with nothing to parse).
const discordText = (text: string) => text.replace(/([\\*_~`|>#[\]()-])/g, '\\$1').replace(/@/g, '@\u200b')
const discordFields = (fields: Field[]) => fields.map(field => ({ name: discordText(field.label), value: discordText(field.value), inline: true }))

/** Discord's webhook body: one embed, or one line for `compact`. Mentions never reach anyone. */
export function discordBody(message: ChannelMessage): object {
  const quiet = { allowed_mentions: { parse: [] } }
  if (compact(message)) {
    return { ...quiet, content: `**${discordText(message.title)}**${message.link ? ` · ${message.link.url}` : ''}` }
  }
  const sections = (message.sections ?? []).flatMap(section => [
    ...(section.title || section.text ? [{ name: section.title ? discordText(section.title) : '\u200b', value: section.text ? discordText(section.text) : '\u200b', inline: false }] : []),
    ...discordFields(section.fields ?? [])
  ])
  const embed = {
    title: message.title.slice(0, 256),
    ...(message.text ? { description: discordText(message.text) } : {}),
    ...(message.link ? { url: message.link.url } : {}),
    ...(message.status ? { color: Number.parseInt(COLOURS[message.status].slice(1), 16) } : {}),
    fields: [...discordFields(allFields(message)), ...sections].slice(0, 25)
  }
  return { ...quiet, embeds: [embed] }
}

const html = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const htmlFields = (fields: Field[]) => fields.length ? `<ul>${fields.map(field => `<li><strong>${html(field.label)}</strong>: ${html(field.value)}</li>`).join('')}</ul>` : ''
const plainFields = (fields: Field[]) => fields.map(field => `${field.label}: ${field.value}`)

/** Matrix's `m.room.message`: a notice (bots' messages, which other bots ignore), in plain text and in HTML. */
export function matrixBody(message: ChannelMessage): object {
  const link = message.link
  if (compact(message)) {
    return {
      msgtype: 'm.notice',
      body: link ? `${message.title}: ${link.url}` : message.title,
      format: 'org.matrix.custom.html',
      formatted_body: `<strong>${html(message.title)}</strong>${link ? ` · <a href="${html(link.url)}">${html(link.label)}</a>` : ''}`
    }
  }
  const plain = [message.title, message.text ?? '', ...plainFields(allFields(message)),
    ...(message.sections ?? []).flatMap(section => [section.title ?? '', section.text ?? '', ...plainFields(section.fields ?? [])]),
    link ? `${link.label}: ${link.url}` : ''].filter(Boolean)
  const formatted = [
    `<h4>${html(message.title)}</h4>`,
    message.text ? `<p>${html(message.text)}</p>` : '',
    htmlFields(allFields(message)),
    ...(message.sections ?? []).map(section => `${section.title ? `<p><strong>${html(section.title)}</strong></p>` : ''}${section.text ? `<p>${html(section.text)}</p>` : ''}${htmlFields(section.fields ?? [])}`),
    link ? `<p><a href="${html(link.url)}">${html(link.label)}</a></p>` : ''
  ].join('')
  return { msgtype: 'm.notice', body: plain.join('\n'), format: 'org.matrix.custom.html', formatted_body: formatted }
}

/** A generic webhook's body: the message's structure as the module sent it, its kind and when (Standard Webhooks). */
export function webhookBody(kind: string, createdAt: Date, message: ChannelMessage): object {
  return { type: kind, timestamp: createdAt.toISOString(), data: message }
}
