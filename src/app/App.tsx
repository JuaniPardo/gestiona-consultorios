import { Notifications } from '@mantine/notifications'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { BrowserRouter } from 'react-router'
import { SessionProvider } from '@/core/auth/SessionProvider'
import { isApiError } from '@/core/http/client'
import { BrandProvider } from '@/core/theme/BrandProvider'
import { AppRoutes } from './routes'
import { UpdatePrompt } from './UpdatePrompt'

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        // Solo vale la pena repetir lo que puede arreglarse solo.
        retry: (count, error) => count < 2 && (!isApiError(error) || error.status >= 500 || error.status === 0),
      },
      mutations: { retry: false },
    },
  })

export function App() {
  const [client] = useState(createQueryClient)
  return (
    <QueryClientProvider client={client}>
      <BrandProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <SessionProvider>
            <AppRoutes />
          </SessionProvider>
        </BrowserRouter>
        <Notifications position="top-center" autoClose={6000} />
        <UpdatePrompt />
      </BrandProvider>
    </QueryClientProvider>
  )
}
