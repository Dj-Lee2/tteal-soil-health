export function uniqueProjectName(name: string, existing: readonly string[]): string {
  const used = new Set(existing)
  if (!used.has(name)) return name
  for (let suffix = 2; suffix < 100_000; suffix += 1) {
    const candidate = `${name.slice(0, 255 - ` (${suffix})`.length)} (${suffix})`
    if (!used.has(candidate)) return candidate
  }
  throw new Error('프로젝트 이름의 일련번호를 정할 수 없습니다.')
}
