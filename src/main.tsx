import '@xterm/xterm/css/xterm.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/board.css'
import './styles/dialogs.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Crash } from './components/Crash'
import { watchChores } from './caretaker'
import { watchJob } from './lead'
import { watchNight } from './night'
import { watchCards } from './review'
import { hydrate } from './store'

// No StrictMode: its double mount would start every terminal process twice.
createRoot(document.getElementById('root')!).render(<Crash><App /></Crash>)
void hydrate().then(() => {
  watchCards()
  watchNight()
  watchJob()
  watchChores()
})
