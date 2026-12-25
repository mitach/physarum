// Pages for the README's pictures: an invented web app, and a chat with the bot.
import { buttonsFor, describe } from '../src/phonetext.ts'

export const webApp = `<!doctype html><title>Acme</title><style>
*{box-sizing:border-box;margin:0}body{font:15px/1.5 "Segoe UI",sans-serif;color:#1d2430;background:#f6f7f9}
header{display:flex;align-items:center;gap:12px;padding:14px 24px;background:#fff;border-bottom:1px solid #e5e8ee}
header b{font-size:17px}header span{margin-left:auto;padding:6px 12px;border:1px solid #d6dbe5;border-radius:8px}
i{width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,#4f7cff,#8a5bff)}
main{padding:28px 24px;display:grid;gap:18px}h1{font-size:25px}p{color:#5c6675}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.stats div,li{background:#fff;border:1px solid #e5e8ee;border-radius:12px;padding:14px 16px}
.stats strong{display:block;font-size:24px}ul{list-style:none;padding:0;display:grid;gap:9px}li{display:flex;align-items:center;gap:12px}
li em{margin-left:auto;font-style:normal;color:#5c6675}u{width:30px;height:30px;border-radius:50%;text-decoration:none;color:#fff;display:grid;place-items:center;font-weight:600}
button{justify-self:start;padding:11px 18px;border:0;border-radius:10px;background:#4f7cff;color:#fff;font:600 15px "Segoe UI"}
</style><header><i></i><b>Acme</b><span>Design team &#9662;</span></header><main><h1>Design team</h1><p>Everyone in this workspace can see its projects.</p>
<div class=stats><div><strong>12</strong>projects</div><div><strong>4</strong>people</div><div><strong>3</strong>invites</div></div>
<ul><li><u style="background:#e2725b">M</u>Mira<em>Owner</em><li><u style="background:#3f9c86">T</u>Tomas<em>Member</em><li><u style="background:#8a5bff">L</u>Lena<em>Member</em><li><u style="background:#c79a2b">J</u>Jonas<em>Invited</em></ul>
<button>Invite people</button></main>`

const escape = (t) => t.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)
/** A message as the bot really writes it. */
const asks = (who, question) => {
  const end = question.tool === 'AskUserQuestion' ? '\n\nChoose an answer, or reply to this message with your own.' : ''
  return bubble(`${who} asks:\n\n${describe(question).text}${end}`, buttonsFor(question, 'k'))
}
const bubble = (text, buttons = []) => `<div class=in><div class=text>${escape(text)}</div>${buttons.map((row) => `<div class=row>${row.map(([label]) => `<span>${escape(label)}</span>`).join('')}</div>`).join('')}</div>`
const mine = (text) => `<div class=out>${escape(text)}</div>`
const phone = (...messages) => `<section><header><i></i><div>My Physarum<small>bot</small></div></header><div class=chat>${messages.join('')}</div></section>`

export const chat = `<!doctype html><style>
*{box-sizing:border-box;margin:0}body{width:1500px;height:920px;display:flex;justify-content:center;gap:90px;align-items:center;background:radial-gradient(circle at 50% 40%,#1d2320,#0d100f 70%);font:21px/1.4 "Segoe UI",sans-serif;color:#e8ebe6}
section{width:500px;height:850px;border:9px solid #2a302d;border-radius:46px;background:#121614;overflow:hidden;display:flex;flex-direction:column}
header{display:flex;gap:14px;align-items:center;padding:20px 24px 14px;background:#1a1f1d;font-weight:600}header i{width:44px;height:44px;border-radius:50%;background:#f2c14e}header small{display:block;font-weight:400;font-size:16px;color:#98a19b}
.chat{flex:1;display:flex;flex-direction:column;justify-content:flex-end;gap:14px;padding:18px}
.in{max-width:94%}.text{white-space:pre-wrap;padding:13px 17px;background:#222926;border-radius:18px 18px 18px 5px;overflow-wrap:anywhere}
.row{display:flex;gap:6px;margin-top:6px}.row span{flex:1;padding:9px 6px;text-align:center;background:#2d3632;border-radius:10px;font-weight:600;color:#f2c14e;font-size:19px}
.out{align-self:flex-end;max-width:88%;padding:12px 17px;background:#4d421f;border-radius:18px 18px 5px 18px}
</style>${phone(asks('Search page in acme-web', { id: 1, tool: 'Bash', input: { command: 'npm run db:migrate -- --dry-run' } }), asks('API limits in acme-web', { id: 2, tool: 'AskUserQuestion', input: { questions: [{ question: 'How many requests a minute should be allowed?', options: [{ label: '60' }, { label: '300' }] }] } }))}${phone(
  mine('/status'),
  bubble('API limits in acme-web: working\nDate bug in acme-web: idle\n\nNothing waits for you.\n\nPick one to write to it.', [[['API limits in acme-web']], [['Date bug in acme-web']]]),
  bubble('Claude has finished\n\nDark mode for emails\n\nReply to this message to tell it what to do next.', [[['Show screen']]]),
  mine('Now the receipts too'))}`
