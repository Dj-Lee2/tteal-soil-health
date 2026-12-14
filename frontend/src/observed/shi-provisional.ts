// Display labels for SHI indicator metadata (direction / domain / basis) shared by the
// observed-research pages and the interactive scoring tools.

const DIRECTION_LABEL: Record<string, string> = { more: '상향형', less: '하향형', optimum: '최적범위형' }
export function directionLabel(d: string): string { return DIRECTION_LABEL[d] ?? d }

const DOMAIN_LABEL: Record<string, string> = { chemical: '화학성', physical: '물리성', biological: '생물성' }
export function domainLabel(d: string): string { return DOMAIN_LABEL[d] ?? d }
