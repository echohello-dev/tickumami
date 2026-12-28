import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { connect } from './store.ts'
import './styles.css'

connect()
createRoot(document.getElementById('root')!).render(<App />)
if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js')
