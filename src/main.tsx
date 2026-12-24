import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { watchJob } from './lead'
import { watchNight } from './night'
import { watchCards } from './review'
import { hydrate } from './store'

// No StrictMode: its double mount would start every terminal process twice.
createRoot(document.getElementById('root')!).render(<App />)
void hydrate().then(() => {
  watchCards()
  watchNight()
  watchJob()
})
