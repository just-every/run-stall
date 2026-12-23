import { useState } from 'react'
import { errorMessage } from './api'
import { Notice } from './primitives'

/** Chooses a prepared JSON list instead of pasting it. The list reaches the form on one line: browsers stall on thousands of short lines. */
export function JsonRowsFile({ label, disabled, onRows }: { label: string; disabled: boolean; onRows: (rows: unknown[], text: string) => void }) {
  const [error, setError] = useState('')
  async function read(file: File) {
    setError('')
    try {
      const rows: unknown = JSON.parse(await file.text())
      if (!Array.isArray(rows) || !rows.length || rows.length > 200) throw new Error('Choose a JSON list of 1 to 200 rows.')
      onRows(rows, JSON.stringify(rows))
    } catch (error) { setError(errorMessage(error)) }
  }
  return <>
    <label>{label}<input type="file" accept=".json,application/json" disabled={disabled} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void read(file) }} /></label>
    {error && <Notice error>{error}</Notice>}
  </>
}
