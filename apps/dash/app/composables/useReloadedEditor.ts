/**
 * For an editor opened on one row of a list whose row someone else changed meanwhile ("Changed meanwhile", Reload):
 * loads the list again, then opens the row as it is now, or closes the editor when it was removed. `find` looks the
 * row up by what `reload` is given (its id or key), `open` shows it in the editor, `close` leaves the editor.
 * Internal to core; modules have their own forms.
 */
export function useReloadedEditor<Row, Id = string | undefined>(
  refresh: () => unknown,
  find: (id: Id) => Row | undefined,
  open: (row: Row) => void,
  close: () => void
) {
  return async function reload(id: Id): Promise<void> {
    await refresh()
    const current = find(id)
    if (current) open(current)
    else close()
  }
}
