import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { pathRedirect } from './components/route'
import './styles.css'

// /help and /about (plain paths) open the matching page of the single-page app (#/help, #/about).
const redirect = pathRedirect(window.location.pathname, window.location.search, window.location.hash, import.meta.env.BASE_URL)
if (redirect) window.history.replaceState(null, '', redirect)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
