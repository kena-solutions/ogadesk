// A CSV a spreadsheet can open safely: quoted where needed, and a cell that starts like a formula is made plain text.

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvLine = (cells: unknown[]): string => cells.map(csvCell).join(',')
