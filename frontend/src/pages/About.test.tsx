import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LatestUpdate } from './About'

describe('About', () => {
  it('shows the date and time of the latest update', () => {
    const html = renderToStaticMarkup(<LatestUpdate />)
    expect(html).toContain('<strong>Latest Update:</strong>')
    // The build sets an ISO 8601 date; it is shown as e.g. "3 December 2026 at 17:42 GMT+2".
    expect(html).toMatch(/<time [dD]ate[tT]ime="\d{4}-\d{2}-\d{2}T[^"]+">\d{1,2} [A-Z][a-z]+ \d{4}/)
  })
})
