// How the OnTheFly version is shown: "3.0" for release 3.0.0 (a patch number of 0 is left out), "3.0.1" otherwise.
// The server keeps the full version (GET /api/config), e.g. for scripts and sessions.
export function displayVersion(version: string | null | undefined): string {
  if (!version) return ''
  const m = /^(\d+)\.(\d+)\.0$/.exec(version.trim())
  return m ? `${m[1]}.${m[2]}` : version.trim()
}
