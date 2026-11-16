export {
  handler as GET,
  handler as POST,
  handler as PATCH,
  handler as DELETE,
  handler as OPTIONS,
  handler as HEAD,
} from '../src/entry.vercel.ts'

export const runtime = 'nodejs'
