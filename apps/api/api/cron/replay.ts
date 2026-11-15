// The same app, deployed as its own function so `maxDuration: 300` in
// vercel.json applies to the replay alone. A function duration is a property
// of the function, not of a path inside it, so the only way to give the cron
// five minutes without giving every request five minutes is a second entry
// Vercel's router prefers over `api/[[...route]].ts`.
//
// The route it serves arrives in VEN-1114; until then this answers 404 like
// any other unknown path.
export { handler as GET } from '../../src/entry.vercel.ts'

export const runtime = 'nodejs'
