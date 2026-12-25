// Stands in for Telegram: keeps what the bot sends, and lets a test act as people do.
import { createServer } from 'node:http'

export const TOKEN = '123456:AAH-abcdefghijklmnopqrstuvwxyz_0'
export async function telegram() {
  const sent = []
  let updates = []
  let next = 1000
  const answered = []
  const commands = []
  let polls = []
  let id = 0
  const take = (offset) => (offset < 0 ? updates.slice(offset) : updates.filter((u) => u.update_id >= offset))
  const flush = () => (polls = polls.filter((p) => { const list = take(p.offset); if (!list.length) return true; p.reply(list); return false }))
  const server = createServer((q, r) => {
    let body = ''
    q.on('data', (d) => (body += d)).on('end', () => {
      const reply = (result, status = 200) => { r.statusCode = status; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(status === 200 ? { ok: true, result } : { ok: false, description: result })) }
      const [, bot, method] = q.url.split('/')
      const args = JSON.parse(body || '{}')
      if (bot !== `bot${TOKEN}`) return reply('Unauthorized', 401)
      if (method === 'getMe') return reply({ id: 123456, username: 'my_test_bot' })
      if (method === 'getUpdates') {
        // Asking for later ones confirms those before, which are then forgotten.
        if (args.offset > 0) updates = updates.filter((u) => u.update_id >= args.offset)
        const list = take(args.offset ?? 0)
        if (list.length || !args.timeout) return reply(list)
        const poll = { offset: args.offset, reply }
        polls.push(poll)
        return void setTimeout(() => { if (polls.includes(poll)) { polls = polls.filter((p) => p !== poll); reply([]) } }, 1500)
      }
      if (method === 'sendMessage') { sent.push({ id: ++id, ...args }); return reply({ message_id: id }) }
      if (method === 'editMessageText') { Object.assign(sent.find((m) => m.id === args.message_id), args, { edited: true }); return reply({ message_id: args.message_id }) }
      if (method === 'setMyCommands') { commands.splice(0, commands.length, ...args.commands.map((c) => c.command)); return reply(true) }
      if (method === 'answerCallbackQuery') { answered.push(args.callback_query_id); return reply(true) }
      reply('Not found', 404)
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const push = (update) => { updates.push({ update_id: next++, ...update }); flush() }
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    sent, answered, commands,
    write: (text, { from = 77, about, type = 'private' } = {}) => push({ message: { message_id: ++id, date: 1, chat: { id: type === 'private' ? from : -5, type }, from: { id: from, first_name: 'Ana' }, text, ...(about && { reply_to_message: { message_id: about } }) } }),
    press(message, label, from = 77) {
      const button = message.reply_markup.inline_keyboard.flat().find((b) => b.text === label)
      push({ callback_query: { id: `q${next}`, from: { id: from }, data: button.callback_data, message: { message_id: message.id, chat: { id: 77 } } } })
    },
    close: () => { server.closeAllConnections(); server.close() }
  }
}
