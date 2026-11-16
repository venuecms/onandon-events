import { handle } from 'hono/vercel'
import { createApp } from './app.ts'

// The only file in this service that knows it is on Vercel. The platform sets
// the environment itself, so there is no `.env` to load here — doing it would
// let a file committed into the image outrank the project's own config.
export const handler = handle(createApp())
