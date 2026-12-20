import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'

/**
 * Serves Vercel-style `/api/*` handlers during `vite` dev, so the local app
 * doesn't collide with the source file `api/*.ts` and can use the same API.
 */
function localApiPlugin(): Plugin {
  return {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const rawUrl = req.url || ''
        let url: URL
        try {
          url = new URL(rawUrl, 'http://localhost')
        } catch {
          next()
          return
        }

        if (!url.pathname.startsWith('/api/')) {
          next()
          return
        }

        const route = decodeURIComponent(url.pathname.slice('/api/'.length)).replace(/\/+$/, '')
        const segments = route.split('/')
        if (!route || segments.some(s => !s || s === '.' || s === '..' || s.includes('\\'))) {
          next()
          return
        }

        const candidates = [
          `api/${route}.ts`,
          `api/${route}.js`,
          `api/${route}.mjs`,
          `api/${route}/index.ts`,
        ]
        const relativeFile = candidates.find(file => existsSync(resolve(server.config.root, file)))
        if (!relativeFile) {
          next()
          return
        }

        try {
          const query: Record<string, string | string[]> = {}
          for (const [key, value] of url.searchParams) {
            const existing = query[key]
            if (existing === undefined) query[key] = value
            else if (Array.isArray(existing)) existing.push(value)
            else query[key] = [existing, value]
          }

          let body: unknown = undefined
          if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
            let raw = ''
            for await (const chunk of req) {
              raw += typeof chunk === 'string' ? chunk : chunk.toString()
            }
            if (raw) {
              try {
                body = JSON.parse(raw)
              } catch {
                body = raw
              }
            }
          }

          let statusCode = 200
          const apiRes = {
            status(code: number) {
              statusCode = code
              return apiRes
            },
            setHeader(name: string, value: string) {
              res.setHeader(name, value)
            },
            json(payload: unknown) {
              res.statusCode = statusCode
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(payload))
            },
          }

          const mod = await server.ssrLoadModule(`/${relativeFile}`)
          const handler = mod.default as
            | ((request: unknown, response: unknown) => unknown | Promise<unknown>)
            | undefined
          if (typeof handler !== 'function') {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: `API route ${relativeFile} has no default export` }))
            return
          }

          await handler(
            {
              method: req.method,
              query,
              headers: req.headers,
              body,
            },
            apiRes
          )
        } catch (error) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: error instanceof Error ? error.message : 'Local API handler failed',
            })
          )
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) process.env[key] = value
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      localApiPlugin(),
    ],
  }
})
