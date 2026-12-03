import { describe, expect, it } from 'vitest'
import { apiPath } from './api'

describe('apiPath: prefixes a server-relative path with the app base path', () => {
  it('keeps a root deployment (default base "/") unchanged', () => {
    expect(apiPath('/api/documents/abc/pdf')).toBe('/api/documents/abc/pdf')
  })

  it('does not double the leading slash', () => {
    expect(apiPath('/api/config')).not.toContain('//api')
  })
})
