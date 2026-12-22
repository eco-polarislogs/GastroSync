import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { THEME } from './theme/tokens'
import './styles/index.css'
import './styles/app.css'
import { useAuthStore } from './store'
import { startAutoTranslate } from './i18n'

// Katmanlı Mimari: THEME token'larını doğrudan CSS Root değişkenlerine enjekte et
if (typeof document !== 'undefined') {
  const root = document.documentElement;
  root.style.setProperty('--color-primary', THEME.colors.primary);
  root.style.setProperty('--color-primary-dark', THEME.colors.primaryHover);
  root.style.setProperty('--color-accent', THEME.colors.accent);
  root.style.setProperty('--color-danger', THEME.colors.danger);
  root.style.setProperty('--color-bg', THEME.colors.background);
  root.style.setProperty('--color-surface', THEME.colors.surface);
  root.style.setProperty('--color-border', THEME.colors.border);
}

// Enterprise QueryClient configuration
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 2, // 2 minutes
      gcTime: 1000 * 60 * 10,   // 10 minutes cache garbage collection
      retry: (count, error) => count < 1 && (!error?.status || error.status >= 500),
      refetchOnWindowFocus: true
    }
  }
})

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
        <App />
      <Toaster 
        position="top-right" 
        toastOptions={{
          style: {
            background: '#1e293b',
            color: '#f8fafc',
            border: '1px solid #334155',
            borderRadius: '10px',
            fontSize: '14px',
            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.4)'
          },
          success: {
            iconTheme: {
              primary: '#10b981',
              secondary: '#f8fafc'
            }
          },
          error: {
            iconTheme: {
              primary: '#ef4444',
              secondary: '#f8fafc'
            }
          }
        }}
      />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
)

// Dil değişiminde arayüzdeki tüm sabit metinler çevrilir (kullanıcının yazdıkları hariç)
startAutoTranslate(() => useAuthStore.getState().currentLanguage || 'tr', (fn) => useAuthStore.subscribe(fn))
