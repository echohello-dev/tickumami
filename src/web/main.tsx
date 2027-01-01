import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { AssistLauncher } from './Assist.tsx'
import { connect } from './store.ts'
import './styles.css'

connect()
createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <AssistLauncher />
  </>,
)
if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js')
